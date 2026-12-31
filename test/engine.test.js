import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { LEVELS, Position, START, bestMove, moveName } from '../docs/engine.js';
import { Search } from '../docs/search.js';

const perft = (pos, depth) => {
  let n = 0;
  for (const m of pos.legalMoves()) { pos.make(m); n += depth > 1 ? perft(pos, depth - 1) : 1; pos.undo(); }
  return n;
};

// Published perft counts covering castling, en passant, pins and promotions.
for (const [fen, depth, nodes] of [
  [START, 4, 197281],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 3, 97862],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 4, 43238],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
  ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', 3, 62379],
]) {
  test(`perft ${fen}`, () => assert.equal(perft(new Position(fen), depth), nodes));
}

// Plays a game to the end; `level` maps each colour to a level.
function playOut(level, fen = START, most = 300) {
  const g = new Chess(fen);
  const moves = [];
  while (!g.isGameOver() && moves.length < most) {
    const m = bestMove(moves, level[g.turn()], fen);
    g.move(m); // throws when illegal
    moves.push(m.from + m.to + (m.promotion ?? ''));
  }
  return g;
}

test('undo, castling, en passant and promotion leave the position as it was', () => {
  for (const [fen, name] of [
    ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1g1'], ['r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1', 'e8c8'],
    ['4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'e5d6'], ['1n2k3/P7/8/8/8/8/8/4K3 w - - 0 1', 'a7b8n'],
  ]) {
    const pos = new Position(fen), g = new Chess(fen);
    const before = [pos.lo, pos.hi, pos.mg, pos.eg, pos.rights, pos.ep, pos.board.join()];
    pos.make(pos.legalMoves().find((m) => moveName(m) === name));
    g.move(name);
    const fresh = new Position(g.fen());
    assert.deepEqual([pos.lo, pos.hi, pos.board.join()], [fresh.lo, fresh.hi, fresh.board.join()], name);
    pos.undo();
    assert.deepEqual([pos.lo, pos.hi, pos.mg, pos.eg, pos.rights, pos.ep, pos.board.join()], before, name);
  }
});

test('judges a position the same for both colours', () => {
  const white = new Position('r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P1B2/2PBPN2/PP1N1PPP/R2QK2R w KQ - 0 8');
  const black = new Position('r2qk2r/pp1n1ppp/2pbpn2/3p1b2/2PP4/2N1PN2/PP2BPPP/R1BQ1RK1 b kq - 0 8');
  assert.equal(white.evaluate(), black.evaluate());
});

test('finds mate in one', () => {
  for (const level of Object.keys(LEVELS)) {
    const g = new Chess('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1');
    g.move(bestMove([], level, g.fen()));
    assert.ok(g.isCheckmate(), level);
  }
});

test('returns null when there is no legal move', () => {
  assert.equal(bestMove([], 'easy', '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), null);
});

test('replies in time even at the highest level', () => {
  for (const moves of [[], ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6']]) {
    const start = performance.now();
    assert.ok(bestMove(moves, 'expert'));
    assert.ok(performance.now() - start < 1300);
  }
});

test('finds a winning sacrifice within a second', () => {
  // Morphy's Opera Game: 16. Qb8+ Nxb8 17. Rd8#
  assert.deepEqual(bestMove([], 'expert', '4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 1 16'), { from: 'b3', to: 'b8', promotion: undefined });
});

test('plays only legal moves, and medium beats easy', { timeout: 120_000 }, () => {
  const score = { easy: 0, medium: 0 };
  for (let game = 0; game < 6; game++) {
    const level = game % 2 ? { w: 'easy', b: 'medium' } : { w: 'medium', b: 'easy' };
    const g = playOut(level);
    if (g.isCheckmate()) score[level[g.turn() === 'w' ? 'b' : 'w']]++;
  }
  assert.ok(score.medium > score.easy, JSON.stringify(score));
});

test('mates a bare king with a queen, a rook, or bishop and knight', { timeout: 60_000 }, () => {
  const search = new Search();
  for (const fen of ['8/8/8/4k3/8/8/8/3QK3 w - - 0 1', '8/8/8/4k3/8/8/8/3RK3 w - - 0 1', '8/8/8/4k3/8/8/8/2B1K1N1 w - - 0 1']) {
    const pos = new Position(fen);
    while (pos.legalMoves().length && !pos.expired() && !pos.dead() && pos.repeats(2) < 2) pos.make(search.think(pos, { ms: 60 }).move);
    assert.ok(pos.inCheck() && !pos.legalMoves().length, fen);
  }
});
