// Makruk (Thai chess) position and search. Written for speed: typed arrays, integer
// moves and incremental hashing, because the bot has about a second to think in a browser.
//
// Squares are rank*16+file with rank 0 = the 8th rank (0x88 board). White moves up the board.
// A piece is colour*8+type. A move is from | to<<7 | promotes<<14.
export const P = 1, M = 2, S = 3, N = 4, R = 5, K = 6, F = 7; // F: promoted pawn, moves like M
export const LETTERS = ' pmsnrkf';
export const START = 'rnsmksnr/8/pppppppp/8/8/PPPPPPPP/8/RNSKMSNR w';

const DIAGONAL = [-17, -15, 15, 17];
const STRAIGHT = [-16, -1, 1, 16];
const AROUND = [...DIAGONAL, ...STRAIGHT];
const JUMPS = [-33, -31, -18, -14, 14, 18, 31, 33];
const FORWARD = [-16, 16]; // by colour
const STEPS = [[-17, -15, 15, 17, -16], [-17, -15, 15, 17, 16]]; // the khon, by colour
const PROMOTION_RANK = [2, 5];

const MATE = 30_000;
const MATED = MATE - 500; // scores beyond this are forced mates
const MAX_PLY = 64;

export const fromOf = (m) => m & 127;
export const toOf = (m) => (m >> 7) & 127;
export const squareName = (sq) => 'abcdefgh'[sq & 7] + (8 - (sq >> 4));
export const parseSquare = (s) => (8 - Number(s[1])) * 16 + 'abcdefgh'.indexOf(s[0]);
export const moveName = (m) => squareName(fromOf(m)) + squareName(toOf(m));

// ---------- evaluation tables ----------

// Fitted by regression to the judgement of a much deeper search on 146,912 positions, in
// centipawns. Files a-d of each rank (the other half mirrors them), the piece's own far rank first.
const VALUE = [0, 85, 156, 263, 362, 612, 0, 156]; // rough worth in an exchange, by piece type
const PHASE = [0, 0, 1, 2, 2, 4, 0, 0];
const FULL_PHASE = 26;
const MIDDLE = [
  [100,100,100,100,100,100,100,100,100,100,100,100,96,124,131,151,90,98,115,122,84,95,100,103,100,100,100,100,100,100,100,100], // P
  [162,112,173,187,172,198,183,222,169,209,214,248,198,219,229,219,204,220,225,238,170,205,224,243,159,197,218,226,143,175,182,215], // M
  [246,231,250,248,255,288,270,292,277,277,355,332,299,346,333,346,290,314,329,339,280,308,320,332,280,313,321,329,270,296,314,330], // S
  [300,262,362,324,372,378,408,399,386,406,397,414,413,440,451,446,410,420,440,433,404,419,437,447,393,407,406,433,337,412,414,405], // N
  [679,680,683,694,684,668,679,678,671,655,687,684,645,651,657,643,667,637,647,633,670,652,647,645,672,668,678,668,688,685,687,684], // R
  [-66,-41,-17,-20,-8,-27,-19,18,35,-10,-37,-25,-15,-21,-6,-44,-23,-11,-23,-43,-25,-4,9,-1,-49,0,1,-21,-78,-47,-46,-50], // K
];
const END = [
  [100,100,100,100,100,100,100,100,100,100,100,100,69,56,54,53,67,63,53,52,71,66,65,66,100,100,100,100,100,100,100,100], // P
  [100,142,125,130,99,118,118,120,106,113,114,114,114,109,109,110,86,116,110,109,132,118,115,117,130,93,122,119,129,109,72,101], // M
  [232,237,207,205,248,214,263,243,218,258,244,251,210,223,256,260,246,245,244,261,229,225,236,254,203,195,200,212,167,200,171,166], // S
  [297,311,316,319,284,331,357,366,328,356,384,372,286,305,335,351,317,362,380,368,285,335,382,368,250,347,345,304,262,231,253,287], // N
  [589,573,559,567,554,556,541,545,581,602,577,558,568,582,571,581,541,561,552,574,546,553,531,558,544,547,519,542,517,534,511,516], // R
  [-69,-10,2,6,-8,17,7,24,-3,11,26,25,-4,16,9,20,1,-1,9,13,-10,-20,-13,-11,-40,-44,-28,-17,-50,-32,-33,-17], // K
];

const MG = new Int16Array(16 * 128), EG = new Int16Array(16 * 128);
for (let type = P; type <= F; type++) {
  const table = (type === F ? M : type) - 1;
  for (let i = 0; i < 64; i++) {
    const half = (i >> 3) * 4 + Math.min(i & 7, 7 - (i & 7));
    const white = (i >> 3) * 16 + (i & 7), black = white ^ 112;
    MG[type * 128 + white] = MIDDLE[table][half]; EG[type * 128 + white] = END[table][half];
    MG[(8 + type) * 128 + black] = -MIDDLE[table][half]; EG[(8 + type) * 128 + black] = -END[table][half];
  }
}

