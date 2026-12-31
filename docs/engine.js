// Chess position and evaluation for search.js. Like the Makruk one it is written for speed:
// typed arrays, integer moves and incremental hashing, because the bot has about a second to
// think in a browser.
//
// Squares are rank*16+file with rank 0 = the 8th rank (0x88 board). A piece is colour*8+type.
// A move is from | to<<7 | special<<14, special being the promotion piece or EN_PASSANT.
import { Search, fromOf, keys, parseSquare, squareName, toOf } from './search.js';

const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6, EN_PASSANT = 6;
const LETTERS = ' pnbrqk';
export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const DIAGONAL = [-17, -15, 15, 17];
const STRAIGHT = [-16, -1, 1, 16];
const AROUND = [...DIAGONAL, ...STRAIGHT];
const JUMPS = [-33, -31, -18, -14, 14, 18, 31, 33];
const FORWARD = [-16, 16]; // by colour
const FIRST_RANK = [6, 1], LAST_RANK = [0, 7]; // where pawns start and promote, by colour
const RAYS = [null, null, JUMPS, DIAGONAL, STRAIGHT, AROUND, AROUND];
const WK = 1, WQ = 2, BK = 4, BQ = 8;
// Castling rights that survive a move touching each square.
const RIGHTS = new Uint8Array(128).fill(15);
RIGHTS[0] = 15 & ~BQ; RIGHTS[7] = 15 & ~BK; RIGHTS[4] = 15 & ~(BK | BQ);
RIGHTS[112] = 15 & ~WQ; RIGHTS[119] = 15 & ~WK; RIGHTS[116] = 15 & ~(WK | WQ);
const HISTORY = 4096;

export const moveName = (m) => squareName(fromOf(m)) + squareName(toOf(m)) + (m >> 14 && m >> 14 !== EN_PASSANT ? LETTERS[m >> 14] : '');

// King steps between two squares, looked up by the difference of their numbers.
const DISTANCE = new Uint8Array(256);
for (let a = 0; a < 128; a++) {
  for (let b = 0; b < 128; b++) {
    if ((a | b) & 0x88) continue;
    DISTANCE[a - b + 128] = Math.max(Math.abs((a >> 4) - (b >> 4)), Math.abs((a & 7) - (b & 7)));
  }
}

// ---------- evaluation tables ----------

// Fitted by regression to the judgement of a much deeper search (Stockfish) on 121,880 positions,
// in centipawns. Files a-d of each rank (the other half mirrors them), the piece's far rank first.
const VALUE = [0, 100, 374, 389, 562, 1056, 0]; // rough worth in an exchange, by piece type
const PHASE = [0, 0, 1, 1, 2, 4, 0];
const FULL_PHASE = 24;
const MIDDLE = [
  [104,107,110,113,123,105,68,191,98,105,109,130,80,107,101,125,74,89,107,100,75,98,84,60,76,106,86,43,48,51,54,57], // pawn
  [291,361,293,406,358,363,450,321,363,468,411,527,432,445,429,466,428,414,459,462,420,447,442,435,398,382,428,455,280,428,445,401], // knight
  [400,206,380,346,401,389,332,315,431,437,466,437,423,434,440,463,443,424,436,475,430,442,452,420,359,459,448,441,388,433,425,421], // bishop
  [549,570,541,490,444,458,510,581,526,542,555,588,511,551,542,516,493,517,512,502,503,524,502,491,499,504,534,518,537,535,560,558], // rook
  [1102,1020,1104,1076,1083,1008,1090,1098,1133,1090,1074,1133,1126,1084,1096,1113,1113,1095,1118,1114,1107,1133,1114,1124,1094,1134,1139,1145,1097,1110,1108,1142], // queen
  [-30,7,-40,-1,-4,7,-52,-3,-50,-98,-10,-162,-1,-89,-154,-70,-67,-8,-59,-57,97,62,4,10,83,90,78,64,95,144,100,121], // king
];
const END = [
  [159,159,159,159,105,119,123,101,93,96,74,72,108,131,112,94,103,113,92,89,85,90,97,119,97,97,105,117,61,61,61,61], // pawn
  [279,295,336,362,370,301,334,361,331,295,368,333,344,352,357,369,343,343,375,382,328,334,358,355,297,327,335,332,321,304,318,364], // knight
  [353,404,303,406,367,363,396,387,370,366,355,374,360,369,354,370,345,357,377,367,339,378,371,390,378,344,332,358,372,385,360,362], // bishop
  [634,622,633,603,577,569,539,534,616,615,605,624,631,606,620,628,608,624,601,612,596,588,580,604,610,602,570,594,586,591,569,566], // rook
  [883,1008,1013,982,1014,1014,1013,1008,972,1056,1050,992,1078,1116,1032,1057,965,1128,1051,1034,959,989,1063,998,955,947,936,978,1065,981,984,929], // queen
  [-60,-37,15,79,3,39,29,-9,26,56,47,42,-14,37,38,33,-3,-25,22,11,-56,-2,8,12,-35,-13,-5,-9,-82,-57,-41,-54], // king
];

