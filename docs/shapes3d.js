// The shapes of the 3D pieces, in board squares: a foot 0.6 wide fills 60% of its square.
// Turned parts are described here as outlines; horses and the bishop's mitre are sculpted
// ahead of time by scripts/sculpt.js. Every vertex carries `ao`, how open it is to the light,
// so that grooves and folds are darker than the surfaces around them.
//
// A shape is { body, gold }: two geometries, one per material.
import * as T from './vendor/three.js';

const RAD = Math.PI / 180;
const at = ([x, y]) => new T.Vector2(x, y);
const fill = (g, value) => g.setAttribute('ao', new T.BufferAttribute(new Float32Array(g.attributes.position.count).fill(value), 1));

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
      part = Array.from({ length: 17 }, (_, i) => {
        const a = start + (Math.PI / 2 - start) * (i / 16);
        return new T.Vector2(Math.max(0, r * Math.cos(a)), cy + r * Math.sin(a));
      });
    } else if (s.length === 2) part = [from.clone(), at(s)];
    else if (s.length === 4) part = new T.QuadraticBezierCurve(from, at(s), at(s.slice(2))).getPoints(7);
    else part = new T.CubicBezierCurve(from, at(s), at(s.slice(2)), at(s.slice(4))).getPoints(14);
    points.push(...part);
    from = part.at(-1);
  }
  const g = new T.LatheGeometry(points, 44);
  const open = openness(points), n = points.length;
  g.setAttribute('ao', new T.BufferAttribute(Float32Array.from({ length: g.attributes.position.count }, (_, i) => open[i % n]), 1));
  return g;
}

// For each point of an outline, the share of the light around it that the rest of the
// outline and the board let through.
function openness(points) {
  const RANGE = 0.3, RAYS = 18;
  return points.map((p, i) => {
    let a = i, b = i;
    while (a > 0 && points[a].distanceTo(p) < 0.004) a--;
    while (b < points.length - 1 && points[b].distanceTo(p) < 0.004) b++;
    const along = Math.atan2(points[b].y - points[a].y, points[b].x - points[a].x);
    let seen = 0, all = 0;
    for (let k = 0; k < RAYS; k++) {
      const turn = (k + 0.5) / RAYS * Math.PI, weight = Math.sin(turn); // from one side of the surface to the other
      const dx = Math.cos(along - turn), dy = Math.sin(along - turn);
      const ox = p.x + Math.sin(along) * 0.003, oy = p.y - Math.cos(along) * 0.003;
      let hit = dy < 0 ? Math.min(RANGE, oy / -dy) : RANGE;
      for (let j = 1; j < points.length; j++) {
        const q = points[j - 1], ex = points[j].x - q.x, ey = points[j].y - q.y, det = dx * ey - dy * ex;
        if (Math.abs(det) < 1e-9) continue;
        const t = ((q.x - ox) * ey - (q.y - oy) * ex) / det, u = ((q.x - ox) * dy - (q.y - oy) * dx) / det;
        if (t > 0.002 && t < hit && u >= 0 && u <= 1) hit = t;
      }
      all += weight;
      seen += weight * Math.sqrt(hit / RANGE);
    }
    return 0.12 + 0.88 * seen / all;
  });
}

// Moulded foot shared by most pieces; ends at radius r - 0.08, height 0.125.
const foot = (r) => [[r - 0.012, 0], [r, 0.004, r, 0.018], [r, 0.034], [r + 0.012, 0.058, r - 0.006, 0.08], [r - 0.024, 0.084], [r - 0.022, 0.1, r - 0.05, 0.107], [r - 0.08, 0.125]];
const collar = (r, y, h = 0.03) => [[r - 0.006, y], [r + 0.012, y + h / 2, r - 0.006, y + h]];
const ring = (r, y, tube = 0.0085) => fill(new T.TorusGeometry(r, tube, 8, 52).rotateX(Math.PI / 2).translate(0, y, 0), 0.9);
const ball = (r, x, y, z) => fill(new T.SphereGeometry(r, 16, 12).translate(x, y, z), 0.9);
const around = (n, make) => Array.from({ length: n }, (_, i) => make(i * 360 / n * RAD));
// Lotus petals leaning against a surface of radius r at height y.
const petals = (n, r, y, w, h, lean) => around(n, (a) => fill(new T.SphereGeometry(1, 10, 8).scale(0.011, h, w).rotateZ(lean).translate(r, y, 0).rotateY(a), 0.85));

