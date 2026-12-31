// Real 3D pieces drawn with WebGL on a transparent canvas above an ordinary HTML board.
// The board element is tilted with CSS `perspective(d) rotateX(tilt) rotateZ(turn)`, and the
// camera here reproduces exactly that projection, so squares, highlights, focus and hit
// testing all stay plain HTML while the pieces stand on top of them.
//
// Units: 1 = one square. x runs along the columns, z along the rows (towards the viewer), y is up.
import * as T from './vendor/three.js';

const RAD = Math.PI / 180;
const GROUND = new T.Plane(new T.Vector3(0, 1, 0), 0);

// ---------- shapes ----------

const at = ([x, y]) => new T.Vector2(x, y);

// Outline of a turned piece, bottom to top. A segment is a line [x,y], a quadratic
// [cx,cy, x,y], a cubic [cx,cy, dx,dy, x,y] or a ball { ball: [centreY, radius] } closing the top.
// Points repeat where segments meet, which makes LatheGeometry keep a crisp edge there.
function turned(...segments) {
  const points = [new T.Vector2(0, 0)];
  let from = points[0];
  for (const s of segments) {
    let part;
    if (s.ball) {
      const [cy, r] = s.ball;
      const start = Math.atan2(from.y - cy, from.x);
      part = Array.from({ length: 19 }, (_, i) => {
        const a = start + (Math.PI / 2 - start) * (i / 18);
        return new T.Vector2(Math.max(0, r * Math.cos(a)), cy + r * Math.sin(a));
      });
    } else if (s.length === 2) part = [from.clone(), at(s)];
    else if (s.length === 4) part = new T.QuadraticBezierCurve(from, at(s), at(s.slice(2))).getPoints(10);
    else part = new T.CubicBezierCurve(from, at(s), at(s.slice(2)), at(s.slice(4))).getPoints(16);
    points.push(...part);
    from = part.at(-1);
  }
  return new T.LatheGeometry(points, 56);
}

// Moulded foot shared by all pieces; ends at radius r - 0.09, height 0.17.
const foot = (r) => [[r, 0], [r + 0.03, 0.045, r, 0.09], [r - 0.035, 0.1], [r - 0.03, 0.135, r - 0.065, 0.145], [r - 0.09, 0.17]];
const collar = (r, y) => [[r, y], [r + 0.03, y + 0.022, r, y + 0.044]];
const ring = (r, y, tube = 0.014) => new T.TorusGeometry(r, tube, 10, 56).rotateX(Math.PI / 2).translate(0, y, 0);
const ball = (r, x, y, z) => new T.SphereGeometry(r, 20, 14).translate(x, y, z);

function pawn() {
  return {
    body: [turned(...foot(0.27), [0.1, 0.22, 0.09, 0.32, 0.085, 0.43], ...collar(0.15, 0.44), [0.08, 0.5], { ball: [0.615, 0.14] })],
    gold: [ring(0.232, 0.118)],
  };
}

function rook() {
  const battlement = Array.from({ length: 6 }, (_, i) => {
    const a = i * 60 * RAD;
    const shape = new T.Shape();
    shape.absarc(0, 0, 0.25, a, a + 38 * RAD, false);
    shape.absarc(0, 0, 0.165, a + 38 * RAD, a, true);
    return new T.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false, curveSegments: 8 }).rotateX(-Math.PI / 2).translate(0, 0.77, 0);
  });
  return {
    body: [
      turned(...foot(0.32), [0.18, 0.24, 0.165, 0.4, 0.165, 0.58], ...collar(0.205, 0.59), [0.2, 0.64], [0.25, 0.69], [0.25, 0.775], [0.165, 0.775], [0.165, 0.73], [0, 0.73]),
      ...battlement,
    ],
    gold: [ring(0.282, 0.118), ring(0.25, 0.715)],
  };
}

