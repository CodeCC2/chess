// Online game rooms. The server owns the rules, the clocks and the result;
// clients only send intentions. Transport is any object with send(object).
import { randomBytes, randomInt } from 'node:crypto';
import { Chess } from 'chess.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alikes (I/1, O/0)
export const TIME_CONTROLS = ['0+0', '3+2', '5+0', '10+0', '15+10'];

const other = (c) => (c === 'w' ? 'b' : 'w');

export class GameError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

class Room {
  constructor(code, tc, quick) {
    const [minutes, inc] = tc.split('+').map(Number);
    Object.assign(this, { code, tc, quick, inc: inc * 1000, base: minutes * 60_000 });
    this.players = { w: null, b: null };
    this.absence = { w: null, b: null }; // timers running while a player is offline
    this.absentUntil = { w: null, b: null };
    this.reset();
  }

  reset() {
    this.chess = new Chess();
    this.clock = this.base ? { w: this.base, b: this.base } : null;
    this.turnStarted = Date.now();
    this.result = null;
    this.drawOffer = null;
    this.rematch = null;
  }

  get started() {
    return Boolean(this.players.w && this.players.b);
  }

  get playing() {
    return this.started && !this.result;
  }

  remaining(color) {
    const running = this.playing && this.chess.turn() === color;
    return Math.max(0, this.clock[color] - (running ? Date.now() - this.turnStarted : 0));
  }

  state() {
    const online = (c) => Boolean(this.players[c]?.conn);
    const left = (c) => (this.absentUntil[c] ? Math.max(0, this.absentUntil[c] - Date.now()) : null);
    return {
      t: 'state',
      code: this.code,
      tc: this.tc,
      started: this.started,
      moves: this.chess.history(),
      clock: this.clock && { w: this.remaining('w'), b: this.remaining('b') },
      online: { w: online('w'), b: online('b') },
      forfeitIn: { w: left('w'), b: left('b') },
      present: { w: Boolean(this.players.w), b: Boolean(this.players.b) },
      result: this.result,
      drawOffer: this.drawOffer,
      rematch: this.rematch,
    };
  }
}

export class Lobby {
  constructor({ forfeitMs = 60_000, idleMs = 10 * 60_000, maxRooms = 5000 } = {}) {
    Object.assign(this, { forfeitMs, idleMs, maxRooms });
    this.rooms = new Map();
    this.seats = new Map(); // conn -> { room, color }
  }

  // ---- messages -----------------------------------------------------------

  handle(conn, msg) {
    try {
      switch (msg?.t) {
        case 'create': return this.create(conn, msg);
        case 'quick': return this.quick(conn, msg);
        case 'join': return this.join(conn, msg);
        case 'resume': return this.resume(conn, msg);
        case 'leave': return this.leave(conn);
        case 'move': return this.move(conn, msg);
        case 'resign': return this.resign(conn);
        case 'draw': return this.draw(conn, msg);
        case 'rematch': return this.rematch(conn);
        default: throw new GameError('bad_request');
      }
    } catch (err) {
      if (!(err instanceof GameError)) throw err;
      conn.send({ t: 'error', code: err.code });
      // Bring an optimistic client back in line with the real position.
      const seat = this.seats.get(conn);
      if (seat) conn.send(seat.room.state());
    }
  }

  create(conn, { tc, color }) {
    const room = this.open(conn, tc, false);
    this.sit(conn, room, ['w', 'b'].includes(color) ? color : 'wb'[randomInt(2)]);
    this.broadcast(room);
  }

  quick(conn, { tc }) {
    this.checkTc(tc);
    this.leave(conn);
    for (const room of this.rooms.values()) {
      const host = room.players.w ?? room.players.b;
      if (room.quick && !room.started && room.tc === tc && host?.conn) {
        return this.start(conn, room);
      }
    }
    const room = this.open(conn, tc, true);
    this.sit(conn, room, 'wb'[randomInt(2)]);
    this.broadcast(room);
  }