// Seen mostly from above, so heads are large and feet narrow.
// ---------- chess ----------

const pawn = () => ({
  body: [turned(...foot(0.22), [0.092, 0.17, 0.074, 0.23, 0.066, 0.295], ...collar(0.13, 0.298, 0.028), [0.078, 0.334], { ball: [0.412, 0.108] })],
  gold: [ring(0.201, 0.084)],
});

const rook = () => ({
  body: [
    turned(...foot(0.27), [0.168, 0.18, 0.16, 0.26, 0.152, 0.345], ...collar(0.19, 0.349), [0.176, 0.387], [0.184, 0.415, 0.218, 0.42], [0.218, 0.49], [0.142, 0.49], [0.138, 0.44], [0, 0.436]),
    ...around(6, (a) => {
      const s = new T.Shape();
      s.absarc(0, 0, 0.21, a, a + 38 * RAD, false);
      s.absarc(0, 0, 0.15, a + 38 * RAD, a, true);
      return fill(new T.ExtrudeGeometry(s, { depth: 0.058, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.007, bevelSegments: 2, curveSegments: 7 }).rotateX(-Math.PI / 2).translate(0, 0.487, 0), 0.95);
    }),
  ],
  gold: [ring(0.251, 0.084), ring(0.219, 0.436)],
});

const bishop = ({ mitre }) => ({
  body: [
    turned(...foot(0.25), [0.108, 0.18, 0.086, 0.26, 0.074, 0.345], ...collar(0.152, 0.348), [0.108, 0.382], ...collar(0.118, 0.384, 0.022), [0.08, 0.41], [0, 0.41]),
    mitre.clone().scale(1.18, 1.05, 1.18).translate(0, 0.404, 0),
  ],
  gold: [ring(0.231, 0.084), ring(0.156, 0.363, 0.0075)],
});

const queen = () => ({
  body: [
    turned(...foot(0.28), [0.13, 0.2, 0.104, 0.31, 0.088, 0.45], ...collar(0.166, 0.453), [0.112, 0.487], ...collar(0.124, 0.489, 0.022), [0.088, 0.517],
      [0.096, 0.61, 0.182, 0.675], [0.172, 0.686], [0.142, 0.64], [0.128, 0.7, 0.045, 0.716], [0, 0.718]),
    ...around(9, (a) => fill(new T.SphereGeometry(0.036, 10, 8).scale(0.45, 1, 0.9).translate(0.172, 0.682, 0).rotateY(a), 0.95)),
  ],
  gold: [ring(0.261, 0.084), ring(0.17, 0.468, 0.0075), ...around(9, (a) => ball(0.0175, 0.175 * Math.cos(a), 0.72, 0.175 * Math.sin(a))), ball(0.04, 0, 0.744, 0)],
});

const king = () => {
  // Cross pattée: four arms that widen outwards, leaning back a little to face the player.
  const s = new T.Shape();
  const half = 0.018, wide = 0.042, reach = 0.078;
  s.moveTo(half, half);
  for (const [x, y] of [[1, 0], [0, -1], [-1, 0], [0, 1]]) {
    const p = (out, side) => [x * out + y * side, y * out - x * side];
    s.lineTo(...p(half, -half)); s.lineTo(...p(reach, -wide)); s.lineTo(...p(reach, wide)); s.lineTo(...p(half, half));
  }
  const cross = new T.ExtrudeGeometry(s, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.006, bevelSegments: 2 }).translate(0, 0.07, -0.011).rotateX(-24 * RAD).translate(0, 0.768, 0.01);
  return {
    body: [turned(...foot(0.29), [0.142, 0.21, 0.116, 0.33, 0.1, 0.48], ...collar(0.176, 0.483), [0.122, 0.517], ...collar(0.136, 0.519, 0.022), [0.1, 0.547],
      [0.108, 0.63, 0.18, 0.69], [0.182, 0.706], [0.166, 0.712], [0.14, 0.752, 0.045, 0.76], [0, 0.762])],
    gold: [ring(0.271, 0.084), ring(0.18, 0.498, 0.0075), ring(0.181, 0.699, 0.0085), turned([0.052, 0.752], [0.045, 0.775, 0.018, 0.78], [0, 0.782]), fill(cross, 1)],
  };
};