// Positional terms, in the order used by Position.terms():
// pawns: guarded, blocked, side by side, unopposed; rook: room, half-open file, open file;
// knight: room; then hit by an enemy pawn (N R S M), guarded by an own pawn (N S M), closeness
// to the enemy king (N S M R), pieces around the own king, slow piece backed by another, and
// one entry for every amount of danger around the enemy king.
const TERMS = 35;
export const TERM_MG = [28, -14, 21, 12, 5, 11, 28, 5, -28, -21, -55, -68, -7, 3, 17, 3, 8, 3, 7, 3, -2, -28, 1, -27, -19, -1, 2, 47, 57, 48, 113, 68, 97, 94, 106];
export const TERM_EG = [16, -31, 39, 25, -8, 5, -28, -17, -32, -28, -48, -32, 75, 11, 40, -12, -20, -3, -15, -1, -8, 3, 1, 23, 28, 0, 35, -5, 12, 29, -18, 31, 57, 48, 54];

// Zobrist keys, from a fixed seed so that runs are repeatable.
let seed = 0x9e3779b9;
const random32 = () => {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return seed | 0;
};
const LO = Int32Array.from({ length: 16 * 128 }, random32), HI = Int32Array.from({ length: 16 * 128 }, random32);
const SIDE_LO = random32(), SIDE_HI = random32();
const COUNT_LO = Int32Array.from({ length: 80 }, random32), COUNT_HI = Int32Array.from({ length: 80 }, random32);

const distance = (a, b) => Math.max(Math.abs((a >> 4) - (b >> 4)), Math.abs((a & 7) - (b & 7)));
const HISTORY = 8192;

export class Position {
  constructor(fen = START) {
    this.board = new Uint8Array(128);
    this.list = new Uint8Array(64); // piece squares, 32 per colour
    this.slot = new Uint8Array(128); // square -> index in list
    this.num = [0, 0];
    this.king = [0, 0];
    this.counts = new Uint8Array(16); // how many of each piece
    this.term = new Int32Array(TERMS);
    this.lo = this.hi = this.mg = this.eg = this.phase = 0;
    this.ply = 0;
    this.undoMove = new Int32Array(HISTORY);
    this.undoTaken = new Uint8Array(HISTORY);
    this.undoCount = new Int32Array(HISTORY);
    this.undoFresh = new Int32Array(HISTORY);
    this.fresh = 0; // ply of the last capture or pawn move: nothing before it can repeat
    this.keyLo = new Int32Array(HISTORY);
    this.keyHi = new Int32Array(HISTORY);

    const [rows, side, kind = 0, value = 0, limit = 0] = fen.split(' ');
    rows.split('/').forEach((row, r) => {
      let f = 0;
      for (const ch of row) {
        if (ch >= '1' && ch <= '8') f += Number(ch);
        else this.put((ch === ch.toLowerCase() ? 8 : 0) + LETTERS.indexOf(ch.toLowerCase()), r * 16 + f++);
      }
    });
    this.side = side === 'b' ? 1 : 0;
    if (this.side) { this.lo ^= SIDE_LO; this.hi ^= SIDE_HI; }
    // Counting towards a draw. kind 1: the board's honour, value in plies, out of 64 full moves.
    // kind 2: the pieces' honour, value is the number last called by the bare king.
    this.kind = Number(kind);
    this.value = Number(value);
    this.limit = Number(limit);
    if (!this.kind) this.startCount();
    this.remember();
  }

