import { playHero } from './hero.js';
import { Net } from './net.js';
import { pieceSvg } from './pieces.js';
import { newGame, outcome, shapeOf } from './variants.js';

const $ = (id) => document.getElementById(id);
const other = (c) => (c === 'w' ? 'b' : 'w');
const GAME = { chess: 'หมากรุกสากล', makruk: 'หมากรุกไทย' };
const SIDE = { w: 'ขาว', b: 'ดำ' };
const LEVEL = { easy: 'ง่าย', medium: 'กลาง', hard: 'ยาก', expert: 'ยากมาก' };
const NAMES = {
  chess: { p: 'เบี้ย', n: 'ม้า', b: 'บิชอป', r: 'เรือ', q: 'ควีน', k: 'คิง' },
  makruk: { p: 'เบี้ย', f: 'เบี้ยหงาย', m: 'เม็ด', s: 'โคน', n: 'ม้า', r: 'เรือ', k: 'ขุน' },
};
const FILES = { chess: [...'abcdefgh'], makruk: [...'กขคงจฉชญ'] };
const REASON = {
  checkmate: 'รุกฆาต', stalemate: 'อับ (ไม่มีตาเดิน)', material: 'ตัวหมากไม่พอรุกฆาต', counting: 'นับครบศักดิ์', repetition: 'ตำแหน่งซ้ำ 3 ครั้ง',
  fifty: 'ครบกฎ 50 ตา', agreement: 'ตกลงกัน', resign: 'ยอมแพ้', timeout: 'หมดเวลา', left: 'ออกจากเกม', abandoned: 'ขาดการเชื่อมต่อ',
};
const ERRORS = {
  no_room: 'ไม่พบห้องนี้ ตรวจรหัสอีกครั้ง หรือให้เพื่อนสร้างห้องใหม่',
  room_full: 'ห้องนี้มีผู้เล่นครบแล้ว',
  own_room: 'นี่คือห้องของคุณเอง ส่งรหัสให้เพื่อนเข้ามาได้เลย',
  expired: 'ห้องนี้ปิดไปแล้ว เริ่มเกมใหม่ได้จากหน้าแรก',
  network: 'เชื่อมต่อระบบจับคู่ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่',
  blocked: 'ต่อเข้าเครื่องเพื่อนไม่ได้ ลองสลับ Wi-Fi กับเน็ตมือถือแล้วเข้าใหม่',
  opponent_offline: 'คู่ต่อสู้หลุดการเชื่อมต่อ ยังเริ่มเกมใหม่ไม่ได้',
};

// variant: 'chess' | 'makruk'. mode: 'online' | 'bot' | 'local'. `bottom` is the colour shown at the bottom.
let game = null;
let selected = null;
let drag = null;

// ---------- small helpers ----------

function show(screen) {
  for (const id of ['lobby', 'waiting', 'game']) $(id).hidden = id !== screen;
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 4500);
}

const store = {
  get: (key) => JSON.parse(sessionStorage.getItem(key) ?? 'null'),
  set: (key, value) => sessionStorage.setItem(key, JSON.stringify(value)),
  clear: (key) => sessionStorage.removeItem(key),
};

function askConfirm(text, yes) {
  const dlg = $('confirm');
  dlg.querySelector('p').textContent = text;
  dlg.querySelector('[value=yes]').textContent = yes;
  dlg.returnValue = 'no';
  dlg.showModal();
  return new Promise((done) => dlg.addEventListener('close', () => done(dlg.returnValue === 'yes'), { once: true }));
}
$('confirm').addEventListener('click', (e) => e.target.value && $('confirm').close(e.target.value));

let audio;
function click(capture) {
  try {
    audio ??= new AudioContext();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'triangle';
    osc.frequency.value = capture ? 170 : 260;
    gain.gain.setValueAtTime(0.25, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.09);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.1);
  } catch { /* sound is optional */ }
}

// ---------- game state ----------

// How the game on screen names and draws things.
const nameOf = (type) => NAMES[game.variant][type];
const icon = (color, type) => pieceSvg(color, shapeOf(game.variant, type));
const squareName = (sq) => FILES[game.variant]['abcdefgh'.indexOf(sq[0])] + sq[1];

function canMove() {
  if (!game || game.result) return false;
  if (game.mode === 'local') return true;
  if (game.mode === 'online' && !connected()) return false;
  return game.chess.turn() === game.me;
}

