// Lobby centrepiece: Morphy's "Opera Game" (Paris, 1858) replayed on a board in perspective.
// Starts with flat pieces standing on the board and swaps in the 3D set once it has loaded.
import { Chess } from './vendor/chess.js';
import { pieceSvg } from './pieces.js';

const OPERA = ('e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 ' +
  'Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#').split(' ');
const STEP_MS = 1500;
const HOLD_STEPS = 4; // pause on the final mate before starting over

export function playHero(scene, load3d) {
  const board = scene.querySelector('.scene-board');
  const place = (el, sq) => {
    el.style.setProperty('--x', 'abcdefgh'.indexOf(sq[0]));
    el.style.setProperty('--y', 8 - sq[1]);
  };
  let at, moves, ply;
  let set3d = null;
  const show3d = () => set3d?.sync([...at].map(([sq, el]) => (
    { sq, color: el.dataset.id[0], type: el.dataset.id[1], col: 'abcdefgh'.indexOf(sq[0]), row: 8 - sq[1] })));

  function reset() {
    board.querySelectorAll('.stand').forEach((el) => el.remove());
    at = new Map();
    ply = 0;
    const chess = new Chess();
    for (const p of chess.board().flat().filter(Boolean)) {
      const el = document.createElement('div');
      el.className = 'stand';
      el.dataset.id = p.color + p.type;
      el.innerHTML = pieceSvg(p.color, p.type);
      place(el, p.square);
      board.append(el);
      at.set(p.square, el);
    }
    for (const san of OPERA) chess.move(san);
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
    if (m.san.startsWith('O-O-O')) slide(`a${m.from[1]}`, `d${m.from[1]}`);
    show3d();
  }

  reset();
  const css = (name) => parseFloat(getComputedStyle(board).getPropertyValue(name));
  load3d().then(({ Pieces3D }) => {
    // The player may already be in a game: wait until the lobby is on screen and has a size.
    const visible = new ResizeObserver(() => {
      if (!board.offsetParent) return;
      visible.disconnect();
      try {
        set3d = new Pieces3D({
          board, tilt: () => css('--tilt'), turn: () => css('--turn'), distance: () => 1000, span: [1.75, 1.35], moveMs: 700,
        });
      } catch {
        return; // no WebGL: the flat pieces stay
      }
      show3d();
      scene.classList.add('ready3d');
    });
    visible.observe(board);
  }).catch(() => {});
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    while (ply < 22) step();
    return;
  }
  setInterval(() => {
    if (!document.hidden && scene.offsetParent) step();
  }, STEP_MS);
}