  fen() {
    let rows = '';
    for (let r = 0; r < 8; r++) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.board[r * 16 + f];
        if (!p) { empty++; continue; }
        const ch = LETTERS[p & 7];
        rows += (empty || '') + (p & 8 ? ch : ch.toUpperCase());
        empty = 0;
      }
      rows += (empty || '') + (r < 7 ? '/' : '');
    }
    return `${rows} ${this.side ? 'b' : 'w'} ${this.kind} ${this.value} ${this.limit}`;
  }

  put(piece, sq) {
    const c = piece >> 3, i = c * 32 + this.num[c]++;
    this.board[sq] = piece;
    this.list[i] = sq;
    this.slot[sq] = i;
    this.counts[piece]++;
    if ((piece & 7) === K) this.king[c] = sq;
    this.score(piece, sq, 1);
  }

  take(piece, sq) {
    const c = piece >> 3, i = this.slot[sq], last = c * 32 + --this.num[c];
    this.board[sq] = 0;
    this.list[i] = this.list[last];
    this.slot[this.list[i]] = i;
    this.counts[piece]--;
    this.score(piece, sq, -1);
  }

  score(piece, sq, sign) {
    const k = piece * 128 + sq;
    this.lo ^= LO[k]; this.hi ^= HI[k];
    this.mg += sign * MG[k]; this.eg += sign * EG[k];
    this.phase += sign * PHASE[piece & 7];
  }

  remember() {
    this.keyLo[this.ply] = this.lo;
    this.keyHi[this.ply] = this.hi;
  }

  // ---------- counting (nap sak) ----------

  /** Moves the side with only a king has to survive, given what the other side has left. */
  piecesLimit(strong) {
    const has = (type) => this.counts[strong * 8 + type];
    if (has(R)) return has(R) > 1 ? 8 : 16;
    if (has(S) > 1) return 22;
    if (has(N) > 1) return 32;
    if (has(S)) return 44;
    return 64;
  }

  // Counting starts once no unpromoted pawns are left; baring a king starts it afresh.
  startCount() {
    if (this.counts[P] || this.counts[8 + P]) return;
    const bare = this.num[0] === 1 ? 0 : this.num[1] === 1 ? 1 : -1;
    if (bare >= 0 && this.kind !== 2) {
      this.kind = 2;
      this.value = this.num[0] + this.num[1];
      this.limit = this.piecesLimit(1 - bare);
    } else if (bare < 0 && !this.kind) {
      this.kind = 1;
      this.value = 0;
      this.limit = 64;
    }
  }

  countedOut() {
    return this.kind === 1 ? this.value >= 128 : this.kind === 2 && this.value > this.limit;
  }

  bothBare() {
    return this.num[0] === 1 && this.num[1] === 1;
  }

  // ---------- making moves ----------

  /** Plays a pseudo-legal move; returns false (and takes it back) if it leaves the king attacked. */
  make(m) {
    const from = m & 127, to = (m >> 7) & 127, us = this.side;
    const piece = this.board[from], taken = this.board[to], ply = this.ply;
    this.undoMove[ply] = m;
    this.undoTaken[ply] = taken;
    this.undoFresh[ply] = this.fresh;
    this.undoCount[ply] = this.kind | this.value << 2 | this.limit << 16;
    if (taken) this.take(taken, to);
    if (m >> 14) {
      this.take(piece, from);
      this.put(us * 8 + F, to);
    } else {
      this.shift(piece, from, to);
    }
    if (this.attacked(this.king[us], us ^ 1)) {
      this.restore(m, taken, us);
      return false;
    }
    if (this.kind === 1) this.value++;
    else if (this.kind === 2 && this.num[us] === 1) this.value++;
    if (taken || m >> 14) this.startCount();
    this.side = us ^ 1;
    this.lo ^= SIDE_LO; this.hi ^= SIDE_HI;
    this.ply = ply + 1;
    if (taken || (piece & 7) === P) this.fresh = this.ply;
    this.remember();
    return true;
  }

  shift(piece, from, to) {
    const i = this.slot[from], a = piece * 128 + from, b = piece * 128 + to;
    this.board[from] = 0;
    this.board[to] = piece;
    this.list[i] = to;
    this.slot[to] = i;
    this.lo ^= LO[a] ^ LO[b]; this.hi ^= HI[a] ^ HI[b];
    this.mg += MG[b] - MG[a]; this.eg += EG[b] - EG[a];
    if ((piece & 7) === K) this.king[piece >> 3] = to;
  }

  restore(m, taken, us) {
    const from = m & 127, to = (m >> 7) & 127;
    if (m >> 14) {
      this.take(us * 8 + F, to);
      this.put(us * 8 + P, from);
    } else {
      this.shift(this.board[to], to, from);
    }
    if (taken) this.put(taken, to);
  }

  undo() {
    const ply = --this.ply;
    this.side ^= 1;
    this.lo ^= SIDE_LO; this.hi ^= SIDE_HI;
    this.restore(this.undoMove[ply], this.undoTaken[ply], this.side);
    this.fresh = this.undoFresh[ply];
    const count = this.undoCount[ply];
    this.kind = count & 3; this.value = (count >> 2) & 16383; this.limit = count >> 16;
  }

  pass() {
    const ply = this.ply;
    this.undoCount[ply] = this.kind | this.value << 2 | this.limit << 16;
    this.side ^= 1;
    this.lo ^= SIDE_LO; this.hi ^= SIDE_HI;
    this.ply = ply + 1;
    this.remember();
  }

  unpass() {
    this.ply--;
    this.side ^= 1;
    this.lo ^= SIDE_LO; this.hi ^= SIDE_HI;
  }

  attacked(sq, by) {
    const { board } = this, own = by << 3;
    const behind = -FORWARD[by]; // where an attacker stands that captures or steps forward onto sq
    let t = sq + behind;
    if (!(t & 0x88) && board[t] === own + S) return true;
    for (let i = 0; i < 4; i++) {
      t = sq + DIAGONAL[i];
      if (t & 0x88) continue;
      const p = board[t];
      if (!p || p >> 3 !== by) continue;
      const type = p & 7;
      if (type === M || type === F || type === S || type === K) return true;
      if (type === P && (t - sq > 0) === (behind > 0)) return true;
    }
    for (let i = 0; i < 8; i++) {
      t = sq + JUMPS[i];
      if (!(t & 0x88) && board[t] === own + N) return true;
    }
    const rook = this.counts[own + R];
    for (let i = 0; i < 4; i++) {
      const d = STRAIGHT[i];
      t = sq + d;
      if (t & 0x88) continue;
      if (board[t] === own + K) return true;
      if (!rook) continue;
      while (!(t & 0x88)) {
        const p = board[t];
        if (p) { if (p === own + R) return true; break; }
        t += d;
      }
    }
    return false;
  }

  inCheck() {
    return this.attacked(this.king[this.side], this.side ^ 1);
  }

  /** Writes pseudo-legal moves into `out` from index `n` and returns the new end. */
  generate(out, n, capturesOnly) {
    const { board, list, side } = this;
    for (let i = side * 32, end = i + this.num[side]; i < end; i++) {
      const from = list[i], type = board[from] & 7;
      if (type === P) {
        const up = FORWARD[side], ahead = from + up;
        const promotes = ahead >> 4 === PROMOTION_RANK[side] ? 1 << 14 : 0;
        for (let d = -1; d <= 1; d += 2) {
          const to = ahead + d;
          if (!(to & 0x88) && board[to] && board[to] >> 3 !== side) out[n++] = from | to << 7 | promotes;
        }
        if (!board[ahead] && (promotes || !capturesOnly)) out[n++] = from | ahead << 7 | promotes;
        continue;
      }
      if (type === R) {
        for (let j = 0; j < 4; j++) {
          const d = STRAIGHT[j];
          for (let to = from + d; !(to & 0x88); to += d) {
            const p = board[to];
            if (!p) { if (!capturesOnly) out[n++] = from | to << 7; continue; }
            if (p >> 3 !== side) out[n++] = from | to << 7;
            break;
          }
        }
        continue;
      }
      const steps = type === N ? JUMPS : type === S ? STEPS[side] : type === K ? AROUND : DIAGONAL;
      for (let j = 0; j < steps.length; j++) {
        const to = from + steps[j];
        if (to & 0x88) continue;
        const p = board[to];
        if (p ? p >> 3 !== side : !capturesOnly) out[n++] = from | to << 7;
      }
    }
    return n;
  }

  legalMoves() {
    const buffer = new Int32Array(160);
    const n = this.generate(buffer, 0, false);
    return [...buffer.subarray(0, n)].filter((m) => this.make(m) && (this.undo(), true));
  }

  /** Earlier occurrences of this position in the game, up to `most`. */
  repeats(most = 2) {
    let found = 0;
    for (let i = this.ply - 4; i >= this.fresh; i -= 2) {
      if (this.keyLo[i] === this.lo && this.keyHi[i] === this.hi && ++found >= most) break;
    }
    return found;
  }

  // Counts every positional term, White minus Black, into this.term (see TERM_MG for the list).
  terms() {
    const { board, list, num, king, term } = this;
    term.fill(0);
    for (let c = 0; c < 2; c++) {
      const own = c << 3, ownPawn = own + P, foePawn = ownPawn ^ 8, up = FORWARD[c], enemyKing = king[c ^ 1], sign = c ? -1 : 1;
      const goal = PROMOTION_RANK[c];
      let danger = 0;
      for (let i = c * 32, end = i + num[c]; i < end; i++) {
        const sq = list[i], type = board[sq] & 7;
        const ahead = sq + up, back = sq - up;
        const guarded = (board[back - 1] === ownPawn && !((back - 1) & 0x88)) || (board[back + 1] === ownPawn && !((back + 1) & 0x88));
        if (type === P) {
          if (guarded) term[0] += sign;
          if (board[ahead] && board[ahead] >> 3 !== c) term[1] += sign;
          if (!((sq + 1) & 0x88) && board[sq + 1] === ownPawn) term[2] += sign;
          let free = true;
          for (let t = ahead; free; t += up) {
            if (board[t] === foePawn || (!((t - 1) & 0x88) && board[t - 1] === foePawn) || (!((t + 1) & 0x88) && board[t + 1] === foePawn)) free = false;
            if (t >> 4 === goal) break;
          }
          if (free) term[3] += sign;
          continue;
        }
        const near = distance(sq, enemyKing);
        if (type === K) {
          for (let j = 0; j < 8; j++) { const t = sq + AROUND[j]; if (!(t & 0x88) && board[t] && board[t] >> 3 === c) term[19] += sign; }
          continue;
        }
        const hit = (board[ahead - 1] === foePawn && !((ahead - 1) & 0x88)) || (board[ahead + 1] === foePawn && !((ahead + 1) & 0x88));
        if (type === R) {
          let room = 0;
          for (let j = 0; j < 4; j++) {
            const d = STRAIGHT[j];
            for (let t = sq + d; !(t & 0x88); t += d) {
              const p = board[t];
              if (!p) { room++; continue; }
              if (p >> 3 !== c) room++;
              break;
            }
          }
          term[4] += sign * room;
          let mine = false, theirs = false;
          for (let t = sq & 7; t < 128; t += 16) { if (board[t] === ownPawn) mine = true; else if (board[t] === foePawn) theirs = true; }
          if (!mine) term[theirs ? 5 : 6] += sign;
          if (hit) term[9] += sign;
          term[18] += sign * (7 - near);
          if ((sq & 7) === (enemyKing & 7) || sq >> 4 === enemyKing >> 4) danger += 2;
        } else if (type === N) {
          let room = 0;
          for (let j = 0; j < 8; j++) { const t = sq + JUMPS[j]; if (!(t & 0x88) && !(board[t] && board[t] >> 3 === c)) room++; }
          term[7] += sign * room;
          if (hit) term[8] += sign;
          if (guarded) term[12] += sign;
          term[15] += sign * (7 - near);
          if (near <= 3) danger += 2;
        } else {
          const khon = type === S;
          if (hit) term[khon ? 10 : 11] += sign;
          if (guarded) term[khon ? 13 : 14] += sign;
          term[khon ? 16 : 17] += sign * (7 - near);
          if (near <= 2) danger += khon ? 3 : 2;
          for (let d = -1; d <= 1; d += 2) {
            const p = (back + d) & 0x88 ? 0 : board[back + d];
            if (p && p >> 3 === c && (p & 7) !== P && (p & 7) !== R && (p & 7) !== N) { term[20] += sign; break; }
          }
        }
      }
      term[21 + Math.min(danger, 13)] += sign;
    }
  }

  /** Centipawns from the point of view of the side to move. */
  evaluate() {
    const { board, list, num, king, counts } = this;
    // A bare king: what matters is mating before the count runs out.
    for (let strong = 0; strong < 2; strong++) {
      if (num[strong ^ 1] > 1 || num[strong] === 1) continue;
      const e = king[strong ^ 1], o = strong * 8;
      const material = Math.abs(this.eg);
      const edge = Math.max(Math.abs((e >> 4) * 2 - 7), Math.abs((e & 7) * 2 - 7)); // 1..7
      const corner = Math.abs((e >> 4) * 2 - 7) + Math.abs((e & 7) * 2 - 7); // 2..14
      let close = 0;
      for (let i = strong * 32, end = i + num[strong]; i < end; i++) if (board[list[i]] !== o + R) close += 7 - distance(list[i], e);
      let score = material + 300 + edge * 22 + corner * 8 + close * 6 + (7 - distance(king[0], king[1])) * 14;
      const mating = counts[o + R] || counts[o + S] + counts[o + N] + counts[o + M] + counts[o + F] > 1;
      if (!mating) score = 20;
      return strong === this.side ? score : -score;
    }

    let mg = this.mg, eg = this.eg;
    this.terms();
    const { term } = this;
    for (let i = 0; i < TERMS; i++) {
      const n = term[i];
      if (n) { mg += n * TERM_MG[i]; eg += n * TERM_EG[i]; }
    }
    const phase = Math.min(this.phase, FULL_PHASE);
    let score = (mg * phase + eg * (FULL_PHASE - phase)) / FULL_PHASE;
    // The nearer the board's honour is to running out, the less an advantage is worth.
    if (this.kind === 1) score *= 1 - this.value / 256;
    return Math.round(this.side ? -score : score) + 8;
  }
}