async function tryMove(from, to) {
  const { chess } = game;
  const options = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!options.length) return false;
  let promotion;
  if (options[0].promotion && game.variant === 'chess') {
    const current = game;
    const ply = chess.history().length;
    promotion = await choosePromotion(chess.turn());
    // The game may have ended or changed while the dialog was open.
    if (!promotion || game !== current || game.chess.history().length !== ply || !canMove()) return false;
  }
  game.chess.move({ from, to, promotion });
  if (game.mode === 'online') {
    const now = performance.now();
    if (game.state.clock) game.state.clock[game.me] -= now - game.received; // stop our clock until the server confirms
    game.received = now;
    send({ t: 'move', from, to, promotion });
  } else afterOfflineMove();
  render();
  return true;
}

function choosePromotion(color) {
  const dlg = $('promotion');
  dlg.innerHTML = ['q', 'r', 'b', 'n']
    .map((t) => `<button value="${t}" aria-label="${nameOf(t)}">${icon(color, t)}</button>`).join('');
  dlg.returnValue = '';
  dlg.showModal();
  return new Promise((done) => dlg.addEventListener('close', () => done(dlg.returnValue), { once: true }));
}
$('promotion').addEventListener('click', (e) => {
  const button = e.target.closest('button');
  $('promotion').close(button ? button.value : '');
});

// ---------- bot and two players on one device ----------

let worker;
let request = 0;

function startOffline(mode, { variant = 'chess', level, me = 'w', moves = [] }) {
  const chess = newGame(variant);
  for (const m of moves) chess.move(m);
  game = { mode, variant, level, me, bottom: me, chess, result: null };
  selected = null;
  show('game');
  afterOfflineMove();
  render();
}

function afterOfflineMove() {
  game.result = outcome(game.chess);
  store.set('offline', { mode: game.mode, variant: game.variant, level: game.level, me: game.me, moves: game.chess.history() });
  if (game.mode === 'bot' && !game.result && game.chess.turn() !== game.me) askBot();
}

function askBot() {
  const current = game;
  const started = performance.now();
  think(game.level, (move, id) => {
    // Pause a beat so instant replies are still easy to follow.
    setTimeout(() => {
      if (id !== request || game !== current) return;
      game.chess.move(move);
      afterOfflineMove();
      render();
    }, Math.max(0, 450 - (performance.now() - started)));
  });
}

// Ask the engine about the current position. Raising `request` cancels the answer.
function think(level, answer) {
  worker ??= new Worker(new URL('./bot.js', import.meta.url), { type: 'module' });
  const id = ++request;
  const moves = game.chess.history({ verbose: true }).map((m) => m.from + m.to + (game.variant === 'chess' && m.promotion || ''));
  worker.onmessage = ({ data }) => data.id === request && answer(data.move, id);
  worker.onerror = () => toast('บอทโหลดไม่สำเร็จ ลองรีเฟรชหน้านี้');
  worker.postMessage({ id, variant: game.variant, moves, level });
}

function undo() {
  request++; // drop any answer the bot is still working on
  game.chess.undo();
  if (game.mode === 'bot' && game.chess.turn() !== game.me) game.chess.undo();
  selected = null;
  afterOfflineMove();
  render();
}

// ---------- online ----------

const net = new Net({ receive, dropped: hostLost, changed: render });
const connected = () => net.connected();
const send = (msg) => net.send(msg);
const FORFEIT_MS = 60_000;
let forfeitTimer;

// Leave the online session for good.
function disconnect() {
  net.stop();
  store.clear('seat');
  store.clear('host');
  clearTimeout(forfeitTimer);
}

// Guest only: the host's browser, which runs the game, went silent.
function hostLost() {
  const seat = store.get('seat');
  if (!seat || !game?.state) return null;
  const opponent = other(game.me);
  if (game.result) {
    game.state.online[opponent] = false;
    store.clear('seat');
    return null;
  }
  game.lostAt = performance.now();
  clearTimeout(forfeitTimer);
  forfeitTimer = setTimeout(() => {
    if (!game?.lostAt) return;
    disconnect();
    game.lostAt = null;
    game.state.online[opponent] = false;
    game.result = { winner: game.me, reason: 'abandoned' };
    render();
  }, FORFEIT_MS);
  return seat;
}

