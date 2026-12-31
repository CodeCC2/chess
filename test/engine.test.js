import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { Position, bestMove, LEVELS } from '../public/engine.js';

function perft(pos, depth) {
  if (!depth) return 1;
  let n = 0;
  for (const m of pos.moves()) {
    if (!pos.make(m)) continue;
    n += perft(pos, depth - 1);
    pos.undo();
  }
  return n;
}

// Published perft counts covering castling, en passant, pins and promotions.
for (const [fen, depth, nodes] of [
  ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 4, 197281],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 3, 97862],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 4, 43238],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
]) {
  test(`perft ${fen}`, () => assert.equal(perft(new Position(fen), depth), nodes));
}

test('finds mate in one', () => {
  for (const level of Object.keys(LEVELS)) {
    const g = new Chess('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1');
    g.move(bestMove(g.fen(), level));
    assert.ok(g.isCheckmate(), level);
  }
});

test('returns null when there is no legal move', () => {
  assert.equal(bestMove('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', 'easy'), null);
});

test('plays only legal moves, and medium beats easy', { timeout: 120_000 }, () => {
  const score = { easy: 0, medium: 0 };
  for (let game = 0; game < 6; game++) {
    const g = new Chess();
    const sides = game % 2 ? { w: 'easy', b: 'medium' } : { w: 'medium', b: 'easy' };
    const seen = [];
    while (!g.isGameOver() && seen.length < 300) {
      seen.push(g.fen());
      g.move(bestMove(g.fen(), sides[g.turn()], seen));
    }
    if (g.isCheckmate()) score[sides[g.turn() === 'w' ? 'b' : 'w']]++;
  }
  assert.ok(score.medium > score.easy, JSON.stringify(score));
});

test('converts king and queen against a bare king', { timeout: 60_000 }, () => {
  const g = new Chess('8/8/8/4k3/8/8/8/3QK3 w - - 0 1');
  const seen = [];
  while (!g.isGameOver()) {
    seen.push(g.fen());
    g.move(bestMove(g.fen(), g.turn() === 'w' ? 'hard' : 'medium', seen));
  }
  assert.ok(g.isCheckmate(), g.fen());
});