// The foot is narrow so that the horse stands out against the board, not against its foot,
// and the horse leans back a little to show the player its side.
const horse = (body, r, size) => ({
  body: [turned(...foot(r), [r - 0.05, 0.14], [r - 0.07, 0.15], [0, 0.15]), body.clone().scale(size, size * 0.98, size).rotateX(-13 * RAD).rotateY(8 * RAD).translate(0.03, 0.115, 0.035)],
  gold: [ring(r - 0.019, 0.084), ring(r - 0.055, 0.142, 0.01)],
});

// ---------- Makruk: stupas in three sizes, a low drum, and cowrie shells for the bia ----------

const khun = () => {
  const spire = [];
  for (let i = 0; i < 5; i++) { // the ringed cone of a chedi
    const r = 0.092 - i * 0.0145, y = 0.475 + i * 0.036;
    spire.push([r - 0.016, y], [r + 0.008, y + 0.017, r - 0.018, y + 0.033]);
  }
  return {
    body: [turned(...foot(0.29), ...collar(0.222, 0.127, 0.034), [0.2, 0.166], [0.152, 0.21, 0.147, 0.29, 0.124, 0.375], ...collar(0.144, 0.378, 0.028), ...collar(0.12, 0.408, 0.026), [0.09, 0.436], [0.09, 0.47], ...spire, [0, 0.655])],
    gold: [ring(0.271, 0.084), ...petals(14, 0.193, 0.205, 0.034, 0.052, 30 * RAD), ring(0.148, 0.392, 0.0075), ring(0.09, 0.453, 0.008), turned([0.022, 0.65], [0.04, 0.678, 0.015, 0.708], [0.012, 0.765, 0.004, 0.805], [0, 0.808])],
  };
};

const khon = () => ({
  body: [turned(...foot(0.255), ...collar(0.19, 0.127, 0.03), [0.17, 0.162], [0.132, 0.2, 0.128, 0.255, 0.108, 0.32], ...collar(0.13, 0.323, 0.028), ...collar(0.104, 0.353, 0.024), [0.07, 0.379], [0.104, 0.41, 0.096, 0.462, 0.038, 0.525], [0, 0.55])],
  gold: [ring(0.236, 0.084), ...petals(12, 0.165, 0.196, 0.032, 0.044, 30 * RAD), ring(0.134, 0.337, 0.0075)],
});

const met = () => ({
  body: [turned(...foot(0.215), [0.108, 0.155, 0.102, 0.19, 0.085, 0.235], ...collar(0.112, 0.238, 0.026), [0.058, 0.267], [0.09, 0.292, 0.082, 0.338, 0.034, 0.388], [0, 0.41])],
  gold: [ring(0.196, 0.084), ring(0.116, 0.251, 0.0075)],
});

const ruea = () => ({
  body: [turned(...foot(0.275), [0.205, 0.15], [0.192, 0.175, 0.212, 0.2], ...collar(0.252, 0.203, 0.036), [0.234, 0.242], [0.222, 0.268, 0.15, 0.274], [0.135, 0.28], [0.128, 0.302, 0.06, 0.306], [0, 0.307])],
  gold: [ring(0.256, 0.084), ring(0.258, 0.221), ...petals(12, 0.183, 0.27, 0.026, 0.034, 80 * RAD), turned([0.04, 0.3], [0.035, 0.322, 0.013, 0.338], [0, 0.348])],
});

// A cowrie, rounder at the back than at the front. `up` shapes the visible side from the
// distance to the middle (0..1) and the angle, and may carve into it.
function shell(up, open = () => 1) {
  const RINGS = 44, STEPS = 72, spots = [], light = [], index = [];
  for (let i = 0; i <= RINGS; i++) {
    for (let j = 0; j < STEPS; j++) {
      const a = j / STEPS * 2 * Math.PI, q = i / RINGS;
      const r = Math.sin(q * Math.PI * 0.62) / Math.sin(0.5 * Math.PI) * (1 - 0.09 * Math.sin(a));
      const x = Math.cos(a) * r * 0.205, z = Math.sin(a) * r * 0.25;
      const y = up(q, x, z);
      spots.push(x, y, z);
      light.push(open(q, x, z) * Math.min(1, 0.3 + y / 0.08));
      if (i < RINGS) { const k = i * STEPS + j, n = i * STEPS + (j + 1) % STEPS; index.push(k, n, k + STEPS, n, n + STEPS, k + STEPS); }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(spots), 3));
  g.setIndex(index);
  g.computeVertexNormals();
  g.setAttribute('ao', new T.BufferAttribute(new Float32Array(light), 1));
  return g;
}