// Host only: `snapshot` lets a page reload carry on with the same game.
function receive(msg, snapshot) {
  if (msg.t === 'seat') {
    store.clear('offline');
    store.set('seat', { code: msg.code, token: msg.token, color: msg.color, quick: store.get('quick'), host: snapshot !== undefined });
    if (game?.mode === 'online') game = null; // new colour or new game: rebuild from state
  } else if (msg.t === 'state') {
    if (snapshot) store.set('host', snapshot);
    clearTimeout(forfeitTimer);
    applyState(msg);
  } else if (msg.t === 'replaced') {
    disconnect();
    toLobby();
    toast('เกมนี้ถูกเปิดในแท็บอื่นแล้ว');
  } else if (msg.t === 'error') {
    // Two people reached the same waiting opponent: the slower one keeps searching.
    if (store.get('quick') && !store.get('seat') && ['room_full', 'no_room'].includes(msg.code)) return net.quick(chosen());
    if (ERRORS[msg.code]) toast(ERRORS[msg.code]);
    if (['expired', 'network', 'blocked'].includes(msg.code) || !store.get('seat')) {
      disconnect();
      toLobby();
    }
  }
}

function applyState(state) {
  const seat = store.get('seat');
  if (!seat) return;
  if (!state.started && !state.result) {
    $('wait-title').textContent = seat.quick ? 'กำลังหาคู่เล่น…' : 'รอเพื่อนเข้าห้อง';
    $('invite').hidden = Boolean(seat.quick);
    $('room-code').textContent = state.code;
    $('wait-note').textContent = `${GAME[state.variant ?? 'chess']}${seat.quick ? ' เกมจะเริ่มทันทีที่มีคนเลือกแบบเดียวกัน' : ''}`;
    return show('waiting');
  }
  const fresh = game?.mode !== 'online';
  const { variant = 'chess' } = state; // missing when the host still has an older page open
  const chess = newGame(variant);
  for (const m of state.moves) chess.move(m);
  game = {
    mode: 'online', variant, me: seat.color, bottom: fresh ? seat.color : game.bottom,
    chess, result: state.result, state, received: performance.now(),
  };
  if (fresh || chess.turn() !== game.me) selected = null;
  show('game');
  render();
}

function playOnline(start, quick = false) {
  disconnect();
  store.set('quick', quick);
  $('wait-title').textContent = quick ? 'กำลังหาคู่เล่น…' : 'กำลังเชื่อมต่อ…';
  $('invite').hidden = true;
  $('wait-note').textContent = '';
  show('waiting');
  start();
}

// ---------- move helper: only for the player who opened the room ----------

let hint = null; // { fen, move }, move is null while the engine is thinking

// Quick matches have no room owner, so neither side gets the helper there.
function ownsRoom() {
  const seat = store.get('seat');
  return game.mode === 'online' && Boolean(seat?.host && !seat.quick);
}

function updateHint() {
  const enabled = ownsRoom() && game.state.assist === game.me;
  const active = enabled && canMove();
  const fen = game.chess.fen();
  if (!active) {
    if (hint) request++;
    hint = null;
  } else if (hint?.fen !== fen) {
    hint = { fen, move: null };
    think('hard', (move) => {
      hint = { fen, move };
      render();
    });
  }
  // The owner's line always takes up space, so the buttons below never move under the pointer.
  $('hint').hidden = !ownsRoom() || Boolean(game.result);
  const arrow = hint?.move ? arrowOutline(hint.move.from, hint.move.to) : null;
  $('arrow').toggleAttribute('hidden', !arrow);
  if (arrow) $('arrow').firstElementChild.setAttribute('d', `M${arrow.map((p) => p.map((v) => v.toFixed(3)).join(' ')).join('L')}z`);
  set3d?.point(arrow);
  if (!hint) {
    $('hint').textContent = enabled ? 'ตัวช่วยจะบอกเมื่อถึงตาคุณ' : 'ตัวช่วยเดินปิดอยู่';
    return;
  }
  if (!hint.move) {
    $('hint').textContent = 'ตัวช่วยกำลังคิด…';
    return;
  }
  const { from, to, promotion } = hint.move;
  $('hint').textContent = `ตัวช่วยแนะนำ: ${nameOf(game.chess.get(from).type)} ${squareName(from)} ไป ${squareName(to)}` +
    (promotion ? ` เลื่อนเป็น${nameOf(promotion)}` : '');
}