function bishop() {
  const lower = [0.19, 0.7, 0.2, 0.8, 0.1, 0.94];
  const upper = [0.07, 0.98, 0.045, 1.0];
  // Follow the cut of the mitre around the head and inlay it with gold.
  const side = [...new T.CubicBezierCurve(at([0.085, 0.64]), at(lower), at(lower.slice(2)), at(lower.slice(4))).getPoints(60),
    ...new T.QuadraticBezierCurve(at([0.1, 0.94]), at(upper), at(upper.slice(2))).getPoints(20)];
  const cut = [];
  for (let deg = -80; deg <= 80; deg += 8) {
    const facing = Math.cos(deg * RAD);
    let best = side[0];
    for (const p of side) if (Math.abs(p.y - (0.9 - p.x * facing * 0.9)) < Math.abs(best.y - (0.9 - best.x * facing * 0.9))) best = p;
    const a = (deg + 62) * RAD;
    cut.push(new T.Vector3(best.x * Math.cos(a), best.y, best.x * Math.sin(a)));
  }
  return {
    body: [turned(...foot(0.3), [0.12, 0.24, 0.1, 0.36, 0.09, 0.53], ...collar(0.165, 0.54), [0.1, 0.595], ...collar(0.115, 0.6), [0.085, 0.64], lower, upper, { ball: [1.035, 0.056] })],
    gold: [ring(0.262, 0.118), new T.TubeGeometry(new T.CatmullRomCurve3(cut), 60, 0.011, 8)],
  };
}

function queen() {
  const points = Array.from({ length: 8 }, (_, i) => ball(0.036, 0.205 * Math.cos(i * 45 * RAD), 1.105, 0.205 * Math.sin(i * 45 * RAD)));
  return {
    body: [turned(...foot(0.33), [0.13, 0.26, 0.115, 0.42, 0.1, 0.7], ...collar(0.185, 0.71), [0.11, 0.765], ...collar(0.135, 0.77), [0.1, 0.82],
      [0.105, 0.95, 0.205, 1.08], [0.185, 1.1], [0.15, 1.05], [0.12, 1.12, 0.045, 1.14], { ball: [1.18, 0.055] })],
    gold: [ring(0.292, 0.118), ring(0.2, 0.732, 0.011), ...points],
  };
}

function king() {
  return {
    body: [turned(...foot(0.34), [0.145, 0.27, 0.13, 0.45, 0.115, 0.76], ...collar(0.2, 0.77), [0.125, 0.825], ...collar(0.15, 0.83), [0.115, 0.88],
      [0.12, 1.0, 0.205, 1.1], [0.2, 1.125], [0.14, 1.185, 0.05, 1.2], [0, 1.205])],
    gold: [ring(0.302, 0.118), ring(0.215, 0.792, 0.011), ring(0.203, 1.108, 0.01),
      new T.BoxGeometry(0.06, 0.24, 0.05).translate(0, 1.31, 0), new T.BoxGeometry(0.18, 0.06, 0.05).translate(0, 1.335, 0)],
  };
}

function knight() {
  // Head in profile looking towards -x, then given a rounded, tapering thickness.
  const s = new T.Shape();
  s.moveTo(-0.19, 0.15);
  s.bezierCurveTo(-0.2, 0.36, -0.02, 0.42, 0, 0.6);
  s.bezierCurveTo(-0.07, 0.575, -0.13, 0.54, -0.17, 0.49);
  s.bezierCurveTo(-0.21, 0.43, -0.31, 0.45, -0.315, 0.53);
  s.bezierCurveTo(-0.32, 0.62, -0.23, 0.7, -0.195, 0.79);
  s.bezierCurveTo(-0.17, 0.87, -0.11, 0.905, -0.05, 0.92);
  s.lineTo(-0.025, 1.04);
  s.lineTo(0.07, 0.925);
  s.bezierCurveTo(0.25, 0.85, 0.28, 0.55, 0.21, 0.15);
  const depth = 0.12, bevel = 0.085;
  const thickness = (x, y) => (0.72 + 0.55 * Math.max(0, 1 - (y - 0.15) / 0.6)) * (x < -0.12 && y > 0.4 ? 1 - (-0.12 - x) * 1.6 : 1) * (y > 0.92 ? 0.75 : 1);
  const head = new T.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: 0.06, bevelOffset: -0.06, bevelSegments: 7, curveSegments: 18 })
    .translate(0, 0, -depth / 2);
  const p = head.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * thickness(p.getX(i), p.getY(i)));
  const surface = (x, y) => (depth / 2 + bevel) * thickness(x, y);
  const gold = [ring(0.282, 0.118)];
  for (const z of [1, -1]) {
    gold.push(ball(0.021, -0.085, 0.8, z * surface(-0.085, 0.8)));
    const mane = [[0.045, 0.86], [0.115, 0.76], [0.145, 0.62], [0.145, 0.45], [0.125, 0.3]].map(([x, y]) => new T.Vector3(x, y, z * surface(x, y)));
    gold.push(new T.TubeGeometry(new T.CatmullRomCurve3(mane), 40, 0.011, 8));
  }
  const turn = 14 * RAD; // almost in profile, so it reads as a horse from the player's seat
  return {
    body: [turned(...foot(0.32), [0.2, 0.2], [0, 0.2]), toCreased(head).rotateY(turn)],
    gold: gold.map((g, i) => (i ? g.rotateY(turn) : g)),
  };
}