// ---------- search ----------

const TT_BITS = 20, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
const EXACT = 1, LOWER = 2, UPPER = 3;
const OUT_OF_TIME = Symbol('time');
const REDUCTION = Array.from({ length: 64 }, (_, d) => Array.from({ length: 64 }, (_, n) => (d < 3 || n < 3 ? 0 : Math.floor(0.6 + Math.log(d) * Math.log(n) / 2.1))));

export class Search {
  constructor() {
    this.ttKey = new Int32Array(TT_SIZE);
    this.ttMove = new Int32Array(TT_SIZE);
    this.ttData = new Int32Array(TT_SIZE); // score+32768 << 16 | depth << 8 | age << 2 | flag
    this.age = 0;
    this.moves = new Int32Array(160 * (MAX_PLY * 2));
    this.scores = new Int32Array(160 * (MAX_PLY * 2));
    this.killers = new Int32Array(MAX_PLY * 4);
    this.history = new Int32Array(16 * 128);
    this.counter = new Int32Array(16 * 128);
  }

  /**
   * Best move within `ms` milliseconds or `depth` plies. With `noise`, near-equal moves are
   * chosen at random (for the easier levels).
   */
  think(pos, { ms = Infinity, depth = 40, noise = 0 }) {
    this.pos = pos;
    this.nodes = 0;
    this.start = performance.now();
    this.deadline = this.start + ms;
    this.age = (this.age + 1) & 63;
    this.killers.fill(0);
    this.counter.fill(0);
    for (let i = 0; i < this.history.length; i++) this.history[i] >>= 3;

    const root = pos.legalMoves();
    if (!root.length) return null;
    if (root.length === 1 && !noise) return { move: root[0], score: 0, depth: 0, nodes: 0 };
    for (let i = root.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [root[i], root[j]] = [root[j], root[i]]; }
    if (noise) return this.casual(root, depth, noise);

    let best = { move: root[0], score: 0, depth: 0 };
    const base = pos.ply;
    let steady = 0;
    try {
      for (let d = 1; d <= depth; d++) {
        let window = 30, alpha = d > 4 ? best.score - window : -MATE, beta = d > 4 ? best.score + window : MATE;
        let result;
        for (;;) {
          result = this.root(root, d, alpha, beta, best);
          if (result.score <= alpha && alpha > -MATE) alpha = Math.max(-MATE, alpha - (window *= 3));
          else if (result.score >= beta && beta < MATE) beta = Math.min(MATE, beta + (window *= 3));
          else break;
        }
        steady = result.move === best.move ? steady + 1 : 0;
        best = { move: result.move, score: result.score, depth: d };
        if (Math.abs(best.score) > MATED && MATE - Math.abs(best.score) <= d) break;
        // Another iteration takes longer than all before it: stop early when it cannot finish
        // or when the choice has not changed for a while.
        const used = performance.now() - this.start;
        if (used > ms * (steady >= 4 ? 0.35 : 0.6)) break;
      }
    } catch (stop) {
      if (stop !== OUT_OF_TIME) throw stop;
      while (pos.ply > base) if (this.passes.has(pos.ply - 1)) pos.unpass(); else pos.undo();
    }
    return { ...best, nodes: this.nodes };
  }