// Column and row of a square as the viewer sees it, and back.
const flip = (i) => (game.bottom === 'w' ? i : 7 - i);
const spotOf = (sq) => [flip('abcdefgh'.indexOf(sq[0])), flip(8 - sq[1])];
const squareOf = ([col, row]) => 'abcdefgh'[flip(col)] + (8 - flip(row));

// Corners of an arrow between the middles of two squares, in a board of 8 x 8.
function arrowOutline(from, to) {
  const [[x1, y1], [x2, y2]] = [from, to].map((sq) => spotOf(sq).map((i) => i + 0.5));
  const length = Math.hypot(x2 - x1, y2 - y1);
  const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length];
  const at = (along, side) => [x1 + ux * along - uy * side, y1 + uy * along + ux * side];
  const neck = length - 0.42;
  return [at(0.3, 0.07), at(neck, 0.07), at(neck, 0.23), at(length, 0), at(neck, -0.23), at(neck, -0.07), at(0.3, -0.07)];
}

// ---------- rendering ----------

function render() {
  if (!game || $('game').hidden) return;
  renderBoard();
  renderPlayers();
  renderPanel();
  updateHint();
}

function kingSquare(chess) {
  return chess.isCheck() ? chess.findPiece({ type: 'k', color: chess.turn() })[0] : null;
}

function buildBoard() {
  const files = [...'abcdefgh'];
  const ranks = [8, 7, 6, 5, 4, 3, 2, 1];
  if (game.bottom === 'b') { files.reverse(); ranks.reverse(); }
  $('board').innerHTML = ranks.flatMap((r, y) => files.map((f, x) => {
    const col = 'abcdefgh'.indexOf(f);
    const dark = game.variant === 'chess' && (col + r) % 2 === 1; // Makruk boards are plain
    const sheen = (col * 83 + r * 137) % 360; // direction the shell catches the light
    return `<button class="sq${dark ? ' dark' : ''}" data-sq="${f}${r}" style="--a:${sheen}">` +
      `<span class="slot"></span>${x === 0 ? `<small class="rank">${r}</small>` : ''}${y === 7 ? `<small class="file">${FILES[game.variant][col]}</small>` : ''}</button>`;
  })).join('');
}

let shown = { ply: 0, bottom: null, variant: null };
function renderBoard() {
  endDrag();
  const { chess, bottom, variant } = game;
  const rebuilt = shown.bottom !== bottom || shown.variant !== variant;
  if (rebuilt) buildBoard();
  $('game').classList.toggle('makruk', variant === 'makruk');
  const history = chess.history({ verbose: true });
  const last = history.at(-1);
  const targets = selected ? chess.moves({ square: selected, verbose: true }).map((m) => m.to) : [];
  const check = kingSquare(chess);
  const movable = canMove();
  for (const el of $('board').children) {
    const sq = el.dataset.sq;
    const p = chess.get(sq);
    const slot = el.querySelector('.slot');
    const id = p ? p.color + p.type : '';
    if (slot.dataset.piece !== id) {
      slot.dataset.piece = id;
      slot.innerHTML = p ? icon(p.color, p.type) : '';
    }
    el.classList.toggle('last', sq === last?.from || sq === last?.to);
    el.classList.toggle('check', sq === check);
    el.classList.toggle('selected', sq === selected);
    el.classList.toggle('target', targets.includes(sq));
    el.classList.toggle('occupied', Boolean(p));
    el.classList.toggle('mine', movable && p?.color === chess.turn());
    el.setAttribute('aria-label', p ? `${squareName(sq)} ${nameOf(p.type)}${SIDE[p.color]}` : squareName(sq));
  }
  setUp3d();
  if (set3d) {
    const placed = (sq, more) => { const [col, row] = spotOf(sq); return { ...more, col, row }; };
    if (rebuilt || !set3d.variant) {
      const order = [0, 1, 2, 3, 4, 5, 6, 7].map(flip);
      set3d.dress(variant, { files: order.map((i) => FILES[variant][i]), ranks: order.map((i) => String(8 - i)) });
    }
    set3d.sync(chess.board().flat().filter(Boolean).map(({ square: sq, color, type }) => placed(sq, { sq, color, type: shapeOf(variant, type) })),
      { instant: rebuilt, raised: selected });
    const squares = last ? [last.from, last.to].filter((sq) => sq !== selected && sq !== check).map((sq) => placed(sq, { kind: 'last' })) : [];
    if (check && check !== selected) squares.push(placed(check, { kind: 'check' }));
    if (selected) squares.push(placed(selected, { kind: 'selected' }));
    set3d.mark([...squares, ...targets.map((sq) => placed(sq, { kind: chess.get(sq) ? 'capture' : 'target' }))]);
  }
  if (last && shown.ply === history.length - 1) {
    if (!set3d && dropped !== last.to) slide(last.from, last.to);
    click(last.captured);
  }
  dropped = null;
  shown = { ply: history.length, bottom, variant };
}