// Positional terms, in the order used by Position.terms(). 0-4 pawns: isolated, doubled, side by
// side, guarded, blocked; 5-13 passed pawns: by steps taken, piece in front, distance of the own
// and the enemy king; 14 bishop pair; 15-18 room for N B R Q; 19-20 cramped minor or rook;
// 21-23 rook on an open file, half-open file, seventh rank; 24-25 minor or major hit by a pawn;
// 26-28 guarded knight, bishop, knight outpost; 29-31 own king: pawns one and two steps ahead,
// open files; 32-34 attacks on a major by a minor, on a queen by a rook, on a minor; 35 bishop
// outpost; 36 on: one entry for every amount of pressure on the enemy king.
const TERMS = 54;
export const TERM_MG = [-8, 2, 10, 15, -3, 32, 2, 2, 39, 68, 140, -9, 0, -4, 67, 12, 9, 12, 4, 4, 16, 74, 22, 55, -59, -46, 3, 6, 47, 28, 4, -30, 42, 55, 7, 53, 0, 0, 8, 32, 20, 66, 70, 80, 69, 146, 58, 198, 103, 178, 151, 137, 148, 160];
export const TERM_EG = [-2, -36, 14, 12, -30, -4, 11, -22, -33, 32, 7, -10, 6, 13, 35, -1, 4, 2, 16, -40, -33, -21, 21, 61, -43, -42, -8, 3, 22, -11, -7, -8, 29, 49, 42, -14, 0, 0, 22, -13, -13, -12, -34, -14, -32, -48, -6, 12, -72, 56, 25, 43, 46, 50];
// (end of fitted numbers)

const MG = new Int16Array(16 * 128), EG = new Int16Array(16 * 128);
for (let type = P; type <= K; type++) {
  for (let i = 0; i < 64; i++) {
    const half = (i >> 3) * 4 + Math.min(i & 7, 7 - (i & 7));
    const white = (i >> 3) * 16 + (i & 7), black = white ^ 112;
    MG[type * 128 + white] = MIDDLE[type - 1][half]; EG[type * 128 + white] = END[type - 1][half];
    MG[(8 + type) * 128 + black] = -MIDDLE[type - 1][half]; EG[(8 + type) * 128 + black] = -END[type - 1][half];
  }
}
// Weight of each square a piece attacks next to the enemy king, by piece type.
const PRESSURE = [0, 0, 2, 2, 3, 4, 0];

const zobrist = keys(0x1b873593);
const LO = zobrist.table(16 * 128), HI = zobrist.table(16 * 128);
const RIGHTS_LO = zobrist.table(16), RIGHTS_HI = zobrist.table(16);
const EP_LO = zobrist.table(128), EP_HI = zobrist.table(128);
const SIDE_LO = zobrist.next(), SIDE_HI = zobrist.next();

// Evaluations of positions met recently.
const CACHE_MASK = (1 << 16) - 1;
const cacheKey = new Int32Array(CACHE_MASK + 1), cacheScore = new Int32Array(CACHE_MASK + 1);