  passes = new Set();

  root(moves, depth, alpha, beta, best) {
    const { pos } = this;
    this.passes.clear();
    const at = moves.indexOf(best.move);
    if (at > 0) moves.unshift(...moves.splice(at, 1));
    let top = { move: moves[0], score: -Infinity };
    for (let i = 0; i < moves.length; i++) {
      pos.make(moves[i]);
      let score;
      if (i === 0) score = -this.node(depth - 1, -beta, -alpha, 1, true);
      else {
        const less = i > 5 && depth > 3 && !pos.undoTaken[pos.ply - 1] && !pos.inCheck() ? 1 : 0;
        score = -this.node(depth - 1 - less, -alpha - 1, -alpha, 1, true);
        if (score > alpha && less) score = -this.node(depth - 1, -alpha - 1, -alpha, 1, true);
        if (score > alpha && score < beta) score = -this.node(depth - 1, -beta, -alpha, 1, true);
      }
      pos.undo();
      if (score > top.score) {
        top = { move: moves[i], score };
        if (score > alpha) {
          alpha = score;
          // Remember it at once: if time runs out, a finished improvement still counts.
          if (score < beta && depth > 1) { best.move = moves[i]; best.score = score; }
        }
      }
      if (alpha >= beta) break;
    }
    return top;
  }