// The 3D set needs WebGL and CSS trigonometry; without them the flat board is used.
let view = localStorage.getItem('view') ?? '3d';
let can3d = CSS.supports('width', 'calc(1px * sin(30deg))');
let set3d = null;
let loading3d = false;

function setUp3d() {
  const wanted = view === '3d' && can3d;
  $('game').classList.toggle('three', wanted);
  if (!wanted) {
    set3d?.dispose();
    set3d = null;
    $('game').classList.remove('ready3d');
  } else if (!set3d && !loading3d) {
    loading3d = true;
    const frame = $('frame');
    const css = (name) => parseFloat(getComputedStyle(frame).getPropertyValue(name));
    load3d().then(({ Pieces3D }) => Pieces3D.create({
      board: frame, tilt: () => css('--tilt'), distance: () => css('--away') * frame.offsetWidth, span: [1.24, 1.08],
      // Sized and placed so that a whole piece, head included, is in the middle of its own square.
      scale: [1, 0.79], nudge: 0.06,
    })).then((made) => {
      if (view !== '3d' || $('game').hidden) return made.dispose();
      set3d = made;
      $('game').classList.add('ready3d');
    }).catch(() => {
      can3d = false;
    }).finally(() => {
      loading3d = false;
      render();
    });
  }
}