  join(conn, { code }) {
    const room = this.rooms.get(String(code ?? '').trim().toUpperCase());
    if (!room) throw new GameError('no_room');
    if (this.seats.get(conn)?.room === room) throw new GameError('own_room');
    if (room.started) throw new GameError('room_full');
    this.leave(conn);
    this.start(conn, room);
  }

  resume(conn, { code, token }) {
    const room = this.rooms.get(code);
    const color = room && ['w', 'b'].find((c) => room.players[c] && room.players[c].token === token);
    if (!color) throw new GameError('expired');
    if (this.seats.get(conn)?.room !== room) this.leave(conn);
    const player = room.players[color];
    if (player.conn && player.conn !== conn) {
      this.seats.delete(player.conn);
      player.conn.send({ t: 'replaced' });
    }
    player.conn = conn;
    this.seats.set(conn, { room, color });
    this.clearAbsence(room, color);
    conn.send({ t: 'seat', code: room.code, token, color });
    this.broadcast(room);
  }

  move(conn, { from, to, promotion }) {
    const { room, color } = this.seat(conn);
    if (!room.playing) throw new GameError('not_playing');
    if (room.chess.turn() !== color) throw new GameError('not_your_turn');
    if (room.clock && room.remaining(color) === 0) return this.flag(room);
    try {
      room.chess.move({ from: String(from), to: String(to), promotion: promotion && String(promotion) });
    } catch {
      throw new GameError('illegal_move');
    }
    if (room.clock) room.clock[color] = Math.max(0, room.clock[color] - (Date.now() - room.turnStarted)) + room.inc;
    room.turnStarted = Date.now();
    if (room.drawOffer === other(color)) room.drawOffer = null; // moving declines it

    const g = room.chess;
    if (g.isCheckmate()) this.finish(room, color, 'checkmate');
    else if (g.isStalemate()) this.finish(room, null, 'stalemate');
    else if (g.isInsufficientMaterial()) this.finish(room, null, 'material');
    else if (g.isThreefoldRepetition()) this.finish(room, null, 'repetition');
    else if (g.isDrawByFiftyMoves()) this.finish(room, null, 'fifty');
    else {
      this.armFlag(room);
      this.broadcast(room);
    }
  }

  resign(conn) {
    const { room, color } = this.seat(conn);
    if (!room.playing) throw new GameError('not_playing');
    this.finish(room, other(color), 'resign');
  }

  // Offering while the opponent's offer stands accepts it.
  draw(conn, { accept }) {
    const { room, color } = this.seat(conn);
    if (!room.playing) throw new GameError('not_playing');
    if (accept === false) {
      if (room.drawOffer === other(color)) room.drawOffer = null;
    } else if (room.drawOffer === other(color)) {
      return this.finish(room, null, 'agreement');
    } else if (accept !== true) {
      room.drawOffer = color;
    } // accept:true with nothing on the table is a stale click: ignore
    this.broadcast(room);
  }

  rematch(conn) {
    const { room, color } = this.seat(conn);
    if (!room.result || !room.started) throw new GameError('not_playing');
    if (room.rematch === other(color)) {
      const { w, b } = room.players;
      if (!w.conn || !b.conn) throw new GameError('opponent_offline');
      room.players = { w: b, b: w };
      for (const c of ['w', 'b']) {
        this.clearAbsence(room, c);
        const p = room.players[c];
        this.seats.set(p.conn, { room, color: c });
        p.conn.send({ t: 'seat', code: room.code, token: p.token, color: c });
      }
      room.reset();
      this.armFlag(room);
    } else {
      room.rematch = color;
    }
    this.broadcast(room);
  }