  casual(root, depth, noise) {
    const { pos } = this;
    this.passes.clear();
    let top = { move: root[0], score: -Infinity, depth };
    for (const m of root) {
      pos.make(m);
      const score = -this.node(depth - 1, -MATE, MATE, 1, false);
      pos.undo();
      const felt = Math.abs(score) > MATED ? score : score + Math.random() * noise;
      if (felt > top.score) top = { move: m, score: felt, depth };
    }
    return { ...top, nodes: this.nodes };
  }

  tick() {
    if ((++this.nodes & 1023) === 0 && performance.now() > this.deadline) throw OUT_OF_TIME;
  }

  node(depth, alpha, beta, ply, canPass) {
    const { pos } = this;
    if (pos.kind && pos.countedOut()) {
      // Mate delivered on the last count still wins.
      return pos.inCheck() && !this.anyLegal(ply) ? ply - MATE : 0;
    }
    if (pos.bothBare() || pos.repeats(1)) return 0;
    if (ply >= MAX_PLY - 1) return pos.evaluate();
    alpha = Math.max(alpha, ply - MATE);
    beta = Math.min(beta, MATE - ply - 1);
    if (alpha >= beta) return alpha;

    const check = pos.inCheck();
    if (check) depth++;
    if (depth <= 0) return this.quiesce(alpha, beta, ply);
    this.tick();

    const pv = beta - alpha > 1;
    // Positions with a bare king differ by how far the count has got.
    const counted = pos.kind === 2 ? pos.value : 0;
    const lo = pos.lo ^ COUNT_LO[counted], hi = pos.hi ^ COUNT_HI[counted];
    const index = lo & TT_MASK;
    let hashMove = 0;
    if (this.ttKey[index] === hi) {
      hashMove = this.ttMove[index];
      const data = this.ttData[index], flag = data & 3;
      let score = (data >>> 16) - 32768;
      if (score > MATED) score -= ply; else if (score < -MATED) score += ply;
      if (!pv && ((data >> 8) & 255) >= depth && (flag === EXACT || (flag === LOWER ? score >= beta : score <= alpha))) return score;
    }

    const still = check ? -MATE : pos.evaluate();
    if (!pv && !check && Math.abs(beta) < MATED) {
      if (depth <= 4 && still - 90 * depth >= beta) return still;
      if (depth <= 2 && still + 220 * depth < alpha) {
        const score = this.quiesce(alpha, beta, ply);
        if (score <= alpha) return score;
      }
      // Passing is only a fair test while there are pieces to move without harm.
      if (canPass && depth >= 3 && still >= beta && pos.kind !== 2 && this.active(pos)) {
        this.passes.add(pos.ply);
        pos.pass();
        const less = 2 + (depth >> 2) + (still - beta > 200 ? 1 : 0);
        const score = -this.node(depth - 1 - less, -beta, -beta + 1, ply + 1, false);
        pos.unpass();
        this.passes.delete(pos.ply);
        if (score >= beta) return score > MATED ? beta : score;
      }
    }
    if (!hashMove && depth >= 5) depth--; // no idea where to start: look less deeply first

    const base = ply * 160, end = pos.generate(this.moves, base, false);
    const last = pos.ply ? pos.undoMove[pos.ply - 1] : 0;
    const reply = pos.board[toOf(last)] * 128 + toOf(last);
    this.order(base, end, ply, hashMove, this.counter[reply]);
    const before = alpha;
    let best = -MATE, bestMove = 0, played = 0;
    for (let i = base; i < end; i++) {
      const m = this.pick(i, end), quiet = !pos.board[toOf(m)] && !(m >> 14);
      const mover = pos.board[fromOf(m)] * 128 + toOf(m);
      if (quiet && !pv && !check && played > 0 && best > -MATED) {
        if (depth <= 3 && played >= 6 + depth * depth * 3) continue;
        if (depth <= 3 && still + 120 + 110 * depth <= alpha) continue;
      }
      if (!pos.make(m)) continue;
      played++;
      let score;
      if (played === 1) score = -this.node(depth - 1, -beta, -alpha, ply + 1, true);
      else {
        let less = quiet && !check && depth >= 3 ? REDUCTION[Math.min(depth, 63)][Math.min(played, 63)] : 0;
        if (less) {
          if (pv) less--;
          if (this.history[mover] > 4000) less--;
          if (m === this.killers[ply * 2] || pos.inCheck()) less--;
          less = Math.max(0, Math.min(less, depth - 2));
        }
        score = -this.node(depth - 1 - less, -alpha - 1, -alpha, ply + 1, true);
        if (less && score > alpha) score = -this.node(depth - 1, -alpha - 1, -alpha, ply + 1, true);
        if (score > alpha && score < beta) score = -this.node(depth - 1, -beta, -alpha, ply + 1, true);
      }
      pos.undo();
      if (score > best) {
        best = score;
        bestMove = m;
        if (score > alpha) alpha = score;
        if (alpha >= beta) {
          if (quiet) this.reward(m, mover, reply, depth, ply, base, i);
          break;
        }
      }
    }
    if (!played) return check ? ply - MATE : 0;

    let store = best;
    if (store > MATED) store += ply; else if (store < -MATED) store -= ply;
    const flag = best >= beta ? LOWER : best > before ? EXACT : UPPER;
    const old = this.ttData[index];
    if (this.ttKey[index] === hi || ((old >> 2) & 63) !== this.age || ((old >> 8) & 255) <= depth + 2) {
      this.ttKey[index] = hi;
      this.ttMove[index] = bestMove || hashMove;
      this.ttData[index] = (store + 32768) << 16 | Math.min(depth, 255) << 8 | this.age << 2 | flag;
    }
    return best;
  }