// The Thai set: stupas in three sizes, a low drum and flat shells.
function khun() {
  return {
    body: [turned(...foot(0.33), [0.25, 0.2], [0.18, 0.3, 0.165, 0.46, 0.15, 0.6], ...collar(0.17, 0.61), ...collar(0.13, 0.66), ...collar(0.095, 0.71), [0, 0.76])],
    gold: [ring(0.292, 0.118), ring(0.17, 0.46, 0.012), ring(0.18, 0.632, 0.012), turned([0.075, 0.75], [0.045, 0.85, 0.022, 0.93, 0.014, 1.1], [0, 1.112])],
  };
}

function khon() {
  return {
    body: [turned(...foot(0.3), [0.155, 0.27, 0.14, 0.38, 0.12, 0.5], ...collar(0.145, 0.51), ...collar(0.105, 0.56), [0.06, 0.61], { ball: [0.675, 0.085] })],
    gold: [ring(0.262, 0.118), ring(0.155, 0.532, 0.012)],
  };
}

function met() {
  return {
    body: [turned(...foot(0.25), [0.115, 0.23, 0.105, 0.3, 0.085, 0.37], ...collar(0.11, 0.38), [0.05, 0.43], { ball: [0.485, 0.07] })],
    gold: [ring(0.212, 0.118)],
  };
}

function ruea() {
  return {
    body: [turned(...foot(0.33), [0.27, 0.2, 0.32, 0.23, 0.32, 0.3], [0.315, 0.35], [0.28, 0.385], [0.2, 0.39], [0.17, 0.43, 0.08, 0.44], [0, 0.44])],
    gold: [ring(0.292, 0.118), ring(0.318, 0.325), ball(0.05, 0, 0.45, 0)],
  };
}

function bia() {
  return {
    body: [turned([0.25, 0], [0.285, 0.05, 0.255, 0.1], [0.2, 0.2, 0.07, 0.205], [0, 0.205])],
    gold: [ring(0.12, 0.194, 0.01)],
  };
}

// Promoted: the shell lies on its back and shows a gold flower.
function biaNgai() {
  const petals = Array.from({ length: 8 }, (_, i) => new T.SphereGeometry(0.05, 16, 10).scale(1.35, 0.4, 0.62).translate(0.105, 0.128, 0).rotateY(i * 45 * RAD));
  return {
    body: [turned([0.16, 0], [0.25, 0.03, 0.28, 0.13], [0.265, 0.155], [0.225, 0.155], [0.2, 0.125], [0, 0.125])],
    gold: [ring(0.245, 0.157, 0.012), ball(0.032, 0, 0.13, 0), ...petals],
  };
}

const toCreased = (g) => T.toCreasedNormals(g, 50 * RAD);

// Merge the parts of a piece so that it costs two draw calls.
function merged(parts) {
  const plain = parts.map((g) => {
    const flat = g.index ? g.toNonIndexed() : g;
    flat.deleteAttribute('uv');
    return flat;
  });
  const geometry = T.mergeGeometries(plain);
  geometry.normalizeNormals();
  return geometry;
}

const BUILDERS = {
  p: pawn, r: rook, n: knight, b: bishop, q: queen, k: king,
  tp: bia, tf: biaNgai, tr: ruea, tn: knight, ts: khon, tm: met, tk: khun,
};
const shapes = {};
function shapeKit(type) {
  if (!shapes[type]) {
    const { body, gold } = BUILDERS[type]();
    shapes[type] = { body: merged(body), gold: merged(gold) };
    // Keep the tall pieces low enough not to reach into the square behind them.
    const height = { k: 0.79, q: 0.77, r: 0.9 }[type];
    if (height) Object.values(shapes[type]).forEach((g) => g.scale(1, height, 1));
  }
  return shapes[type];
}

