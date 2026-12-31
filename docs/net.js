// Online play without a game server. The player who opens a room runs the referee
// (rooms.js) in their own browser; the guest talks to it over WebRTC. The PeerJS
// broker is only used to introduce the two browsers to each other.
import { Lobby, newCode } from './rooms.js';

const PREFIX = 'codecc2-chess-';
const GUEST_MESSAGES = ['join', 'resume', 'move', 'resign', 'draw', 'rematch', 'leave'];
const PING_MS = 4000;
const SILENCE_MS = 15_000; // no traffic for this long means the connection is dead
const CONNECT_MS = 12_000;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

let library;
function loadPeer() {
  library ??= new Promise((done, fail) => {
    const script = document.createElement('script');
    script.src = new URL('./vendor/peerjs.min.js', import.meta.url);
    script.onload = () => done(globalThis.Peer);
    script.onerror = () => { library = null; fail(new Error('network')); };
    document.head.append(script);
  });
  return library;
}

// Resolves once the broker has registered us. Rejects with the PeerJS error type.
async function openPeer(id) {
  const Peer = await loadPeer();
  const options = globalThis.PEER_OPTIONS ?? {}; // overridden by the browser tests
  const peer = id ? new Peer(id, options) : new Peer(options);
  return new Promise((done, fail) => {
    const stop = (type) => { clearTimeout(timer); peer.destroy(); fail(new Error(type)); };
    const timer = setTimeout(stop, CONNECT_MS, 'network');
    const onError = (err) => stop(err.type);
    peer.on('error', onError);
    peer.on('open', () => {
      clearTimeout(timer);
      peer.off('error', onError);
      peer.on('error', () => {}); // later problems show up as closed connections
      done(peer);
    });
  });
}

function dial(peer, id) {
  return new Promise((done, fail) => {
    const conn = peer.connect(PREFIX + id, { reliable: true, serialization: 'json' });
    const finish = (settle, value) => {
      clearTimeout(timer);
      peer.off('error', onError);
      settle(value);
    };
    const onError = (err) => finish(fail, new Error(err.type));
    const timer = setTimeout(() => { conn.close(); finish(fail, new Error('timeout')); }, CONNECT_MS);
    peer.on('error', onError);
    conn.on('open', () => finish(done, conn));
  });
}

// Keep-alive in both directions; calls onDead exactly once.
function watch(conn, onMessage, onDead) {
  let last = Date.now();
  let dead = false;
  const end = () => {
    if (dead) return;
    dead = true;
    clearInterval(timer);
    conn.close();
    onDead();
  };
  const timer = setInterval(() => {
    if (Date.now() - last > SILENCE_MS) end();
    else if (conn.open) conn.send({ t: 'ping' });
  }, PING_MS);
  conn.on('data', (msg) => {
    last = Date.now();
    if (msg?.t !== 'ping' && !dead) onMessage(msg);
  });
  conn.on('close', end);
  conn.on('error', end);
}

/**
 * One online session at a time.
 *   receive(msg)  message from the referee, same shape for host and guest
 *   dropped()     the guest lost the host; return true to keep trying to reconnect
 *   changed()     connected() may have changed
 */
export class Net {
  constructor({ receive, dropped, changed }) {
    Object.assign(this, { receive, dropped, changed, session: null });
  }

  connected() {
    return Boolean(this.session?.send);
  }

  send(msg) {
    this.session?.send?.(msg);
  }

  // Everything asynchronous checks that its session is still the current one.
  begin() {
    this.stop();
    const session = { peers: [], send: null };
    this.session = session;
    return session;
  }

  stop() {
    const { session } = this;
    if (!session) return;
    this.session = null;
    session.send?.({ t: 'leave' });
    session.send = null;
    // Give the goodbye time to reach the other side.
    setTimeout(() => session.peers.forEach((p) => p.destroy()), 500);
  }

  // Page is going away: free our broker id at once so a reload can claim it again.
  shutdown() {
    const { session } = this;
    this.session = null;
    session?.peers.forEach((p) => p.destroy());
  }

  async peer(session, id) {
    const peer = await openPeer(id && PREFIX + id);
    if (this.session !== session) {
      peer.destroy();
      throw new Error('cancelled');
    }
    session.peers.push(peer);
    return peer;
  }

  fail(session, code) {
    if (this.session !== session) return;
    session.send = null;
    this.stop();
    this.receive({ t: 'error', code });
  }

  // ---- host ----

  async host({ tc, variant, quick = false }) {
    const session = this.begin();
    try {
      await this.referee(session, newCode(), quick, (lobby, local, code) => lobby.handle(local, { t: 'create', tc, variant, code }));
    } catch {
      this.fail(session, 'network');
    }
  }