  active(pos) {
    const o = pos.side << 3;
    return pos.counts[o + R] * 2 + pos.counts[o + N] + pos.counts[o + S] >= 2;
  }

  anyLegal(ply) {
    const { pos } = this, base = ply * 160, end = pos.generate(this.moves, base, false);
    for (let i = base; i < end; i++) if (pos.make(this.moves[i])) { pos.undo(); return true; }
    return false;
  }

  quiesce(alpha, beta, ply) {
    const { pos } = this;
    this.tick();
    const still = pos.evaluate();
    if (still >= beta || ply >= MAX_PLY * 2 - 2) return still;
    let best = still;
    if (still > alpha) alpha = still;
    const base = ply * 160, end = pos.generate(this.moves, base, true);
    this.order(base, end, 0, 0, 0);
    for (let i = base; i < end; i++) {
      const m = this.pick(i, end), taken = pos.board[toOf(m)] & 7;
      const gain = VALUE[taken] + (m >> 14 ? 70 : 0);
      if (still + gain + 130 <= alpha) continue;
      if (this.scores[i] < 0) break; // only losing captures are left
      if (!pos.make(m)) continue;
      const score = -this.quiesce(-beta, -alpha, ply + 1);
      pos.undo();
      if (score > best) {
        best = score;
        if (score > alpha) alpha = score;
        if (alpha >= beta) break;
      }
    }
    return best;
  }