export class Position {
  constructor(fen = START) {
    this.worth = VALUE;
    this.board = new Uint8Array(128);
    this.list = new Uint8Array(64); // piece squares, 32 per colour
    this.slot = new Uint8Array(128); // square -> index in list
    this.num = [0, 0];
    this.king = [0, 0];
    this.counts = new Uint8Array(16); // how many of each piece
    this.lo = this.hi = this.mg = this.eg = this.phase = 0;
    this.term = new Int32Array(TERMS);
    this.hitByPawn = [new Int32Array(144), new Int32Array(144)]; // stamped with the current look
    this.look = 0;
    this.front = new Int32Array(20); // rank of the pawn nearest the 1st rank (White) or 8th (Black) on each file
    this.ply = 0;
    this.undoMove = new Int32Array(HISTORY);
    this.undoTaken = new Uint8Array(HISTORY);
    this.undoState = new Int32Array(HISTORY); // rights | ep<<4
    this.undoFresh = new Int32Array(HISTORY);
    this.keyLo = new Int32Array(HISTORY);
    this.keyHi = new Int32Array(HISTORY);

    const [rows, side, castling = '-', ep = '-', quiet = 0] = fen.split(' ');
    rows.split('/').forEach((row, r) => {
      let f = 0;
      for (const ch of row) {
        if (ch >= '1' && ch <= '8') f += Number(ch);
        else this.put((ch === ch.toLowerCase() ? 8 : 0) + LETTERS.indexOf(ch.toLowerCase()), r * 16 + f++);
      }
    });
    this.side = side === 'b' ? 1 : 0;
    if (this.side) { this.lo ^= SIDE_LO; this.hi ^= SIDE_HI; }
    this.rights = 0;
    this.ep = 0; // square behind a pawn that can be taken in passing, 0 for none
    this.restate([...castling].reduce((all, c) => all | ({ K: WK, Q: WQ, k: BK, q: BQ }[c] ?? 0), 0), ep === '-' ? 0 : parseSquare(ep));
    this.fresh = -Number(quiet); // ply of the last capture or pawn move: nothing before it can repeat
    this.remember();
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

  restate(rights, ep) {
    this.lo ^= RIGHTS_LO[this.rights] ^ RIGHTS_LO[rights] ^ EP_LO[this.ep] ^ EP_LO[ep];
    this.hi ^= RIGHTS_HI[this.rights] ^ RIGHTS_HI[rights] ^ EP_HI[this.ep] ^ EP_HI[ep];
    this.rights = rights;
    this.ep = ep;
  }

  remember() {
    this.keyLo[this.ply] = this.lo;
    this.keyHi[this.ply] = this.hi;
  }

  // ---------- making moves ----------

  /** Plays a pseudo-legal move; returns false (and takes it back) if it leaves the king attacked. */
  make(m) {
    const from = m & 127, to = (m >> 7) & 127, special = m >> 14, us = this.side;
    const { board, ply } = this;
    const piece = board[from], taken = board[to], type = piece & 7;
    this.undoMove[ply] = m;
    this.undoTaken[ply] = taken;
    this.undoState[ply] = this.rights | this.ep << 4;
    this.undoFresh[ply] = this.fresh;
    if (taken) this.take(taken, to);
    let ep = 0;
    if (type === P) {
      if (special === EN_PASSANT) this.take((us ^ 1) * 8 + P, to - FORWARD[us]);
      if (special && special !== EN_PASSANT) {
        this.take(piece, from);
        this.put(us * 8 + special, to);
      } else {
        this.shift(piece, from, to);
        // Only worth noting when a pawn stands ready to take it.
        const foe = (us ^ 1) * 8 + P;
        if (to - from === 32 || from - to === 32) {
          if ((!((to + 1) & 0x88) && board[to + 1] === foe) || (!((to - 1) & 0x88) && board[to - 1] === foe)) ep = (from + to) >> 1;
        }
      }
    } else {
      this.shift(piece, from, to);
      if (type === K && (to - from === 2 || from - to === 2)) this.castle(us, from, to, false);
    }
    const rights = this.rights & RIGHTS[from] & RIGHTS[to];
    if (rights !== this.rights || ep !== this.ep) this.restate(rights, ep);
    if (this.attacked(this.king[us], us ^ 1)) {
      this.restore(m, taken, us);
      this.restate(this.undoState[ply] & 15, this.undoState[ply] >> 4);
      return false;
    }
    this.side = us ^ 1;
    this.lo ^= SIDE_LO; this.hi ^= SIDE_HI;
    this.ply = ply + 1;
    if (taken || type === P) this.fresh = this.ply;
    this.remember();
    return true;
  }

  castle(us, from, to, back) {
    const corner = to > from ? from + 3 : from - 4, beside = (from + to) >> 1;
    if (back) this.shift(us * 8 + R, beside, corner);
    else this.shift(us * 8 + R, corner, beside);
  }

  restore(m, taken, us) {
    const from = m & 127, to = (m >> 7) & 127, special = m >> 14, piece = this.board[to];
    if (special && special !== EN_PASSANT) {
      this.take(piece, to);
      this.put(us * 8 + P, from);
    } else {
      this.shift(piece, to, from);
      if (special) this.put((us ^ 1) * 8 + P, to - FORWARD[us]);
      if ((piece & 7) === K && (to - from === 2 || from - to === 2)) this.castle(us, from, to, true);
    }
    if (taken) this.put(taken, to);
  }

  undo() {
    const ply = --this.ply;
    this.side ^= 1;
    this.lo ^= SIDE_LO; this.hi ^= SIDE_HI;
    this.restore(this.undoMove[ply], this.undoTaken[ply], this.side);
    const state = this.undoState[ply];
    if (state !== (this.rights | this.ep << 4)) this.restate(state & 15, state >> 4);
    this.fresh = this.undoFresh[ply];
  }

  pass() {
    const { ply } = this;
    this.undoState[ply] = this.rights | this.ep << 4;
    this.undoFresh[ply] = this.fresh;
    this.undoMove[ply] = this.undoTaken[ply] = 0;
    if (this.ep) this.restate(this.rights, 0);
    this.side ^= 1;
    this.lo ^= SIDE_LO; this.hi ^= SIDE_HI;
    this.ply = ply + 1;
    this.fresh = this.ply; // a pass must not count towards a repetition
    this.remember();
  }

  unpass() {
    const ply = --this.ply;
    this.side ^= 1;
    this.lo ^= SIDE_LO; this.hi ^= SIDE_HI;
    this.restate(this.undoState[ply] & 15, this.undoState[ply] >> 4);
    this.fresh = this.undoFresh[ply];
  }

  attacked(sq, by) {
    const { board, counts } = this, own = by << 3;
    // A pawn of `by` attacks sq from one rank behind it.
    const back = sq - FORWARD[by];
    if (!((back - 1) & 0x88) && board[back - 1] === own + P) return true;
    if (!((back + 1) & 0x88) && board[back + 1] === own + P) return true;
    if (counts[own + N]) {
      for (let i = 0; i < 8; i++) {
        const t = sq + JUMPS[i];
        if (!(t & 0x88) && board[t] === own + N) return true;
      }
    }
    if (DISTANCE[sq - this.king[by] + 128] === 1) return true;
    const queen = own + Q;
    if (counts[own + B] || counts[queen]) {
      for (let i = 0; i < 4; i++) {
        const d = DIAGONAL[i];
        for (let t = sq + d; !(t & 0x88); t += d) {
          const p = board[t];
          if (p) { if (p === own + B || p === queen) return true; break; }
        }
      }
    }
    if (counts[own + R] || counts[queen]) {
      for (let i = 0; i < 4; i++) {
        const d = STRAIGHT[i];
        for (let t = sq + d; !(t & 0x88); t += d) {
          const p = board[t];
          if (p) { if (p === own + R || p === queen) return true; break; }
        }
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
    const add = (from, to, promotes) => {
      if (!promotes) { out[n++] = from | to << 7; return; }
      out[n++] = from | to << 7 | Q << 14;
      if (!capturesOnly) for (let t = N; t <= R; t++) out[n++] = from | to << 7 | t << 14;
    };
    for (let i = side * 32, end = i + this.num[side]; i < end; i++) {
      const from = list[i], type = board[from] & 7;
      if (type === P) {
        const up = FORWARD[side], ahead = from + up;
        const promotes = ahead >> 4 === LAST_RANK[side];
        for (let d = -1; d <= 1; d += 2) {
          const to = ahead + d;
          if (to & 0x88) continue;
          if (board[to]) { if (board[to] >> 3 !== side) add(from, to, promotes); }
          else if (to === this.ep && this.ep) out[n++] = from | to << 7 | EN_PASSANT << 14;
        }
        if (!board[ahead] && (promotes || !capturesOnly)) {
          add(from, ahead, promotes);
          if (!capturesOnly && from >> 4 === FIRST_RANK[side] && !board[ahead + up]) out[n++] = from | (ahead + up) << 7;
        }
        continue;
      }
      const rays = RAYS[type];
      if (type === N || type === K) {
        for (let j = 0; j < 8; j++) {
          const to = from + rays[j];
          if (to & 0x88) continue;
          const p = board[to];
          if (p ? p >> 3 !== side : !capturesOnly) out[n++] = from | to << 7;
        }
        if (type === K && !capturesOnly && this.rights) {
          const rights = side ? this.rights >> 2 : this.rights & 3, foe = side ^ 1;
          if (rights && !this.attacked(from, foe)) {
            if (rights & 1 && !board[from + 1] && !board[from + 2] && !this.attacked(from + 1, foe)) out[n++] = from | (from + 2) << 7;
            if (rights & 2 && !board[from - 1] && !board[from - 2] && !board[from - 3] && !this.attacked(from - 1, foe)) out[n++] = from | (from - 2) << 7;
          }
        }
        continue;
      }
      for (let j = 0; j < rays.length; j++) {
        const d = rays[j];
        for (let to = from + d; !(to & 0x88); to += d) {
          const p = board[to];
          if (!p) { if (!capturesOnly) out[n++] = from | to << 7; continue; }
          if (p >> 3 !== side) out[n++] = from | to << 7;
          break;
        }
      }
    }
    return n;
  }

  legalMoves() {
    const buffer = new Int32Array(256);
    const n = this.generate(buffer, 0, false);
    return [...buffer.subarray(0, n)].filter((m) => this.make(m) && (this.undo(), true));
  }

  // ---------- draws and hints for the search ----------

  /** Earlier occurrences of this position in the game, up to `most`. */
  repeats(most = 2) {
    let found = 0;
    const oldest = Math.max(0, this.fresh);
    for (let i = this.ply - 4; i >= oldest; i -= 2) {
      if (this.keyLo[i] === this.lo && this.keyHi[i] === this.hi && ++found >= most) break;
    }
    return found;
  }

  /** Not enough pieces left for anybody to mate. */
  dead() {
    if (this.num[0] + this.num[1] > 3) return false;
    const { counts } = this;
    return !(counts[P] || counts[8 + P] || counts[R] || counts[8 + R] || counts[Q] || counts[8 + Q]);
  }

  /** Fifty moves by each side without a capture or a pawn move. */
  expired() {
    return this.ply - this.fresh >= 100;
  }

  salt() {
    return 0;
  }

  mayPass() {
    const { counts } = this, o = this.side << 3;
    return counts[o + N] + counts[o + B] + counts[o + R] + counts[o + Q] > 0;
  }

  bonus(m) {
    return m >> 14 === EN_PASSANT ? VALUE[P] : VALUE[m >> 14] - VALUE[P];
  }

  // ---------- evaluation ----------

  // Counts every positional term, White minus Black, into this.term (see TERM_MG for the list).
  terms() {
    const { board, list, num, king, counts, term, front } = this;
    term.fill(0);
    const look = ++this.look;
    // Files are stored at 1..8 (White) and 11..18 (Black) so that neighbours always exist.
    front.fill(-1, 0, 10);
    front.fill(8, 10, 20);
    for (let c = 0; c < 2; c++) {
      const pawn = c * 8 + P, up = FORWARD[c], hits = this.hitByPawn[c];
      if (!counts[pawn]) continue;
      for (let i = c * 32, end = i + num[c]; i < end; i++) {
        const sq = list[i];
        if (board[sq] !== pawn) continue;
        const f = c * 10 + 1 + (sq & 7), r = sq >> 4;
        if (c ? r < front[f] : r > front[f]) front[f] = r;
        hits[sq + up - 1] = hits[sq + up + 1] = look; // off-board squares are never read
      }
    }
    for (let c = 0; c < 2; c++) {
      const foe = c ^ 1, pawn = c * 8 + P, up = FORWARD[c], sign = c ? -1 : 1;
      const ours = this.hitByPawn[c], theirs = this.hitByPawn[foe], ownKing = king[c], enemyKing = king[foe];
      const mine = c * 10 + 1, other = foe * 10 + 1;
      let danger = 0, attackers = 0;
      if (counts[c * 8 + B] > 1) term[14] += sign;
      for (let i = c * 32, end = i + num[c]; i < end; i++) {
        const sq = list[i], type = board[sq] & 7, f = sq & 7, r = sq >> 4;
        if (type === P) {
          const none = c ? 8 : -1;
          if (front[mine + f - 1] === none && front[mine + f + 1] === none) term[0] += sign;
          const ahead = sq + up;
          if (front[mine + f] !== r) term[1] += sign; // another own pawn stands behind it
          if (!((sq + 1) & 0x88) && board[sq + 1] === pawn) term[2] += sign;
          if (ours[sq] === look) term[3] += sign;
          if (board[ahead] && board[ahead] >> 3 === foe) term[4] += sign;
          const free = c
            ? front[other + f] <= r && front[other + f - 1] <= r && front[other + f + 1] <= r
            : front[other + f] >= r && front[other + f - 1] >= r && front[other + f + 1] >= r;
          if (free) {
            const gone = c ? r - 1 : 6 - r; // steps taken so far, 0..5
            term[5 + gone] += sign;
            if (board[ahead]) term[11] += sign * gone;
            if (gone > 1) {
              term[12] += sign * (7 - DISTANCE[ownKing - ahead + 128]) * (gone - 1);
              term[13] += sign * DISTANCE[enemyKing - ahead + 128] * (gone - 1);
            }
          }
          continue;
        }
        if (type === K) {
          for (let d = -1; d <= 1; d++) {
            if ((sq + d) & 0x88) continue;
            const a = sq + up + d, b = a + up;
            if (!(a & 0x88) && board[a] === pawn) term[29] += sign;
            else if (!(b & 0x88) && board[b] === pawn) term[30] += sign;
            if (front[mine + f + d] === (c ? 8 : -1)) term[31] += sign;
          }
          continue;
        }
        // Squares a piece can go to without being taken by a pawn, and those beside the enemy king.
        const rays = RAYS[type];
        let room = 0, near = 0;
        for (let j = 0; j < rays.length; j++) {
          const d = rays[j];
          for (let t = sq + d; !(t & 0x88); t += d) {
            if (DISTANCE[t - enemyKing + 128] <= 1) near++;
            const p = board[t];
            if (!p) { if (theirs[t] !== look) room++; if (type === N) break; continue; }
            if (p >> 3 === c) break;
            const hit = p & 7;
            if (theirs[t] !== look) room++;
            if (type < R ? hit === R || hit === Q : type === R && hit === Q) term[type === R ? 33 : 32] += sign;
            else if (hit !== P && hit !== K && theirs[t] !== look) term[34] += sign;
            break;
          }
        }
        if (near) { danger += near * PRESSURE[type]; attackers++; }
        term[13 + type] += sign * room; // 15 knight, 16 bishop, 17 rook, 18 queen
        if (theirs[sq] === look) term[type < R ? 24 : 25] += sign;
        if (type < R) {
          if (room < 3) term[19] += sign;
          if (ours[sq] === look) {
            term[24 + type] += sign; // 26 knight, 27 bishop
            const safe = c
              ? front[other + f - 1] <= r && front[other + f + 1] <= r
              : front[other + f - 1] >= r && front[other + f + 1] >= r;
            if (safe && (c ? r > 3 : r < 4)) term[type === N ? 28 : 35] += sign;
          }
        } else if (type === R) {
          if (room < 4) term[20] += sign;
          if (front[mine + f] === (c ? 8 : -1)) term[front[other + f] === (foe ? 8 : -1) ? 21 : 22] += sign;
          if (r === (c ? 6 : 1)) term[23] += sign;
        }
      }
      if (attackers > 1) term[36 + Math.min(17, danger >> 1)] += sign;
    }
  }

  /** Centipawns from the point of view of the side to move. */
  evaluate() {
    const { num, king, counts, term } = this;
    // A bare king: drive it to the edge and bring our own king closer.
    for (let strong = 0; strong < 2; strong++) {
      if (num[strong ^ 1] > 1 || num[strong] === 1) continue;
      const o = strong * 8, e = king[strong ^ 1];
      let score = Math.abs(this.eg);
      const bishops = counts[o + B], knights = counts[o + N], heavy = counts[o + R] + counts[o + Q];
      if (heavy || bishops > 1 || (bishops && knights)) {
        const r = e >> 4, f = e & 7;
        const edge = Math.max(Math.abs(r * 2 - 7), Math.abs(f * 2 - 7)); // 1..7
        score += 400 + edge * 20 + (Math.abs(r * 2 - 7) + Math.abs(f * 2 - 7)) * 6 + (7 - DISTANCE[king[0] - king[1] + 128]) * 16;
        if (!heavy && bishops === 1 && !counts[o + P]) { // mate only works in a corner of the bishop's colour
          let light = 0;
          for (let i = strong * 32; i < strong * 32 + num[strong]; i++) { const sq = this.list[i]; if ((this.board[sq] & 7) === B) light = ((sq >> 4) + sq) & 1; }
          const [a, b] = light ? [7, 112] : [0, 119];
          score += (7 - Math.min(DISTANCE[e - a + 128], DISTANCE[e - b + 128])) * 45;
        }
      } else if (!counts[o + P]) score = 0;
      return strong === this.side ? score : -score;
    }

    const slot = (this.lo ^ this.hi >>> 7) & CACHE_MASK;
    if (cacheKey[slot] === this.hi) return cacheScore[slot];
    let { mg, eg } = this;
    this.terms();
    for (let i = 0; i < TERMS; i++) {
      const n = term[i];
      if (n) { mg += n * TERM_MG[i]; eg += n * TERM_EG[i]; }
    }
    const phase = Math.min(this.phase, FULL_PHASE);
    let score = (mg * phase + eg * (FULL_PHASE - phase)) / FULL_PHASE;
    // Endings that are hard to win: no pawns and hardly more pieces, or bishops that never meet.
    const o = score > 0 ? 0 : 8, w = o ^ 8;
    if (!counts[o + P]) {
      const pieces = (s) => VALUE[N] * (counts[s + N] + counts[s + B]) + VALUE[R] * counts[s + R] + VALUE[Q] * counts[s + Q];
      const lead = pieces(o) - pieces(w);
      if (lead < VALUE[R] - VALUE[P]) score *= pieces(o) < VALUE[R] ? 0.05 : 0.25;
    } else if (this.phase === 2 && counts[B] === 1 && counts[8 + B] === 1) {
      let colours = 0;
      for (let c = 0; c < 2; c++) for (let i = c * 32; i < c * 32 + num[c]; i++) { const sq = this.list[i]; if ((this.board[sq] & 7) === B) colours += ((sq >> 4) + sq) & 1; }
      if (colours === 1) score *= 0.55;
    }
    const result = Math.round(this.side ? -score : score) + 12;
    cacheKey[slot] = this.hi;
    cacheScore[slot] = result;
    return result;
  }
}

export const LEVELS = {
  easy: { depth: 1, noise: 160 },
  medium: { depth: 2, noise: 40 },
  hard: { ms: 250 },
  expert: { ms: 1000 },
};

let search;
/** Move for a game given as the list of moves played ("e2e4", "e7e8q"), or null when it is over. */
export function bestMove(moves, level, fen = START) {
  const pos = new Position(fen);
  for (const name of moves) pos.make(pos.legalMoves().find((m) => moveName(m) === name));
  search ??= new Search();
  const found = search.think(pos, LEVELS[level]);
  if (!found) return null;
  const name = moveName(found.move);
  return { from: name.slice(0, 2), to: name.slice(2, 4), promotion: name[4] };
}
