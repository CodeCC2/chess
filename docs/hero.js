// Lobby centrepiece: a famous game replayed on a board in perspective. For chess it is Morphy's
// "Opera Game" (Paris, 1858), for Makruk a game this site's own bot played.
// Starts with flat pieces standing on the board and swaps in the 3D set once it has loaded.
import { pieceSvg } from './pieces.js';
import { newGame, shapeOf } from './variants.js';

const GAMES = {
  chess: ('e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 ' +
  'Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#').split(' '),
  makruk: ('b1d2 g8e7 e3e4 f8f7 f3f4 c8c7 g1f3 a6a5 e1f2 h6h5 f1e2 b8a6 f2e3 a6c5 d3d4 c5d7 d1c2 b6b5 a3a4 a8b8 a4b5 b8b5 ' +
    'c3c4 b5b8 a1a5 b8b4 c1b2 c6c5 d4c5 d6c5 b2c3 b4b8 h1a1 e6e5 a5a6 e7c6 f4e5 d7e5 f3e5 c6e5 d2f3 e8e7 f3e5 f6e5 ' +
    'a1f1 b8b6 a6a5 h5h4 g3g4 b6f6 f1a1 c7d6 g4g5 f6e6 b3b4 c5b4 c3b4 d8c7 c4c5 h8b8 c5d6 e7d6 b4c5 d6d7 a1f1 b8f8 ' +
    'a5a7 e6e7 f1d1 d7e6 a7a6 c7d6 d1d6').split(' '),
};
const STEP_MS = 1500;
const HOLD_STEPS = 4; // pause on the final mate before starting over

export function playHero(scene, load3d) {
  const board = scene.querySelector('.scene-board');
  const place = (el, sq) => {
    el.style.setProperty('--x', 'abcdefgh'.indexOf(sq[0]));
    el.style.setProperty('--y', 8 - sq[1]);
  };
  let at, moves, ply;
  let variant = 'chess';
  let set3d = null;
  const show3d = () => set3d?.sync([...at].map(([sq, el]) => (
    { sq, color: el.dataset.id[0], type: el.dataset.id.slice(1), col: 'abcdefgh'.indexOf(sq[0]), row: 8 - sq[1] })));

  const dress = (el, color, type) => {
    const shape = shapeOf(variant, type);
    el.dataset.id = color + shape;
    el.innerHTML = pieceSvg(color, shape);
  };

  function reset() {
    board.querySelectorAll('.stand').forEach((el) => el.remove());
    at = new Map();
    ply = 0;
    const chess = newGame(variant);
    for (const p of chess.board().flat().filter(Boolean)) {
      const el = document.createElement('div');
      el.className = 'stand';
      dress(el, p.color, p.type);
      place(el, p.square);
      board.append(el);
      at.set(p.square, el);
    }
    for (const m of GAMES[variant]) chess.move(m);
    moves = chess.history({ verbose: true });
  }

  function step() {
    if (ply >= moves.length + HOLD_STEPS) {
      reset();
      return show3d();
    }
    const m = moves[ply++];
    if (!m) return;
    at.get(m.to)?.classList.add('gone');
    const slide = (from, to) => {
      const el = at.get(from);
      at.delete(from);
      at.set(to, el);
      place(el, to);
    };
    slide(m.from, m.to);
    if (m.promotion) dress(at.get(m.to), m.color, m.promotion);
    if (m.san?.startsWith('O-O-O')) slide(`a${m.from[1]}`, `d${m.from[1]}`);
    show3d();
  }

  reset();
  const css = (name) => parseFloat(getComputedStyle(board).getPropertyValue(name));
  load3d().then(async ({ Pieces3D }) => {
    // The player may already be in a game: wait until the lobby is on screen and has a size.
    await new Promise((seen) => {
      const visible = new ResizeObserver(() => {
        if (!board.offsetParent) return;
        visible.disconnect();
        seen();
      });
      visible.observe(board);
    });
    set3d = await Pieces3D.create({
      board, tilt: () => css('--tilt'), turn: () => css('--turn'), distance: () => 1000, rim: 0.42, deep: 0.5, span: [1.75, 1.35], moveMs: 700,
    });
    set3d.dress(variant);
    show3d();
    scene.classList.add('ready3d');
  }).catch(() => {}); // no WebGL: the flat pieces stay
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rest = () => { while (calm && ply < 22) step(); };
  rest();
  if (!calm) setInterval(() => {
    if (!document.hidden && scene.offsetParent) step();
  }, STEP_MS);

  return {
    /** Switch to the other kind of game. */
    show(next) {
      if (next === variant) return;
      variant = next;
      scene.classList.toggle('makruk', variant === 'makruk');
      reset();
      set3d?.dress(variant);
      show3d();
      rest();
    },
  };
}