let materials;
function materialKit() {
  materials ??= {
    w: new T.MeshPhysicalMaterial({ color: '#e6cda4', roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.25 }),
    b: new T.MeshPhysicalMaterial({ color: '#2a1519', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12 }),
    gold: new T.MeshStandardMaterial({ color: '#eab94f', metalness: 1, roughness: 0.3, envMapIntensity: 1.7 }),
  };
  return materials;
}

// ---------- scene ----------

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2);
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export class Pieces3D {
  /**
   * board     the tilted element; its content box is the 8x8 grid
   * tilt/turn degrees, distance in px: functions returning the values used in the CSS transform
   * span      canvas size relative to the board element, [width, height]
   * scale     piece size, [width, height]
   * nudge     how far pieces stand in front of the middle of their square
   * Throws when WebGL is not available.
   */
  constructor({ board, tilt, turn = () => 0, distance, span, scale = [0.9, 0.9], nudge = 0, moveMs = 260 }) {
    Object.assign(this, { board, tilt, turn, distance, span, scale, nudge, moveMs, pieces: [], held: null, frame: 0 });
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    this.renderer = renderer;
    this.canvas = renderer.domElement;
    this.canvas.className = 'pieces3d';
    this.canvas.setAttribute('aria-hidden', 'true');
    board.offsetParent.append(this.canvas);

    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera();
    this.ray = new T.Raycaster();
    const key = new T.DirectionalLight('#ffe9cc', 2.3);
    key.position.set(-5, 9, 3.5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 5;
    key.shadow.normalBias = 0.02;
    Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 20 });
    const rim = new T.DirectionalLight('#ffb79a', 1.1);
    rim.position.set(6, 5, -7);
    const floor = new T.Mesh(new T.PlaneGeometry(8.5, 8.5).rotateX(-Math.PI / 2), new T.ShadowMaterial({ color: '#1a0a0c', opacity: 0.42 }));
    floor.receiveShadow = true;
    this.scene.add(key, rim, floor);
    this.reflections();
    // Phones drop the graphics context in the background; three.js restores everything but this.
    this.canvas.addEventListener('webglcontextrestored', () => { this.reflections(); this.redraw(); });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(board);
    this.resize();
  }

  reflections() {
    const generator = new T.PMREMGenerator(this.renderer);
    this.scene.environment = generator.fromScene(new T.RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.42;
    generator.dispose();
  }

  resize() {
    const { board, camera, canvas } = this;
    const size = board.offsetWidth;
    if (!size) return;
    const [w, h] = this.span.map((k) => Math.round(size * k));
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.setSize(w, h);
    canvas.style.left = `${board.offsetLeft + size / 2 - w / 2}px`;
    canvas.style.top = `${board.offsetTop + size / 2 - h / 2}px`;
    const away = this.distance();
    camera.fov = 2 * Math.atan(h / 2 / away) / RAD;
    camera.aspect = w / h;
    camera.near = 1;
    camera.far = 200;
    // Inverse of the CSS rotation, so that lights and reflections stay fixed to the board.
    camera.quaternion.setFromEuler(new T.Euler((90 - this.tilt()) * RAD, -this.turn() * RAD, 0)).invert();
    camera.position.set(0, 0, away / (board.clientWidth / 8)).applyQuaternion(camera.quaternion);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.redraw();
  }

  /** pieces: [{ sq, color, type, col, row }], seen from the viewer. `raised` is the selected square. */
  sync(pieces, { instant = false, raised = null } = {}) {
    const now = performance.now();
    const before = this.pieces.filter((p) => !p.leaving);
    const leaving = this.pieces.filter((p) => p.leaving);
    const next = [];
    const waiting = [];
    const claim = (want, test) => {
      const i = before.findIndex((p) => p.color === want.color && p.type === want.type && test(p));
      return i < 0 ? null : before.splice(i, 1)[0];
    };
    for (const want of pieces) {
      const same = claim(want, (p) => p.sq === want.sq);
      if (same) next.push([same, want]);
      else waiting.push(want);
    }
    for (const want of waiting) {
      const moved = claim(want, () => true);
      next.push([moved ?? this.add(want), want]);
    }
    for (const p of before) {
      // Taken: wait for the capturing piece to arrive, then sink out of sight.
      p.leaving = true;
      this.animate(p, { ...p.goal, y: -0.2, scale: 0.01 }, instant ? 0 : 200, this.moveMs * 0.6, now);
    }
    this.pieces = [...next.map(([p]) => p), ...leaving, ...before];
    for (const [p, want] of next) {
      const jump = p.sq !== want.sq && p.type.endsWith('n') ? 0.6 : 0;
      p.sq = want.sq;
      const goal = { x: want.col - 3.5, z: want.row - 3.5 + this.nudge, y: want.sq === raised ? 0.16 : 0, scale: 1 };
      this.animate(p, goal, instant ? 0 : this.moveMs, 0, now, jump);
    }
    this.redraw();
  }

  add({ sq, color, type, col, row }) {
    const shape = shapeKit(type);
    const { [color]: body, gold } = materialKit();
    const group = new T.Group();
    const [width, height] = this.scale;
    for (const [geometry, material] of [[shape.body, body], [shape.gold, gold]]) {
      const mesh = new T.Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.scale.set(width, height, width);
      group.add(mesh);
    }
    group.position.set(col - 3.5, 0, row - 3.5 + this.nudge);
    this.scene.add(group);
    const piece = { sq, color, type, group, goal: null, from: null, leaving: false };
    group.userData.piece = piece;
    return piece;
  }

  animate(p, goal, ms, delay, now, jump = 0) {
    const { x, y, z } = p.group.position;
    const g = p.goal;
    if (g && g.x === goal.x && g.y === goal.y && g.z === goal.z && g.scale === goal.scale && p !== this.held) return;
    p.goal = goal;
    p.from = { x, y, z, scale: p.group.scale.x, start: now + delay, ms: calm.matches ? 0 : ms, jump };
  }

  redraw() {
    this.frame ||= requestAnimationFrame(() => this.draw());
  }

  draw() {
    this.frame = 0;
    if (!this.canvas.offsetParent) return; // hidden: resize() draws again when shown
    const now = performance.now();
    let busy = false;
    for (const p of this.pieces) {
      if (p === this.held || !p.from) continue;
      const { from, goal, group } = p;
      const t = from.ms ? Math.min(1, Math.max(0, (now - from.start) / from.ms)) : 1;
      const k = ease(t);
      const mix = (key) => from[key] + (goal[key] - from[key]) * k;
      group.position.set(mix('x'), mix('y') + from.jump * 4 * t * (1 - t), mix('z'));
      group.scale.setScalar(mix('scale'));
      if (t < 1) busy = true;
      else p.from = null;
    }
    this.pieces = this.pieces.filter((p) => {
      if (!p.leaving || p.from) return true;
      this.scene.remove(p.group);
      return false;
    });
    this.renderer.render(this.scene, this.camera);
    if (busy) this.redraw();
  }

  // ---------- pointer ----------

  aim(clientX, clientY) {
    const box = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new T.Vector2((clientX - box.left) / box.width * 2 - 1, 1 - (clientY - box.top) / box.height * 2), this.camera);
  }

  /** Square of the piece drawn under the pointer, which may stand in front of another square. */
  pick(clientX, clientY) {
    this.aim(clientX, clientY);
    const standing = this.pieces.filter((p) => !p.leaving && p !== this.held).map((p) => p.group);
    return this.ray.intersectObjects(standing)[0]?.object.parent.userData.piece.sq ?? null;
  }

  /** Carry the piece from `sq` so that its foot stays under the pointer. */
  hold(sq, clientX, clientY) {
    this.held ??= this.pieces.find((p) => p.sq === sq && !p.leaving) ?? null;
    this.aim(clientX, clientY);
    const spot = this.ray.ray.intersectPlane(GROUND, new T.Vector3());
    if (!this.held || !spot) return;
    const edge = (v) => Math.max(-4.5, Math.min(4.5, v));
    this.held.group.position.set(edge(spot.x), 0.22, edge(spot.z));
    this.redraw();
  }

  /** Put the carried piece down: it returns to its square unless sync() sends it elsewhere. */
  release() {
    const p = this.held;
    if (!p) return;
    this.animate(p, { ...p.goal, y: 0 }, 160, 0, performance.now());
    this.held = null;
    this.redraw();
  }

  dispose() {
    this.observer.disconnect();
    cancelAnimationFrame(this.frame);
    this.renderer.dispose();
    this.canvas.remove();
  }
}
