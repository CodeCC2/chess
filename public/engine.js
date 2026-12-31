// Small self-contained chess engine: 0x88 board, alpha-beta with quiescence.
// Squares are rank*16+file with rank 0 = the 8th rank. White pieces are positive.
const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
const LETTER = ' pnbrqk';
const VALUE = [0, 100, 320, 330, 500, 900, 0];
const MATE = 100_000;
const DIRS = {
  [N]: [-33, -31, -18, -14, 14, 18, 31, 33],
  [B]: [-17, -15, 15, 17],
  [R]: [-16, -1, 1, 16],
  [Q]: [-17, -16, -15, -1, 1, 15, 16, 17],
  [K]: [-17, -16, -15, -1, 1, 15, 16, 17],
};
const WK = 1, WQ = 2, BK = 4, BQ = 8;
// Castling rights that survive a move touching each square.
const RIGHTS = new Uint8Array(128).fill(15);
RIGHTS[0] = 15 & ~BQ; RIGHTS[7] = 15 & ~BK; RIGHTS[4] = 15 & ~(BK | BQ);
RIGHTS[112] = 15 & ~WQ; RIGHTS[119] = 15 & ~WK; RIGHTS[116] = 15 & ~(WK | WQ);

// Piece-square tables from White's side, 8th rank first (Michniewski's simplified evaluation).
const PST = {
  [P]: [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
  [N]: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30, -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
  [B]: [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10, -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
  [R]: [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
  [Q]: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
  [K]: [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20],
};
const KING_END = [-50,-40,-30,-20,-20,-30,-40,-50, -30,-20,-10,0,0,-10,-20,-30, -30,-10,20,30,30,20,-10,-30, -30,-10,30,40,40,30,-10,-30, -30,-10,30,40,40,30,-10,-30, -30,-10,20,30,30,20,-10,-30, -30,-30,0,0,0,0,-30,-30, -50,-30,-30,-30,-30,-30,-30,-50];

const name = (sq) => 'abcdefgh'[sq & 7] + (8 - (sq >> 4));
const parse = (s) => (8 - Number(s[1])) * 16 + 'abcdefgh'.indexOf(s[0]);
class Timeout extends Error {}

export class Position {
  constructor(fen) {
    const [board, side, castling, ep] = fen.split(' ');
    this.b = new Int8Array(128);
    this.king = { 1: 0, [-1]: 0 };
    board.split('/').forEach((row, r) => {
      let f = 0;
      for (const ch of row) {
        if (ch >= '1' && ch <= '8') { f += Number(ch); continue; }
        const color = ch === ch.toLowerCase() ? -1 : 1;
        const type = LETTER.indexOf(ch.toLowerCase());
        const sq = r * 16 + f++;
        this.b[sq] = color * type;
        if (type === K) this.king[color] = sq;
      }
    });
    this.side = side === 'w' ? 1 : -1;
    this.rights = [...castling].reduce((m, c) => m | ({ K: WK, Q: WQ, k: BK, q: BQ }[c] ?? 0), 0);
    this.ep = ep && ep !== '-' ? parse(ep) : -1;
    this.stack = [];
  }

  attacked(sq, by) {
    const { b } = this;
    // A pawn of `by` attacks sq from one rank behind it.
    for (const d of by === 1 ? [15, 17] : [-15, -17]) if (!((sq + d) & 0x88) && b[sq + d] === by * P) return true;
    for (const d of DIRS[N]) if (!((sq + d) & 0x88) && b[sq + d] === by * N) return true;
    for (const d of DIRS[K]) {
      const slider = d === 1 || d === -1 || d === 16 || d === -16 ? R : B;
      for (let t = sq + d, first = true; !(t & 0x88); t += d, first = false) {
        const p = b[t] * by;
        if (!b[t]) continue;
        if (p === Q || p === slider || (first && p === K)) return true;
        break;
      }
    }
    return false;
  }

  inCheck(side = this.side) {
    return this.attacked(this.king[side], -side);
  }

  // Pseudo-legal moves; make() rejects those that leave the king in check.
  moves(capturesOnly = false) {
    const { b, side } = this;
    const out = [];
    const push = (from, to, cap, promo = 0, ep = false) => out.push({ from, to, cap, promo, ep, score: 0 });
    for (let from = 0; from < 120; from++) {
      if (from & 0x88) { from += 7; continue; }
      const type = b[from] * side;
      if (type <= 0) continue;
      if (type === P) {
        const up = -16 * side;
        const lastRank = side === 1 ? 0 : 7;
        const add = (to, cap) => {
          if (to >> 4 === lastRank) for (const promo of [Q, N, R, B]) push(from, to, cap, promo);
          else push(from, to, cap);
        };
        for (const d of [up - 1, up + 1]) {
          const to = from + d;
          if (to & 0x88) continue;
          if (b[to] * side < 0) add(to, -b[to] * side);
          else if (to === this.ep) push(from, to, P, 0, true);
        }
        const one = from + up;
        if (!b[one] && (!capturesOnly || one >> 4 === lastRank)) {
          add(one, 0);
          if (!capturesOnly && from >> 4 === (side === 1 ? 6 : 1) && !b[one + up]) push(from, one + up, 0);
        }
        continue;
      }
      const slides = type === B || type === R || type === Q;
      for (const d of DIRS[type]) {
        for (let to = from + d; !(to & 0x88); to += d) {
          if (!b[to]) { if (!capturesOnly) push(from, to, 0); }
          else { if (b[to] * side < 0) push(from, to, -b[to] * side); break; }
          if (!slides) break;
        }
      }
      if (type === K && !capturesOnly) {
        const [short, long] = side === 1 ? [WK, WQ] : [BK, BQ];
        const free = (sq) => !this.attacked(sq, -side);
        if (this.rights & short && !b[from + 1] && !b[from + 2] && free(from) && free(from + 1)) push(from, from + 2, 0);
        if (this.rights & long && !b[from - 1] && !b[from - 2] && !b[from - 3] && free(from) && free(from - 1)) push(from, from - 2, 0);
      }
    }
    return out;
  }

  make(m) {
    const { b, side } = this;
    const piece = b[m.from];
    this.stack.push({ m, piece, taken: b[m.to], rights: this.rights, ep: this.ep });
    b[m.to] = m.promo ? m.promo * side : piece;
    b[m.from] = 0;
    if (m.ep) b[m.to + 16 * side] = 0;
    if (piece === K * side) {
      this.king[side] = m.to;
      if (m.to - m.from === 2) { b[m.from + 1] = b[m.from + 3]; b[m.from + 3] = 0; }
      if (m.to - m.from === -2) { b[m.from - 1] = b[m.from - 4]; b[m.from - 4] = 0; }
    }
    this.rights &= RIGHTS[m.from] & RIGHTS[m.to];
    this.ep = piece === P * side && Math.abs(m.to - m.from) === 32 ? (m.from + m.to) / 2 : -1;
    this.side = -side;
    if (this.inCheck(side)) { this.undo(); return false; }
    return true;
  }

  undo() {
    const { b } = this;
    const { m, piece, taken, rights, ep } = this.stack.pop();
    this.side = -this.side;
    const { side } = this;
    b[m.from] = piece;
    b[m.to] = taken;
    if (m.ep) b[m.to + 16 * side] = -P * side;
    if (piece === K * side) {
      this.king[side] = m.from;
      if (m.to - m.from === 2) { b[m.from + 3] = b[m.from + 1]; b[m.from + 1] = 0; }
      if (m.to - m.from === -2) { b[m.from - 4] = b[m.from - 1]; b[m.from - 1] = 0; }
    }
    this.rights = rights;
    this.ep = ep;
  }

  // Centipawns from the side to move.
  evaluate() {
    const { b } = this;
    let score = 0;
    const force = { 1: 0, [-1]: 0 };
    const pawns = { 1: 0, [-1]: 0 };
    for (let sq = 0; sq < 120; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      const p = b[sq];
      if (!p) continue;
      const c = p > 0 ? 1 : -1;
      const type = p * c;
      if (type === K) continue;
      if (type === P) pawns[c]++; else force[c] += VALUE[type];
      const i = (sq >> 4) * 8 + (sq & 7);
      score += c * (VALUE[type] + PST[type][c === 1 ? i : i ^ 56]);
    }
    const table = force[1] + force[-1] <= 2600 ? KING_END : PST[K];
    for (const c of [1, -1]) {
      const sq = this.king[c];
      const i = (sq >> 4) * 8 + (sq & 7);
      score += c * table[c === 1 ? i : i ^ 56];
      // Against a bare king, drive it to the edge and bring our own king closer.
      if (force[c] >= 500 && !force[-c] && !pawns[-c]) {
        const e = this.king[-c];
        const edge = Math.abs((e >> 4) - 3.5) + Math.abs((e & 7) - 3.5);
        const gap = Math.max(Math.abs((e >> 4) - (sq >> 4)), Math.abs((e & 7) - (sq & 7)));
        score += c * (edge * 15 - gap * 10);
      }
    }
    return score * this.side;
  }

  key() {
    return `${this.b.join()}|${this.side}|${this.rights}`;
  }
}

class Search {
  constructor(pos, deadline) {
    Object.assign(this, { pos, deadline, nodes: 0, killers: [], history: new Int32Array(128 * 128) });
  }

  tick() {
    if ((++this.nodes & 1023) === 0 && performance.now() > this.deadline) throw new Timeout();
  }

  order(moves, ply) {
    const { b } = this.pos;
    for (const m of moves) {
      if (m.cap || m.promo) m.score = 1e8 + VALUE[m.cap] * 10 + VALUE[m.promo] * 10 - VALUE[Math.abs(b[m.from])];
      else if (this.killers[ply] === m.from * 128 + m.to) m.score = 9e7;
      else m.score = this.history[m.from * 128 + m.to];
    }
    return moves.sort((x, y) => y.score - x.score);
  }

  quiesce(alpha, beta, ply) {
    this.tick();
    const { pos } = this;
    const stand = pos.evaluate();
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    for (const m of this.order(pos.moves(true), ply)) {
      if (!pos.make(m)) continue;
      const score = -this.quiesce(-beta, -alpha, ply + 1);
      pos.undo();
      if (score >= beta) return score;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  negamax(depth, alpha, beta, ply) {
    const { pos } = this;
    const check = pos.inCheck();
    if (check && ply < 30) depth++;
    if (depth <= 0) return this.quiesce(alpha, beta, ply);
    this.tick();
    let any = false;
    for (const m of this.order(pos.moves(), ply)) {
      if (!pos.make(m)) continue;
      let score;
      if (!any) score = -this.negamax(depth - 1, -beta, -alpha, ply + 1);
      else {
        score = -this.negamax(depth - 1, -alpha - 1, -alpha, ply + 1);
        if (score > alpha && score < beta) score = -this.negamax(depth - 1, -beta, -alpha, ply + 1);
      }
      pos.undo();
      any = true;
      if (score > alpha) alpha = score;
      if (alpha >= beta) {
        if (!m.cap) {
          this.killers[ply] = m.from * 128 + m.to;
          this.history[m.from * 128 + m.to] += depth * depth;
        }
        break;
      }
    }
    if (!any) return check ? ply - MATE : 0;
    return alpha;
  }
}

export const LEVELS = {
  easy: { depth: 1, noise: 160 },
  medium: { depth: 2, noise: 40 },
  hard: { depth: 5, ms: 1000, noise: 0 },
  expert: { depth: 40, ms: 3000, noise: 0 },
};

// `seen` holds FENs already reached in the game, so a winning engine avoids repeating.
export function bestMove(fen, level = 'medium', seen = []) {
  const { depth, ms = Infinity, noise } = LEVELS[level];
  const pos = new Position(fen);
  const search = new Search(pos, performance.now() + ms);
  const visited = new Set(seen.map((f) => new Position(f).key()));
  let root = pos.moves().filter((m) => pos.make(m) && (m.repeats = visited.has(pos.key()), pos.undo(), true));
  if (!root.length) return null;
  root = search.order(root.sort(() => Math.random() - 0.5), 0); // vary between equal moves

  const base = pos.stack.length;
  let best = root[0];
  for (let d = 1; d <= depth; d++) {
    let alpha = -Infinity;
    let leader = null;
    try {
      for (const m of root) {
        pos.make(m);
        // With noise every move needs its exact score, so search the full window.
        const floor = noise ? -Infinity : alpha;
        let score = m.repeats ? 0 : -search.negamax(d - 1, -Infinity, -floor, 1);
        pos.undo();
        if (noise) score += Math.random() * noise;
        if (score > alpha) { alpha = score; leader = m; }
      }
    } catch (err) {
      if (!(err instanceof Timeout)) throw err;
      while (pos.stack.length > base) pos.undo();
      if (leader) best = leader; // root[0] was the previous best, so any leader is at least as good
      break;
    }
    best = leader;
    root = [best, ...root.filter((m) => m !== best)];
    if (Math.abs(alpha) > MATE - 200) break;
  }
  return { from: name(best.from), to: name(best.to), promotion: best.promo ? LETTER[best.promo] : undefined };
}
