// Game tree search shared by the chess and Makruk bots: iterative deepening, principal
// variation search with a transposition table, null move, late move reductions and quiescence.
//
// A game plugs in through its Position class:
//   board, side, ply, lo, hi         0x88 squares (colour*8+type), side to move, half-moves made, hash
//   undoMove, undoTaken              what was played and taken at each earlier ply
//   make(m), undo(), pass(), unpass(), generate(out, n, capturesOnly), legalMoves()
//   inCheck(), attacked(sq, by), evaluate()
//   repeats(most), dead(), expired()  draws: repetition, nobody can win, move count ran out
//   salt()                           anything else that tells two positions apart, 0..79
//   mayPass()                        false where being forced to move could be the whole point
//   worth                            rough value by piece type
//   bonus(m)                         what a move gains besides the piece on its target square
//
// A move is from | to<<7 | special<<14, where special marks promotions and other forcing moves.
export const MATE = 30_000;
const MATED = MATE - 500; // scores beyond this are forced mates
const MAX_PLY = 64;
const WIDTH = 256; // room for the moves of one ply

export const fromOf = (m) => m & 127;
export const toOf = (m) => (m >> 7) & 127;
export const squareName = (sq) => 'abcdefgh'[sq & 7] + (8 - (sq >> 4));
export const parseSquare = (s) => (8 - Number(s[1])) * 16 + 'abcdefgh'.indexOf(s[0]);

/** Repeatable random numbers for hash keys. */
export function keys(seed) {
  let x = seed;
  const next = () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return x | 0;
  };
  return { next, table: (length) => Int32Array.from({ length }, next) };
}
const salts = keys(0x2545f491);
const SALT_LO = salts.table(80), SALT_HI = salts.table(80);
SALT_LO[0] = SALT_HI[0] = 0;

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
    this.moves = new Int32Array(WIDTH * (MAX_PLY * 2));
    this.scores = new Int32Array(WIDTH * (MAX_PLY * 2));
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
        const before = best.move;
        let window = 30, alpha = d > 4 ? best.score - window : -MATE, beta = d > 4 ? best.score + window : MATE;
        let result;
        for (;;) {
          result = this.root(root, d, alpha, beta, best);
          if (result.score <= alpha && alpha > -MATE) alpha = Math.max(-MATE, alpha - (window *= 3));
          else if (result.score >= beta && beta < MATE) beta = Math.min(MATE, beta + (window *= 3));
          else break;
        }
        steady = result.move === before ? steady + 1 : 0;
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
          if (depth > 1) { best.move = moves[i]; best.score = score; }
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
    if (pos.expired()) {
      // Mate delivered on the last count still wins.
      return pos.inCheck() && !this.anyLegal(ply) ? ply - MATE : 0;
    }
    if (pos.dead() || pos.repeats(1)) return 0;
    if (ply >= MAX_PLY - 1) return pos.evaluate();
    alpha = Math.max(alpha, ply - MATE);
    beta = Math.min(beta, MATE - ply - 1);
    if (alpha >= beta) return alpha;

    const check = pos.inCheck();
    if (check) depth++;
    if (depth <= 0) return this.quiesce(alpha, beta, ply);
    this.tick();

    const pv = beta - alpha > 1;
    const salt = pos.salt();
    const lo = pos.lo ^ SALT_LO[salt], hi = pos.hi ^ SALT_HI[salt];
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
      if (canPass && depth >= 3 && still >= beta && pos.mayPass()) {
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

    const base = ply * WIDTH, end = pos.generate(this.moves, base, false);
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

  anyLegal(ply) {
    const { pos } = this, base = ply * WIDTH, end = pos.generate(this.moves, base, false);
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
    const base = ply * WIDTH, end = pos.generate(this.moves, base, true);
    this.order(base, end, 0, 0, 0);
    for (let i = base; i < end; i++) {
      const m = this.pick(i, end), taken = pos.board[toOf(m)] & 7;
      const gain = pos.worth[taken] + (m >> 14 ? pos.bonus(m) : 0);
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
    const { worth } = pos;
    for (let i = base; i < end; i++) {
      const m = moves[i], from = m & 127, to = (m >> 7) & 127;
      const taken = pos.board[to] & 7, type = pos.board[from] & 7;
      if (m === hashMove) scores[i] = 1 << 30;
      else if (taken) {
        const swap = worth[taken] - (worth[type] || 50);
        // A capture by something bigger only counts as good when the square is unguarded.
        scores[i] = swap >= -30 || !pos.attacked(to, pos.side ^ 1) ? (1 << 28) + worth[taken] * 16 - worth[type] : -(1 << 20) + swap;
      } else if (m >> 14) scores[i] = (1 << 27) + (m >> 14); // a queen before lesser pieces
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