// The back of the shell, with the four-petalled flower of the board's frame laid into it.
const bia = () => {
  const dome = (q) => (q < 0.86 ? 0.045 + 0.135 * Math.cos(q / 0.86 * Math.PI / 2) ** 0.72 : 0.045 * Math.cos((q - 0.86) / 0.14 * Math.PI / 2) ** 0.6);
  return {
    body: [shell(dome, (q) => 1 - 0.6 * Math.exp(-(((q - 0.87) / 0.035) ** 2)))],
    gold: [
      ...around(4, (a) => fill(new T.SphereGeometry(1, 14, 8).scale(0.046, 0.007, 0.022).rotateZ(-10 * RAD).translate(0.062, 0.171, 0).rotateY(a), 1)),
      ...around(4, (a) => ball(0.0095, 0.05 * Math.cos(a + Math.PI / 4), 0.173, 0.05 * Math.sin(a + Math.PI / 4))),
      ball(0.014, 0, 0.178, 0),
      fill(new T.TorusGeometry(1, 0.038, 6, 56).rotateX(Math.PI / 2).scale(0.199, 0.22, 0.243).translate(0, 0.05, -0.005), 1),
    ],
  };
};

// Promoted, the shell lies on its back and shows its toothed opening.
const biaNgai = () => {
  const bend = (z) => 0.022 * Math.sin(z * 11);
  const slit = (x, z) => Math.abs(x - bend(z)) / (0.026 * Math.sqrt(Math.max(0, 1 - (z / 0.205) ** 2)) + 1e-4);
  const teeth = [];
  for (let z = -0.15; z <= 0.151; z += 0.03) {
    for (const s of [-1, 1]) teeth.push(fill(new T.SphereGeometry(1, 8, 6).scale(0.03, 0.009, 0.0085).translate(bend(z) + s * 0.05, 0.135, z), 0.9));
  }
  return {
    body: [shell((q, x, z) => (q < 0.8 ? 0.136 - 0.02 * (q / 0.8) ** 4 : 0.116 * Math.cos((q - 0.8) / 0.2 * Math.PI / 2)) - 0.05 * Math.exp(-(slit(x, z) ** 4)))],
    gold: teeth,
  };
};

// ---------- loading ----------

async function sculpted(name) {
  const reply = await fetch(new URL(`./models/${name}.bin`, import.meta.url));
  if (!reply.ok) throw new Error(`${name}: ${reply.status}`);
  const data = await reply.arrayBuffer();
  const [n, count] = new Uint32Array(data, 0, 2), box = new Float32Array(data, 8, 6);
  const spots = new Uint16Array(data, 32, n * 4), sides = new Int8Array(data, 32 + n * 8, n * 4);
  const position = new Float32Array(n * 3), normal = new Float32Array(n * 3), ao = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) {
      position[i * 3 + k] = box[k] + spots[i * 4 + k] / 65535 * box[3 + k];
      normal[i * 3 + k] = sides[i * 4 + k] / 127;
    }
    ao[i] = sides[i * 4 + 3] / 127;
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(position, 3));
  g.setAttribute('normal', new T.BufferAttribute(normal, 3));
  g.setAttribute('ao', new T.BufferAttribute(ao, 1));
  g.setIndex(new T.BufferAttribute(new Uint16Array(data, 32 + n * 12, count), 1));
  return g;
}

function merged(parts) {
  if (!parts.length) return null;
  const alike = parts.map((g) => {
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'ao'].includes(name)) g.deleteAttribute(name);
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    return g;
  });
  const g = T.mergeGeometries(alike);
  g.normalizeNormals();
  return g;
}

const horses = { n: ({ knight }) => horse(knight, 0.24, 0.73), tn: ({ ma }) => horse(ma, 0.235, 0.72) };
const BUILDERS = { p: pawn, r: rook, b: bishop, q: queen, k: king, tp: bia, tf: biaNgai, tr: ruea, ts: khon, tm: met, tk: khun, ...horses };

/** Every shape by the name pieces.js gives it: { k: { body, gold }, ... } */
export async function loadShapes() {
  const names = ['knight', 'ma', 'mitre'];
  const models = Object.fromEntries((await Promise.all(names.map(sculpted))).map((g, i) => [names[i], g]));
  return Object.fromEntries(Object.entries(BUILDERS).map(([type, make]) => {
    const { body, gold } = make(models);
    return [type, { body: merged(body), gold: merged(gold) }];
  }));
}
