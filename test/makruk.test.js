import test from 'node:test';
import assert from 'node:assert/strict';
import { Position, bestMove, moveName } from '../docs/makruk-engine.js';
import { Makruk } from '../docs/makruk.js';
import { Search } from '../docs/search.js';
import { newGame, outcome } from '../docs/variants.js';

const perft = (p, depth) => {
  if (!depth) return 1;
  let n = 0;
  for (const m of p.legalMoves()) { p.make(m); n += perft(p, depth - 1); p.undo(); }
  return n;
};
const play = (game, moves) => { for (const m of moves.split(' ')) game.move(m); return game; };
const to = (game, square) => game.moves({ square, verbose: true }).map((m) => m.to).sort().join(' ');

test('makruk: move generation matches published perft numbers', () => {
  assert.deepEqual([1, 2, 3, 4].map((d) => perft(new Position(), d)), [23, 529, 12012, 273026]);
});

test('makruk: set-up and how each piece moves', () => {
  const g = newGame('makruk');
  assert.equal(g.get('d1').type, 'k');
  assert.equal(g.get('e1').type, 'm');
  assert.equal(g.get('e8').type, 'k');
  assert.equal(g.get('a3').type, 'p');
  const one = (piece) => to(new Makruk(`7k/8/8/8/3${piece}4/8/8/K7 w`), 'd4');
  assert.equal(one('M'), 'c3 c5 e3 e5');
  assert.equal(one('F'), 'c3 c5 e3 e5');
  assert.equal(one('S'), 'c3 c5 d5 e3 e5');
  assert.equal(one('P'), 'd5');
  assert.equal(one('N'), 'b3 b5 c2 c6 e2 e6 f3 f5');
  assert.equal(to(new Makruk('7k/8/8/8/3s4/8/8/K7 b'), 'd4'), 'c3 c5 d3 e3 e5'); // Black's khon steps down the board
});

test('makruk: a pawn turns over on the sixth rank, moving or capturing', () => {
  const g = new Makruk('7k/8/3n4/2P5/8/8/8/K7 w');
  assert.equal(to(g, 'c5'), 'c6 d6');
  const m = g.move({ from: 'c5', to: 'd6', promotion: undefined });
  assert.equal(m.promotion, 'f');
  assert.equal(m.captured, 'n');
  assert.equal(g.get('d6').type, 'f');
  g.undo();
  assert.equal(g.get('c5').type, 'p');
  assert.equal(g.get('d6').type, 'n');
});

test('makruk: undo returns to exactly the same position', () => {
  const g = newGame('makruk');
  const start = g.fen();
  play(g, 'c3c4 f6f5 b1c3 g8f6 c4c5 d6c5 d3d4 c5d4 e3d4 e6e5 d4e5 f6e4 e5e6');
  while (g.undo());
  assert.equal(g.fen(), start);
});

test('makruk: no moves without check is a draw, with check it is mate', () => {
  assert.deepEqual(outcome(new Makruk('k7/2K5/1M6/8/8/8/8/8 b')), { winner: null, reason: 'stalemate' });
  assert.deepEqual(outcome(new Makruk('k6R/8/1K6/8/8/8/8/8 b')), { winner: 'w', reason: 'checkmate' });
  assert.deepEqual(outcome(new Makruk('k7/8/8/8/8/8/8/K7 w')), { winner: null, reason: 'material' });
});

test('makruk: the same position three times is a draw', () => {
  const g = play(newGame('makruk'), 'b1d2 b8d7 d2b1 d7b8 b1d2 b8d7 d2b1');
  assert.equal(outcome(g), null);
  g.move('d7b8');
  assert.deepEqual(outcome(g), { winner: null, reason: 'repetition' });
});

test('makruk: counting starts with the pieces on the board and follows the pieces\' honour', () => {
  const limit = (white) => new Makruk(`7k/8/8/8/8/8/${white}/K7 w`).counting().limit;
  assert.equal(limit('RR6'), 8);
  assert.equal(limit('RSN5'), 16);
  assert.equal(limit('SSN5'), 22);
  assert.equal(limit('SNN5'), 32);
  assert.equal(limit('SN6'), 44);
  assert.equal(limit('NM6'), 64);
  assert.equal(newGame('makruk').counting(), null);

  // Taking the last pawn bares the king: three pieces are left, so its first move counts four.
  const g = new Makruk('7k/8/8/8/8/8/p7/RK6 w');
  assert.equal(g.counting(), null);
  g.move('a1a2');
  assert.deepEqual(g.counting(), { honour: 'pieces', count: 3, limit: 16, by: 'b' });
  g.move('h8g8');
  assert.equal(g.counting().count, 4);
  g.move('b1c2');
  assert.equal(g.counting().count, 4); // only the bare king counts
});

test('makruk: when nobody is bare the count is 64 moves', () => {
  const g = new Makruk('r6k/8/8/8/8/8/8/1K4R1 w');
  assert.deepEqual(g.counting(), { honour: 'board', count: 0, limit: 64, by: null });
  g.move('g1g2');
  g.move('a8a7');
  assert.equal(g.counting().count, 1);
});

test('makruk: the game is drawn once the count passes its limit', () => {
  const g = new Makruk('7k/8/8/8/8/8/R7/K7 b 2 15 16');
  g.move('h8g8');
  assert.equal(outcome(g), null);
  g.move('a2a3');
  g.move('g8h8');
  assert.deepEqual(outcome(g), { winner: null, reason: 'counting' });
});

test('makruk bot: takes a mate in one and has no move when the game is over', () => {
  for (const level of ['medium', 'hard', 'expert']) {
    assert.deepEqual(bestMove([], level, 'k7/8/1K6/8/8/8/8/7R w'), { from: 'h1', to: 'h8' });
  }
  assert.equal(bestMove([], 'hard', 'k6R/8/1K6/8/8/8/8/8 b'), null);
});

test('makruk bot: mates a bare king with a rook before the count of 16 runs out', () => {
  const pos = new Position('3k4/8/8/3K4/8/8/8/7R w');
  const search = new Search();
  while (pos.legalMoves().length && !pos.expired()) pos.make(search.think(pos, { ms: 150 }).move);
  assert.ok(pos.inCheck() && !pos.legalMoves().length, pos.fen());
});

test('makruk bot: replies in time even at the highest level', () => {
  for (const moves of [[], ['c3c4', 'f6f5', 'b1c3', 'g8f6', 'c4c5', 'd6c5']]) {
    const start = performance.now();
    assert.ok(bestMove(moves, 'expert'));
    assert.ok(performance.now() - start < 1300);
  }
});

test('makruk bot: hard beats easy', () => {
  const pos = new Position();
  const played = [];
  while (pos.legalMoves().length && !pos.expired() && played.length < 160) {
    const m = pos.side === 0 ? bestMove(played, 'hard') : bestMove(played, 'easy');
    const move = pos.legalMoves().find((x) => moveName(x) === m.from + m.to);
    played.push(moveName(move));
    pos.make(move);
  }
  assert.ok(pos.side === 1 && pos.inCheck() && !pos.legalMoves().length, `${played.length} ${pos.fen()}`);
});
