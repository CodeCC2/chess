// Makruk behind the same interface as chess.js, as far as this game uses it. Moves are
// written as "e3e4" in history(), which move() also accepts.
//
// Pieces: k khun, m met, s khon, n ma, r ruea, p bia, f bia ngai (promoted pawn).
import { LETTERS, Position, START, moveName } from './makruk-engine.js';
import { fromOf, parseSquare, squareName, toOf } from './search.js';

const COLORS = 'wb';

export class Makruk {
  #pos;
  #played = [];

  constructor(fen = START) {
    this.#pos = new Position(fen);
  }

  #piece(code, sq) {
    return code ? { square: squareName(sq), type: LETTERS[code & 7], color: COLORS[code >> 3] } : null;
  }

  #describe(m) {
    const { board } = this.#pos;
    const piece = this.#piece(board[fromOf(m)]), taken = this.#piece(board[toOf(m)]);
    return {
      color: piece.color, piece: piece.type, from: squareName(fromOf(m)), to: squareName(toOf(m)),
      ...(taken && { captured: taken.type }), ...(m >> 14 && { promotion: 'f' }),
    };
  }

  fen() {
    return this.#pos.fen();
  }

  turn() {
    return COLORS[this.#pos.side];
  }

  get(square) {
    const sq = parseSquare(square);
    return this.#piece(this.#pos.board[sq], sq);
  }

  board() {
    return Array.from({ length: 8 }, (_, r) => Array.from({ length: 8 }, (_, f) => this.#piece(this.#pos.board[r * 16 + f], r * 16 + f)));
  }

  findPiece({ type, color }) {
    return this.board().flat().filter((p) => p?.type === type && p.color === color).map((p) => p.square);
  }

  moves({ square, verbose = false } = {}) {
    let legal = this.#pos.legalMoves();
    if (square) legal = legal.filter((m) => fromOf(m) === parseSquare(square));
    return legal.map((m) => (verbose ? this.#describe(m) : moveName(m)));
  }

  /** Takes "e3e4" or { from, to }. Throws on an illegal move, like chess.js. */
  move(wanted) {
    const name = typeof wanted === 'string' ? wanted : wanted.from + wanted.to;
    const m = this.#pos.legalMoves().find((x) => moveName(x) === name);
    if (m === undefined) throw new Error(`Invalid move: ${name}`);
    const described = this.#describe(m);
    this.#pos.make(m);
    described.check = this.isCheckmate() ? '#' : this.isCheck() ? '+' : '';
    this.#played.push(described);
    return described;
  }

  undo() {
    const last = this.#played.pop();
    if (!last) return null;
    this.#pos.undo();
    return last;
  }

  history({ verbose = false } = {}) {
    return this.#played.map((m) => (verbose ? { ...m } : m.from + m.to));
  }

  isCheck() {
    return this.#pos.inCheck();
  }

  isCheckmate() {
    return this.isCheck() && !this.#pos.legalMoves().length;
  }

  isStalemate() {
    return !this.isCheck() && !this.#pos.legalMoves().length;
  }

  isInsufficientMaterial() {
    return this.#pos.dead();
  }

  isThreefoldRepetition() {
    return this.#pos.repeats(2) >= 2;
  }

  /** The count (nap sak) ran out before mate. */
  isCountedOut() {
    return this.#pos.expired();
  }

  /**
   * The count in progress, or null. `honour` is 'board' (nobody bared, 64 moves) or 'pieces'
   * (against a bare king, counting on from the number of pieces); `by` is who is being chased.
   */
  counting() {
    const { kind, value, limit, num } = this.#pos;
    if (!kind) return null;
    if (kind === 1) return { honour: 'board', count: value >> 1, limit, by: null };
    return { honour: 'pieces', count: value, limit, by: COLORS[num[0] === 1 ? 0 : 1] };
  }
}
