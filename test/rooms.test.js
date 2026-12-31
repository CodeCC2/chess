import test from 'node:test';
import assert from 'node:assert/strict';
import { Lobby } from '../docs/rooms.js';

class Client {
  constructor(lobby) { this.lobby = lobby; }
  send(msg) {
    if (msg.t === 'seat') this.seat = msg;
    else if (msg.t === 'state') this.state = msg;
    else if (msg.t === 'error') this.error = msg.code;
    else this.last = msg.t;
  }
  do(t, extra = {}) { this.error = null; this.lobby.handle(this, { t, ...extra }); }
  move(uci) { this.do('move', { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); }
}

function pair(tc = '0+0', options) {
  const lobby = new Lobby(options);
  const w = new Client(lobby), b = new Client(lobby);
  w.do('create', { tc, color: 'w' });
  b.do('join', { code: w.seat.code.toLowerCase() });
  return { lobby, w, b };
}
const play = (w, b, moves) => moves.forEach((m, i) => (i % 2 ? b : w).move(m));

test('plays to checkmate and rematches with colours swapped', () => {
  const { w, b } = pair();
  assert.equal(b.seat.color, 'b');
  play(w, b, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  assert.deepEqual(w.state.result, { winner: 'b', reason: 'checkmate' });
  w.do('rematch');
  assert.equal(b.state.rematch, 'w');
  b.do('rematch');
  assert.equal(w.seat.color, 'b');
  assert.equal(w.state.result, null);
  assert.deepEqual(w.state.moves, []);
});

test('rejects illegal and out-of-turn moves', () => {
  const { w, b } = pair();
  b.move('e7e5');
  assert.equal(b.error, 'not_your_turn');
  w.move('e2e5');
  assert.equal(w.error, 'illegal_move');
  assert.deepEqual(w.state.moves, []);
});

test('third player cannot enter; bad code and own room are reported', () => {
  const { lobby, w } = pair();
  const c = new Client(lobby);
  c.do('join', { code: w.seat.code });
  assert.equal(c.error, 'room_full');
  c.do('join', { code: 'NOPE' });
  assert.equal(c.error, 'no_room');
  c.do('create', { tc: '5+0' });
  c.do('join', { code: c.seat.code });
  assert.equal(c.error, 'own_room');
  c.do('leave');
  c.do('create', { tc: '999+0' });
  assert.equal(c.error, 'bad_request');
});

test('restores a hosted game from a snapshot', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { lobby, w, b } = pair('5+0');
  play(w, b, ['e2e4', 'e7e5', 'g1f3']);
  const saved = JSON.parse(JSON.stringify(lobby.snapshot()));
  t.mock.timers.tick(20_000);
  const again = new Lobby();
  again.restore(saved, 'w');
  const w2 = new Client(again), b2 = new Client(again);
  w2.do('resume', { code: saved.code, token: w.seat.token });
  t.mock.timers.tick(1000);
  b2.do('resume', { code: saved.code, token: b.seat.token });
  assert.deepEqual(b2.state.moves, ['e4', 'e5', 'Nf3']);
  assert.equal(b2.state.clock.b, 299_000); // the host's absence is not charged to the guest
  b2.move('b8c6');
  assert.equal(w2.state.moves.length, 4);
});

test('draw offers: decline, stale accept, agree', () => {
  const { w, b } = pair();
  w.do('draw');
  b.do('draw', { accept: false });
  b.do('draw', { accept: true });
  assert.equal(b.state.result, null);
  assert.equal(b.state.drawOffer, null);
  w.do('draw');
  b.do('draw', { accept: true });
  assert.deepEqual(w.state.result, { winner: null, reason: 'agreement' });
});

test('resign and leaving give the opponent the win', () => {
  let { w, b } = pair();
  w.do('resign');
  assert.deepEqual(b.state.result, { winner: 'b', reason: 'resign' });
  ({ w, b } = pair());
  b.do('leave');
  assert.deepEqual(w.state.result, { winner: 'w', reason: 'left' });
  assert.equal(w.state.present.b, false);
});

test('clock flags the side to move', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { w, b } = pair('3+2');
  t.mock.timers.tick(10_000);
  w.move('e2e4');
  assert.equal(w.state.clock.w, 172_000); // 180 - 10 + 2
  t.mock.timers.tick(180_100);
  assert.deepEqual(w.state.result, { winner: 'w', reason: 'timeout' });
  assert.equal(b.state.clock.b, 0);
});

test('reconnects with the token, forfeits after the grace period', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { lobby, w, b } = pair();
  w.move('e2e4');
  lobby.disconnect(b);
  assert.equal(w.state.online.b, false);
  t.mock.timers.tick(50_000);
  const again = new Client(lobby);
  again.do('resume', { code: b.seat.code, token: 'wrong' });
  assert.equal(again.error, 'expired');
  again.do('resume', { code: b.seat.code, token: b.seat.token });
  assert.deepEqual(again.state.moves, ['e4']);
  t.mock.timers.tick(50_000);
  assert.equal(w.state.result, null);
  lobby.disconnect(again);
  t.mock.timers.tick(60_100);
  assert.deepEqual(w.state.result, { winner: 'w', reason: 'abandoned' });
  lobby.disconnect(w);
  t.mock.timers.tick(700_000);
  assert.equal(lobby.rooms.size, 0);
});

test('move helper is visible to both, follows its owner and survives a restore', () => {
  const { lobby, w, b } = pair();
  w.do('assist', { on: true });
  assert.equal(b.state.assist, 'w');
  assert.equal(lobby.snapshot().assist, 'w');
  w.do('resign');
  w.do('rematch');
  b.do('rematch');
  assert.equal(w.seat.color, 'b');
  assert.equal(b.state.assist, 'b');
  w.do('assist', { on: false });
  assert.equal(b.state.assist, null);
});