  // The host reloaded the page: rebuild the referee from its last snapshot.
  async resumeHost({ seat, snapshot }) {
    const session = this.begin();
    for (let attempt = 0; this.session === session; attempt++) {
      try {
        await this.referee(session, seat.code, seat.quick, (lobby, local) => {
          lobby.restore(snapshot, seat.color);
          lobby.handle(local, { t: 'resume', code: seat.code, token: seat.token });
        });
        return;
      } catch {
        // The broker can hold on to the old id for a while after an unclean exit.
        if (attempt >= 20) return this.fail(session, 'network');
        await sleep(3000);
      }
    }
  }

  async referee(session, code, quick, start) {
    const peer = await this.peer(session, code);
    const lobby = new Lobby();
    const local = {
      send: (msg) => queueMicrotask(() => {
        if (this.session !== session) return;
        if (msg.t === 'state' && msg.started) session.closeSlot?.();
        this.receive(msg, lobby.snapshot());
      }),
    };
    session.send = (msg) => lobby.handle(local, msg);
    peer.on('connection', (conn) => {
      const guest = { send: (msg) => conn.open && conn.send(msg) };
      watch(conn, (msg) => {
        if (!GUEST_MESSAGES.includes(msg?.t)) return;
        lobby.handle(guest, 'code' in msg ? { ...msg, code } : msg);
      }, () => lobby.disconnect(guest));
    });
    // Running games survive without the broker, but reconnecting guests need it.
    peer.on('disconnected', () => setTimeout(() => {
      if (this.session === session && !peer.destroyed && peer.disconnected) peer.reconnect();
    }, 3000));
    start(lobby, local, code);
    if (quick) this.openSlot(session, code, lobby);
    this.changed();
  }

  // ---- quick match: a well-known id per game and time control that hands out a room code ----

  async openSlot(session, code, lobby) {
    const { tc, variant } = lobby.rooms.get(code);
    if (lobby.rooms.get(code).started) return;
    try {
      const slot = await this.peer(session, slotId(tc, variant));
      session.closeSlot = () => slot.destroy();
      if (lobby.rooms.get(code)?.started) return slot.destroy();
      slot.on('connection', (conn) => conn.on('open', () => conn.send({ code })));
      slot.on('disconnected', () => setTimeout(() => {
        if (this.session === session && !slot.destroyed) slot.reconnect();
      }, 3000));
    } catch {
      // Someone else took the slot first: go and play them instead.
      if (this.session === session && !lobby.rooms.get(code)?.started) this.quick({ tc, variant });
    }
  }

  async quick({ tc, variant }) {
    const session = this.begin();
    try {
      const peer = await this.peer(session);
      for (let attempt = 0; attempt < 3; attempt++) {
        let code;
        try {
          const conn = await dial(peer, slotId(tc, variant));
          code = await new Promise((done, fail) => {
            conn.on('data', (msg) => done(String(msg?.code)));
            setTimeout(fail, 5000, new Error('timeout'));
          });
          conn.close();
          if (this.session !== session) return;
          return await this.dialRoom(session, peer, code, { t: 'join', code });
        } catch (err) {
          if (this.session !== session) return;
          if (!code && err.message === 'peer-unavailable') break; // nobody is waiting
        }
        await sleep(300 + Math.random() * 700);
        if (this.session !== session) return;
      }
      await this.host({ tc, variant, quick: true });
    } catch {
      this.fail(session, 'network');
    }
  }

  // ---- guest ----

  async join(code) {
    const session = this.begin();
    if (!/^[A-Z2-9]{6}$/.test(code)) return this.fail(session, 'no_room');
    try {
      await this.dialRoom(session, await this.peer(session), code, { t: 'join', code });
    } catch (err) {
      this.fail(session, { 'peer-unavailable': 'no_room', timeout: 'blocked' }[err.message] ?? 'network');
    }
  }

  async resumeGuest({ code, token }) {
    const session = this.begin();
    while (this.session === session) {
      try {
        const peer = await this.peer(session);
        return await this.dialRoom(session, peer, code, { t: 'resume', code, token });
      } catch {
        session.peers.splice(0).forEach((p) => p.destroy());
        await sleep(2000);
      }
    }
  }

  async dialRoom(session, peer, code, hello) {
    const conn = await dial(peer, code);
    if (this.session !== session) return conn.close();
    session.send = (msg) => conn.open && conn.send(msg);
    watch(conn, (msg) => this.session === session && this.receive(msg), () => {
      if (this.session !== session) return;
      session.send = null;
      const seat = this.dropped();
      if (seat) this.resumeGuest(seat);
      this.changed();
    });
    session.send(hello);
    this.changed();
  }
}

const slotId = (tc, variant) => `quick-${variant === 'chess' ? '' : `${variant}-`}${tc.replace('+', '-')}`;