  leave(conn) {
    const seat = this.seats.get(conn);
    if (!seat) return;
    const { room, color } = seat;
    this.seats.delete(conn);
    if (!room.started) return this.close(room);
    if (room.playing) this.finish(room, other(color), 'left');
    this.clearAbsence(room, color);
    room.players[color] = null;
    room.rematch = null;
    if (room.players[other(color)]) this.broadcast(room);
    else this.close(room);
  }

  disconnect(conn) {
    const seat = this.seats.get(conn);
    if (!seat) return;
    const { room, color } = seat;
    this.seats.delete(conn);
    room.players[color].conn = null;
    this.startAbsence(room, color);
    this.broadcast(room);
  }

  // ---- internals ----------------------------------------------------------

  checkTc(tc) {
    if (!TIME_CONTROLS.includes(tc)) throw new GameError('bad_request');
  }

  seat(conn) {
    const seat = this.seats.get(conn);
    if (!seat) throw new GameError('expired');
    return seat;
  }

  open(conn, tc, quick) {
    this.checkTc(tc);
    this.leave(conn);
    if (this.rooms.size >= this.maxRooms) throw new GameError('server_full');
    let code;
    do code = Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    while (this.rooms.has(code));
    const room = new Room(code, tc, quick);
    this.rooms.set(code, room);
    return room;
  }

  sit(conn, room, color) {
    const token = randomBytes(16).toString('hex');
    room.players[color] = { conn, token };
    this.seats.set(conn, { room, color });
    conn.send({ t: 'seat', code: room.code, token, color });
  }

  start(conn, room) {
    this.sit(conn, room, room.players.w ? 'b' : 'w');
    room.turnStarted = Date.now();
    this.armFlag(room);
    // The host may be away sharing the invite link; restart their countdown as a forfeit.
    for (const c of ['w', 'b']) if (!room.players[c].conn) this.startAbsence(room, c);
    this.broadcast(room);
  }

  startAbsence(room, color) {
    this.clearAbsence(room, color);
    const playing = room.playing;
    const ms = playing ? this.forfeitMs : this.idleMs;
    if (playing) room.absentUntil[color] = Date.now() + ms;
    room.absence[color] = setTimeout(() => {
      this.clearAbsence(room, color);
      if (room.playing) {
        this.finish(room, other(color), 'abandoned');
        this.startAbsence(room, color);
      } else {
        room.players[color] = null;
        room.rematch = null;
        if (room.players[other(color)]) this.broadcast(room);
        else this.close(room);
      }
    }, ms);
  }

  clearAbsence(room, color) {
    clearTimeout(room.absence[color]);
    room.absence[color] = null;
    room.absentUntil[color] = null;
  }

  armFlag(room) {
    clearTimeout(room.flagTimer);
    if (room.clock && room.playing) {
      room.flagTimer = setTimeout(() => this.flag(room), room.remaining(room.chess.turn()) + 20);
    }
  }

  flag(room) {
    if (!room.playing) return;
    const loser = room.chess.turn();
    if (room.remaining(loser) > 0) return this.armFlag(room);
    // Running out of time against a lone king is a draw.
    const lone = room.chess.board().flat().filter((p) => p && p.color === other(loser)).length === 1;
    this.finish(room, lone ? null : other(loser), 'timeout');
  }

  finish(room, winner, reason) {
    clearTimeout(room.flagTimer);
    if (room.clock) room.clock = { w: room.remaining('w'), b: room.remaining('b') };
    room.result = { winner, reason };
    room.drawOffer = null;
    // A player already offline no longer risks a forfeit; just free the seat eventually.
    for (const c of ['w', 'b']) if (room.absence[c]) this.startAbsence(room, c);
    this.broadcast(room);
  }

  close(room) {
    clearTimeout(room.flagTimer);
    this.clearAbsence(room, 'w');
    this.clearAbsence(room, 'b');
    this.rooms.delete(room.code);
  }

  broadcast(room) {
    const state = room.state();
    for (const c of ['w', 'b']) room.players[c]?.conn?.send(state);
  }
}