let dropped = null; // square a piece was dropped on by hand: no slide animation needed
const squareEl = (sq) => $('board').querySelector(`[data-sq=${sq}]`);
function slide(from, to) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const a = squareEl(from).getBoundingClientRect();
  const b = squareEl(to).getBoundingClientRect();
  const el = squareEl(to);
  el.style.zIndex = 2;
  const anim = el.querySelector('.piece').animate(
    [{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)` }, { transform: 'none' }],
    { duration: 160, easing: 'ease-out' },
  );
  anim.onfinish = anim.oncancel = () => (el.style.zIndex = '');
}

function playerName(color) {
  if (game.mode === 'local') return `ฝ่าย${SIDE[color]}`;
  if (color === game.me) return `คุณ (${SIDE[color]})`;
  if (game.mode === 'bot') return `บอทระดับ${LEVEL[game.level]} (${SIDE[color]})`;
  return `คู่ต่อสู้ (${SIDE[color]})`;
}

const VALUES = {
  chess: { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 },
  makruk: { p: 1, f: 2, m: 2, s: 3, n: 3, r: 5, k: 0 },
};
function renderPlayers() {
  const history = game.chess.history({ verbose: true });
  const values = VALUES[game.variant];
  const material = { w: 0, b: 0 };
  for (const p of game.chess.board().flat()) if (p) material[p.color] += values[p.type];
  for (const [id, color] of [['top', other(game.bottom)], ['bottom', game.bottom]]) {
    const el = $(id);
    el.querySelector('.avatar').innerHTML = icon(color, 'k');
    el.querySelector('b').textContent = playerName(color);
    el.querySelector('.tag').hidden = game.state?.assist !== color;
    const taken = history.filter((m) => m.color === color && m.captured).map((m) => m.captured);
    taken.sort((a, b) => values[a] - values[b]);
    const lead = material[color] - material[other(color)];
    el.querySelector('.taken').innerHTML =
      taken.map((t) => icon(other(color), t)).join('') + (lead > 0 ? `<i>+${lead}</i>` : '');
    el.classList.toggle('active', !game.result && game.chess.turn() === color);
    el.classList.toggle('away', game.mode === 'online' && !game.result && !game.state.online[color]);
  }
  renderClocks();
}

function renderClocks() {
  if (!game || $('game').hidden) return;
  const elapsed = performance.now() - (game.received ?? 0);
  for (const [id, color] of [['top', other(game.bottom)], ['bottom', game.bottom]]) {
    const clock = game.state?.clock;
    const el = $(id);
    if (!clock) { el.querySelector('time').textContent = ''; continue; }
    const running = !game.result && game.chess.turn() === color;
    const ms = Math.max(0, clock[color] - (running ? elapsed : 0));
    const s = Math.ceil(ms / 1000);
    el.querySelector('time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    el.classList.toggle('low', ms < 20_000);
  }
  if (game.mode === 'online') $('status').textContent = statusText();
}
setInterval(renderClocks, 250);

function statusText() {
  const { chess, result, mode, me, state } = game;
  if (result) {
    const why = REASON[result.reason];
    if (!result.winner) return `เสมอ: ${why}`;
    if (mode === 'local') return `ฝ่าย${SIDE[result.winner]}ชนะ: ${why}`;
    const byLoser = ['resign', 'timeout', 'left', 'abandoned'].includes(result.reason);
    if (result.winner === me) return `คุณชนะ: ${byLoser ? 'คู่ต่อสู้' : ''}${why}`;
    return `คุณแพ้: ${why}`;
  }
  if (mode === 'online' && !connected()) {
    if (!game.lostAt) return 'การเชื่อมต่อหลุด กำลังต่อใหม่…';
    const s = Math.max(0, Math.ceil((FORFEIT_MS - (performance.now() - game.lostAt)) / 1000));
    return `คู่ต่อสู้หลุด ถ้าไม่กลับมาใน ${s} วินาที คุณชนะ`;
  }
  const forfeit = state?.forfeitIn[other(me)];
  if (forfeit != null) {
    const s = Math.max(0, Math.ceil((forfeit - (performance.now() - game.received)) / 1000));
    return `คู่ต่อสู้หลุด ถ้าไม่กลับมาใน ${s} วินาที คุณชนะ`;
  }
  const check = chess.isCheck() ? ' (ถูกรุก)' : '';
  if (mode === 'local') return `ตาของฝ่าย${SIDE[chess.turn()]}${check}`;
  if (chess.turn() === me) return `ตาของคุณ${check}`;
  return mode === 'bot' ? 'บอทกำลังคิด…' : 'รอคู่ต่อสู้เดิน';
}

// "ม้า ข1-ง2": Thai files, with x for a capture and the check mark at the end.
const thaiMove = (m) => `${nameOf(m.piece)} ${squareName(m.from)}${m.captured ? 'x' : '-'}${squareName(m.to)}${m.check}`;

// Makruk only: how far the count towards a draw has got. The line is always there, so that
// the buttons below stay put when counting starts.
function renderCount() {
  const makruk = game.variant === 'makruk' && !game.result;
  $('count').hidden = !makruk;
  if (!makruk) return;
  const now = game.chess.counting();
  $('count').textContent = !now ? 'เริ่มนับศักดิ์เมื่อเบี้ยหมดกระดาน'
    : now.honour === 'board' ? `ศักดิ์กระดาน: นับ ${now.count} จาก ${now.limit}`
      : `ศักดิ์หมาก: ขุน${SIDE[now.by]}นับ ${now.count} จาก ${now.limit}`;
}

function renderPanel() {
  const { mode, result, state, me, chess } = game;
  const online = mode === 'online';
  const moves = game.variant === 'makruk' ? chess.history({ verbose: true }).map(thaiMove) : chess.history();
  $('status').textContent = statusText();
  renderCount();
  if (!result) delete $('game').dataset.outcome;
  else $('game').dataset.outcome = !result.winner ? 'draw' : mode === 'local' || result.winner === me ? 'win' : 'loss';
  $('moves').innerHTML = moves.reduce((rows, m, i) => {
    const cell = `<span${i === moves.length - 1 ? ' class="now"' : ''}>${m}</span>`;
    return rows + (i % 2 ? cell : `${i ? '</li>' : ''}<li><span>${i / 2 + 1}.</span>${cell}`);
  }, '');
  $('moves').scrollTop = $('moves').scrollHeight;

  $('offer').hidden = !(online && !result && state.drawOffer === other(me));
  $('draw').hidden = $('resign').hidden = !online || Boolean(result);
  $('draw').disabled = online && state.drawOffer !== null;
  $('draw').textContent = online && state.drawOffer === me ? 'ขอเสมอแล้ว' : 'ขอเสมอ';
  $('assist').hidden = !ownsRoom() || Boolean(result);
  $('assist').textContent = online && state.assist === me ? 'ปิดตัวช่วยเดิน' : 'เปิดตัวช่วยเดิน';
  $('undo').hidden = online;
  $('view').hidden = !can3d;
  $('view').textContent = view === '3d' ? 'มุมมอง 2D' : 'มุมมอง 3D';
  // The bot opens when you are black, so its first move alone cannot be taken back.
  $('undo').disabled = moves.length < (mode === 'bot' && me === 'b' ? 2 : 1);

  const again = $('rematch');
  again.hidden = !result;
  again.disabled = false;
  again.textContent = 'เล่นอีกครั้ง';
  if (online && result) {
    const here = state.present[other(me)] && state.online[other(me)];
    again.disabled = !here || state.rematch === me;
    if (!here) again.textContent = 'คู่ต่อสู้ออกไปแล้ว';
    else if (state.rematch === me) again.textContent = 'รอคู่ต่อสู้ตอบรับ';
    else if (state.rematch) again.textContent = 'คู่ต่อสู้ชวนเล่นอีก: ตกลง';
  }
}

// ---------- board input: click, drag or keyboard ----------

function endDrag() {
  if (!drag) return;
  set3d?.release();
  drag.piece.classList.remove('dragging');
  drag.piece.removeAttribute('style');
  drag = null;
}

const isOwn = (sq) => game.chess.get(sq)?.color === game.chess.turn();

function choose(sq) {
  if (!canMove()) return;
  if (selected && selected !== sq) {
    const from = selected;
    if (canReach(from, sq)) {
      selected = null;
      tryMove(from, sq);
      return render();
    }
  }
  selected = isOwn(sq) && selected !== sq ? sq : null;
  render();
}

const canReach = (from, to) => game.chess.moves({ square: from, verbose: true }).some((m) => m.to === to);

// In 3D a piece can stand in front of another square: what is seen under the pointer wins.
function squareAt(e) {
  const seen = set3d?.pick(e.clientX, e.clientY);
  if (seen && (isOwn(seen) || (selected && canReach(selected, seen)))) return seen;
  return groundAt(e);
}

// Square of the board under the pointer, whatever stands on it.
function groundAt(e) {
  if (!set3d) return document.elementFromPoint(e.clientX, e.clientY)?.closest('.sq')?.dataset.sq;
  const spot = set3d.ground(e.clientX, e.clientY);
  return spot && squareOf(spot);
}

$('stage').addEventListener('pointerdown', (e) => {
  if (e.button || !canMove()) return;
  const sq = squareAt(e);
  if (!sq || !isOwn(sq)) return; // destinations are handled on click
  const wasSelected = selected === sq;
  selected = sq;
  render();
  const el = squareEl(sq);
  drag = { from: sq, piece: el.querySelector('.piece'), x: e.clientX, y: e.clientY, size: el.offsetWidth, moved: false, wasSelected };
});

addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
  drag.moved = true;
  if (set3d) return set3d.hold(drag.from, e.clientX, e.clientY);
  drag.piece.classList.add('dragging');
  const { size } = drag;
  Object.assign(drag.piece.style, {
    width: `${size}px`, height: `${size}px`, left: `${e.clientX - size / 2}px`, top: `${e.clientY - size / 2}px`,
  });
});

addEventListener('pointerup', (e) => {
  if (!drag) return;
  const { from, moved, wasSelected } = drag;
  endDrag();
  if (!moved) {
    if (wasSelected) { selected = null; render(); }
    return;
  }
  const to = [groundAt(e), set3d?.pick(e.clientX, e.clientY)].find((sq) => sq && sq !== from && canReach(from, sq));
  if (!to) return;
  selected = null;
  dropped = to;
  tryMove(from, to).then((ok) => { if (!ok) { dropped = null; render(); } });
});
addEventListener('pointercancel', endDrag);

// Destinations wait for the full click: opening the promotion dialog on pointerdown would let
// the same tap land on the dialog. Keyboard activation is a click with detail 0.
$('stage').addEventListener('click', (e) => {
  if (!canMove()) return;
  const keyboard = e.detail === 0;
  const sq = keyboard ? e.target.closest('.sq')?.dataset.sq : squareAt(e);
  if (sq && (keyboard || !isOwn(sq))) choose(sq);
});

// ---------- decoration ----------

for (const el of document.querySelectorAll('[data-pieces]')) {
  el.innerHTML = el.dataset.pieces.split(' ').map((id) => pieceSvg(id[0], id.slice(1))).join('');
}
const load3d = () => import('./pieces3d.js');
const hero = playHero(document.querySelector('.scene'), load3d);

function dressLobby(variant) {
  hero.show(variant);
  document.querySelector('#local-panel .emblem').innerHTML = ['w', 'b'].map((c) => pieceSvg(c, shapeOf(variant, 'k'))).join('');
}

// The kind of game picked last time is still picked on the next visit.
for (const input of document.querySelectorAll('input[name=variant]')) {
  input.checked = input.value === (localStorage.getItem('variant') ?? 'chess');
  input.onchange = () => {
    localStorage.setItem('variant', input.value);
    dressLobby(input.value);
  };
  if (input.checked) dressLobby(input.value);
}

// ---------- buttons ----------

const picked = (name) => document.querySelector(`input[name=${name}]:checked`).value;
const chosen = () => ({ tc: picked('tc'), variant: picked('variant') });

function toLobby() {
  request++;
  game = null;
  selected = null;
  store.clear('offline');
  for (const id of ['promotion', 'confirm']) $(id).close('');
  show('lobby');
}

$('quick').onclick = () => playOnline(() => net.quick(chosen()), true);
$('create').onclick = () => playOnline(() => net.host(chosen()));
$('join').onsubmit = (e) => {
  e.preventDefault();
  joinRoom($('code').value);
};
const joinRoom = (code) => playOnline(() => net.join(code.trim().toUpperCase()));
$('bot').onclick = () => {
  const side = picked('side');
  startOffline('bot', { variant: picked('variant'), level: picked('level'), me: side === 'random' ? 'wb'[Math.floor(Math.random() * 2)] : side });
};
$('local').onclick = () => startOffline('local', { variant: picked('variant') });
$('cancel').onclick = () => { disconnect(); toLobby(); };
$('copy').onclick = async () => {
  const link = `${location.origin}${location.pathname}#${$('room-code').textContent}`;
  try {
    await navigator.clipboard.writeText(link);
    toast('คัดลอกลิงก์แล้ว ส่งให้เพื่อนได้เลย');
  } catch {
    prompt('คัดลอกลิงก์นี้ส่งให้เพื่อน', link); // clipboard may be blocked
  }
};
$('accept').onclick = () => send({ t: 'draw', accept: true });
$('decline').onclick = () => send({ t: 'draw', accept: false });
$('draw').onclick = () => send({ t: 'draw' });
$('resign').onclick = async () => {
  if (await askConfirm('ยอมแพ้เกมนี้ใช่ไหม?', 'ยอมแพ้')) send({ t: 'resign' });
};
$('assist').onclick = () => send({ t: 'assist', on: game.state.assist !== game.me });
$('undo').onclick = undo;
$('view').onclick = () => {
  view = view === '3d' ? '2d' : '3d';
  localStorage.setItem('view', view);
  render();
};
$('flip').onclick = () => { game.bottom = other(game.bottom); render(); };
$('rematch').onclick = () => {
  if (game.mode === 'online') return send({ t: 'rematch' });
  startOffline(game.mode, { variant: game.variant, level: game.level, me: game.mode === 'bot' ? other(game.me) : 'w' });
};
$('exit').onclick = async () => {
  if (game.mode === 'online') {
    if (!game.result && !(await askConfirm('ออกตอนนี้จะนับว่าแพ้ ต้องการออกใช่ไหม?', 'ออกจากเกม'))) return;
    disconnect();
  }
  toLobby();
};

// ---------- start-up: resume, or follow an invite link ----------

function openInvite() {
  const code = location.hash.slice(1).toUpperCase();
  if (!code) return false;
  history.replaceState(null, '', location.pathname);
  if (store.get('seat')?.code === code) return false;
  if (game && !game.result) {
    toast('จบเกมนี้ก่อน แล้วเปิดลิงก์ชวนอีกครั้ง');
    return true;
  }
  joinRoom(code);
  return true;
}
addEventListener('hashchange', openInvite);
addEventListener('pagehide', () => net.shutdown());
addEventListener('pageshow', (e) => e.persisted && location.reload());

const offline = store.get('offline');
if (!openInvite()) {
  const seat = store.get('seat');
  if (seat) {
    show('waiting');
    $('wait-title').textContent = 'กำลังกลับเข้าเกม…';
    $('invite').hidden = true;
    const snapshot = store.get('host');
    if (seat.host && snapshot) net.resumeHost({ seat, snapshot });
    else net.resumeGuest(seat);
  } else if (offline) startOffline(offline.mode, offline);
}