  order(base, end, ply, hashMove, counter) {
    const { pos, moves, scores, history } = this;
    for (let i = base; i < end; i++) {
      const m = moves[i], from = m & 127, to = (m >> 7) & 127;
      const taken = pos.board[to] & 7, type = pos.board[from] & 7;
      if (m === hashMove) scores[i] = 1 << 30;
      else if (taken) {
        const swap = VALUE[taken] - (VALUE[type] || 50);
        // A capture by something bigger only counts as good when the square is unguarded.
        scores[i] = swap >= -30 || !pos.attacked(to, pos.side ^ 1) ? (1 << 28) + VALUE[taken] * 16 - VALUE[type] : -(1 << 20) + swap;
      } else if (m >> 14) scores[i] = 1 << 27;
      else if (m === this.killers[ply * 2]) scores[i] = (1 << 26) + 2;
      else if (m === this.killers[ply * 2 + 1]) scores[i] = (1 << 26) + 1;
      else if (m === counter) scores[i] = 1 << 26;
      else scores[i] = history[pos.board[from] * 128 + to];
    }
  }

  pick(i, end) {
    const { moves, scores } = this;
    let best = i;
    for (let j = i + 1; j < end; j++) if (scores[j] > scores[best]) best = j;
    const m = moves[best], s = scores[best];
    moves[best] = moves[i]; scores[best] = scores[i];
    moves[i] = m; scores[i] = s;
    return m;
  }

  reward(m, mover, reply, depth, ply, base, i) {
    const { killers, history, pos } = this;
    if (killers[ply * 2] !== m) { killers[ply * 2 + 1] = killers[ply * 2]; killers[ply * 2] = m; }
    this.counter[reply] = m;
    const bonus = Math.min(depth * depth * 16, 1200);
    history[mover] += bonus - ((history[mover] * bonus) >> 14);
    for (let j = base; j < i; j++) {
      const other = this.moves[j];
      if (pos.board[toOf(other)]) continue;
      const k = pos.board[fromOf(other)] * 128 + toOf(other);
      history[k] -= bonus + ((history[k] * bonus) >> 14);
    }
  }
}

export const LEVELS = {
  easy: { depth: 1, noise: 150 },
  medium: { depth: 3, noise: 45 },
  hard: { ms: 250 },
  expert: { ms: 1000 },
};

let search;
/** Move for a game given as the list of moves played ("e3e4"), or null when it is over. */
export function bestMove(moves, level, fen = START) {
  const pos = new Position(fen);
  for (const name of moves) pos.make(pos.legalMoves().find((m) => moveName(m) === name));
  search ??= new Search();
  const found = search.think(pos, LEVELS[level]);
  if (!found) return null;
  return { from: squareName(fromOf(found.move)), to: squareName(toOf(found.move)), ...(found.move >> 14 && { promotion: 'f' }) };
}
