// Sculpts the pieces that cannot be turned on a lathe and writes them to docs/models/*.bin.
// Each is described as a signed distance field (negative inside), meshed with surface nets,
// and gets its normals and ambient occlusion from the field itself. Run: npm run models
//
// Units are board squares. A horse looks towards -x; y is up and z is its thickness.
import { mkdirSync, writeFileSync } from 'node:fs';

// ---------- distance field building blocks ----------

const { min, max, abs, hypot, sqrt, sin, cos, PI } = Math;
const clamp = (v, a, b) => min(b, max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const join = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k / 4; };
const carve = (a, b, k) => -join(-a, b, k); // a without b

const ellipsoid = (x, y, z, rx, ry, rz) => {
  const k0 = hypot(x / rx, y / ry, z / rz), k1 = hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return k1 < 1e-9 ? -min(rx, ry, rz) : k0 * (k0 - 1) / k1;
};
// Tapered rod from a to b; `flat` > 1 squeezes it across z.
const rod = (x, y, z, a, b, ra, rb, flat = 1) => {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = (b[2] - a[2]) * flat;
  const px = x - a[0], py = y - a[1], pz = (z - a[2]) * flat;
  const t = clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz), 0, 1);
  return (hypot(px - bx * t, py - by * t, pz - bz * t) - mix(ra, rb, t)) / (flat > 1 ? sqrt(flat) : 1);
};
const curve = (points) => (t) => { // Catmull-Rom through [x, y, radius, ...]
  const n = points.length - 1, s = clamp(t, 0, 1) * n, i = min(n - 1, Math.floor(s)), u = s - i;
  const p = (j) => points[clamp(j, 0, n)];
  return points[0].map((_, k) => {
    const [a, b, c, d] = [p(i - 1)[k], p(i)[k], p(i + 1)[k], p(i + 2)[k]];
    return 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u ** 3);
  });
};

// ---------- horses ----------

/**
 * shape: { neck: [[x, y, half width, half thickness], ...] from the foot to the poll,
 *          poll, nose: [x, y] of the top of the head and the tip of the muzzle, locks }
 */
function horse({ neck, poll, nose, locks, lockLength, ear, chest }) {
  const spine = curve(neck);
  const rings = Array.from({ length: 26 }, (_, i) => spine(i / 25));
  // Head frame: u runs from the poll to the nose, v is up from the jaw to the forehead.
  const len = hypot(nose[0] - poll[0], nose[1] - poll[1]);
  const ux = (nose[0] - poll[0]) / len, uy = (nose[1] - poll[1]) / len;
  const vx = uy, vy = -ux; // the forehead side of a head looking down and to -x
  const S = len / 0.42; // the numbers below are for a head 0.42 long
  const mane = Array.from({ length: locks }, (_, i) => {
    const t = mix(0.985, 0.2, i / (locks - 1));
    const [x, y, w, th] = spine(t);
    const [x2, y2] = spine(t - 0.02);
    const l = hypot(x - x2, y - y2) || 1, nx = (y - y2) / l, ny = -(x - x2) / l; // out of the back of the neck
    const size = lockLength * (0.8 + 0.2 * sin(i * 2.1 + 1)) * mix(0.8, 1.15, i / locks);
    return {
      a: [x + nx * w * 0.95, y + ny * w * 0.95, 0],
      b: [x + nx * w * 0.72, y + ny * w * 0.72 - size * 0.28, th * 0.76],
      c: [x + nx * w * 0.3, y + ny * w * 0.3 - size * 0.72, th * 1.02],
      d: [x + nx * w * 0.12, y + ny * w * 0.12 - size, th * 1.03],
    };
  });

  return (x, y, z0) => {
    const z = abs(z0);
    // neck and chest
    let d = 1e9;
    for (let i = 1; i < rings.length; i++) {
      const [ax, ay, ar, at] = rings[i - 1], [bx, by, br, bt] = rings[i];
      const ex = bx - ax, ey = by - ay, h = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey), 0, 1);
      const w = mix(ar, br, h), th = mix(at, bt, h);
      const r = hypot(x - ax - ex * h, y - ay - ey * h), k = hypot(r / w, z / th);
      d = join(d, (k - 1) * min(w, th) * (k > 1 ? 1 : 0.9), 0.02);
    }
    d = join(d, ellipsoid(x - chest[0], y - chest[1], z, chest[2], chest[3], chest[4]), 0.09);
    // head
    const px = (x - poll[0]) / S, py = (y - poll[1]) / S, u = px * ux + py * uy, v = px * vx + py * vy, w = z / S;
    let h = rod(u, v, w, [0.05, -0.02, 0], [0.33, -0.015, 0], 0.098, 0.052, 1.18);
    h = join(h, ellipsoid(u - 0.105, v + 0.065, w, 0.105, 0.09, 0.075), 0.04); // cheek
    h = join(h, ellipsoid(u - 0.365, v + 0.018, w, 0.062, 0.056, 0.05), 0.045); // muzzle
    h = join(h, ellipsoid(u - 0.35, v + 0.072, w, 0.045, 0.026, 0.034), 0.02); // lower lip
    h = join(h, ellipsoid(u - 0.115, v - 0.052, w - 0.055, 0.052, 0.02, 0.02), 0.03); // brow
    h = join(h, rod(u, v, w, [0.13, 0.035, 0], [0.33, 0.028, 0], 0.03, 0.022), 0.03); // nose ridge
    h = carve(h, ellipsoid(u - 0.215, v - 0.0, w - 0.092, 0.075, 0.03, 0.03), 0.03); // hollow beside the nose
    h = carve(h, rod(u, v, w, [0.29, -0.058, 0.0], [0.42, -0.046, 0.0], 0.006, 0.008, 0.22), 0.012); // mouth
    h = carve(h, ellipsoid(u - 0.398, v - 0.008, w - 0.036, 0.017, 0.011, 0.016), 0.012); // nostril
    h = carve(h, ellipsoid(u - 0.128, v - 0.022, w - 0.083, 0.034, 0.022, 0.02), 0.012); // eye socket
    h = join(h, ellipsoid(u - 0.128, v - 0.021, w - 0.066, 0.021, 0.017, 0.017), 0.004); // eye
    // the line of the jaw against the neck
    h = carve(h, hypot(hypot(u - 0.075, v + 0.07) - 0.115, w - 0.085) - 0.008 - (u > 0.09 || v > 0.0 ? 0.05 * (max(u - 0.09, 0) + max(v, 0)) - 0.012 * smooth(0, 0.05, max(u - 0.09, v)) : 0), 0.02);
    d = join(d, h * S, 0.035);
    // ears
    const e0 = [poll[0] + ear[0], poll[1] + ear[1], 0.044 * S], e1 = [e0[0] + ear[2], e0[1] + ear[3], 0.058 * S];
    let e = rod(x, y, z, e0, e1, 0.042 * S, 0.007 * S);
    e = carve(e, rod(x + 0.02 * S, y, z - 0.012 * S, [e0[0], e0[1] + 0.01, e0[2]], [e1[0], e1[1] - 0.01, e1[2]], 0.022 * S, 0.003), 0.01);
    d = join(d, e, 0.018);
    // mane: overlapping locks falling from the crest to both sides
    let m = 1e9;
    for (let i = 0; i < mane.length; i++) {
      const { a, b, c, d: tip } = mane[i];
      if (hypot(x - b[0], y - b[1]) > lockLength + 0.12) continue;
      const lock = join(join(rod(x, y, z, a, b, 0.026, 0.03), rod(x, y, z, b, c, 0.03, 0.021), 0.012), rod(x, y, z, c, tip, 0.021, 0.004), 0.012);
      m = join(m, lock, 0.004);
    }
    m = join(m, rod(x, y, z, [poll[0] + 0.03, poll[1] + 0.05, 0], [poll[0] - 0.075 * S, poll[1] + 0.03 * S, 0.0], 0.03, 0.012), 0.02); // forelock
    d = join(d, m, 0.008);
    return max(d, -y); // flat where it meets the foot
  };
}

const knight = horse({
  neck: [[0.03, -0.05, 0.235, 0.19], [0.05, 0.1, 0.21, 0.165], [0.085, 0.28, 0.175, 0.135], [0.095, 0.46, 0.15, 0.112], [0.06, 0.62, 0.125, 0.098], [0.0, 0.73, 0.098, 0.088]],
  poll: [-0.005, 0.755], nose: [-0.315, 0.475], chest: [-0.085, 0.13, 0.125, 0.19, 0.14],
  locks: 9, lockLength: 0.23, ear: [0.02, 0.065, -0.005, 0.1],
});

// The Thai horse carries its head high on a long arched neck, chin tucked in.
const ma = horse({
  neck: [[0.0, -0.05, 0.2, 0.17], [0.035, 0.1, 0.165, 0.14], [0.085, 0.3, 0.13, 0.112], [0.085, 0.5, 0.115, 0.098], [0.02, 0.67, 0.1, 0.09], [-0.06, 0.755, 0.082, 0.08]],
  poll: [-0.065, 0.775], nose: [-0.29, 0.46], chest: [-0.06, 0.12, 0.115, 0.17, 0.13],
  locks: 11, lockLength: 0.19, ear: [0.025, 0.06, 0.03, 0.115],
});

// ---------- the bishop's mitre, with a real cut ----------

const mitre = (() => {
  const side = curve([[0.068, 0], [0.105, 0.045], [0.118, 0.1], [0.1, 0.165], [0.06, 0.225], [0.022, 0.262], [0.012, 0.275]]);
  const outline = Array.from({ length: 60 }, (_, i) => side(i / 59));
  return (x, y, z) => {
    const r = hypot(x, z);
    let d = 1e9;
    for (let i = 1; i < outline.length; i++) {
      const [ar, ay] = outline[i - 1], [br, by] = outline[i], t = clamp(((r - ar) * (br - ar) + (y - ay) * (by - ay)) / ((br - ar) ** 2 + (by - ay) ** 2), 0, 1);
      const dx = r - mix(ar, br, t), dy = y - mix(ay, by, t), s = dx * (by - ay) - dy * (br - ar) > 0 ? 1 : -1;
      const l = hypot(dx, dy); if (l < abs(d)) d = s * l;
    }
    if (y < 0) d = max(d, -y);
    d = join(d, hypot(x, y - 0.283, z) - 0.03, 0.008);
    // The cut runs down into the head at an angle, facing the viewer's left.
    const a = -0.6, cx = x * cos(a) - z * sin(a), nx = 0.62, ny = -0.78;
    const across = cx * nx + (y - 0.115) * ny, down = cx * 0.78 + (y - 0.115) * 0.62;
    return carve(d, -join(-(abs(across) - 0.016), down + 0.005, 0.012), 0.014);
  };
})();

// ---------- meshing ----------

function mesh(field, [x0, y0, z0], [x1, y1, z1], step) {
  const nx = Math.ceil((x1 - x0) / step) + 1, ny = Math.ceil((y1 - y0) / step) + 1, nz = Math.ceil((z1 - z0) / step) + 1;
  const at = (i, j, k) => i + nx * (j + ny * k), f = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) f[at(i, j, k)] = field(x0 + i * step, y0 + j * step, z0 + k * step);
  const cell = new Int32Array(f.length).fill(-1), points = [], index = [];
  const gradient = (p) => { const h = step * 0.5; const g = [0, 1, 2].map((a) => { const q = [...p], r = [...p]; q[a] += h; r[a] -= h; return field(...q) - field(...r); }); const l = hypot(...g) || 1; return g.map((v) => v / l); };
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, n = 0;
    const v = []; for (let c = 0; c < 8; c++) v.push(f[at(i + (c & 1), j + (c >> 1 & 1), k + (c >> 2))]);
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) {
      const b = a | bit; if (a & bit || (v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]); n++;
      sx += (a & 1) + (bit === 1 ? t : 0); sy += (a >> 1 & 1) + (bit === 2 ? t : 0); sz += (a >> 2) + (bit === 4 ? t : 0);
    }
    if (!n) continue;
    let p = [x0 + (i + sx / n) * step, y0 + (j + sy / n) * step, z0 + (k + sz / n) * step];
    for (let r = 0; r < 2; r++) { const g = gradient(p), d = clamp(field(...p), -step / 2, step / 2); p = p.map((q, a) => q - g[a] * d); } // settle onto the surface
    cell[at(i, j, k)] = points.length; points.push(p);
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const here = f[at(i, j, k)] < 0;
    for (const [d, u, w] of [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]]]) {
      if (here === f[at(i + d[0], j + d[1], k + d[2])] < 0) continue;
      const c = (a, b) => cell[at(i - u[0] * a - w[0] * b, j - u[1] * a - w[1] * b, k - u[2] * a - w[2] * b)];
      const q = [c(0, 0), c(1, 0), c(1, 1), c(0, 1)]; if (!here) q.reverse();
      index.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    }
  }
  const normals = points.map(gradient);
  // Occlusion: how much closer the surface is than it should be, going out along the normal.
  const light = points.map((p, i) => {
    let shut = 0, weight = 1;
    for (let s = 1; s <= 6; s++) { const h = 0.012 * s * (1 + s * 0.12); shut += weight * max(0, h - field(...p.map((q, a) => q + normals[i][a] * h))) / h; weight *= 0.8; }
    return clamp(1 - shut * 0.42, 0.08, 1);
  });
  return { points, normals, light, index };
}

function pack({ points, normals, light, index }) {
  const n = points.length, low = [0, 1, 2].map((a) => min(...points.map((p) => p[a]))), size = [0, 1, 2].map((a) => max(...points.map((p) => p[a])) - low[a]);
  if (n > 65535) throw new Error('too many vertices');
  const head = Buffer.alloc(32); head.writeUInt32LE(n, 0); head.writeUInt32LE(index.length, 4);
  [...low, ...size].forEach((v, i) => head.writeFloatLE(v, 8 + i * 4));
  const spots = Uint16Array.from(points.flatMap((p) => [...p.map((v, a) => Math.round((v - low[a]) / size[a] * 65535)), 0]));
  const sides = Int8Array.from(normals.flatMap((q, i) => [...q.map((v) => Math.round(v * 127)), Math.round(light[i] * 127)]));
  return Buffer.concat([head, Buffer.from(spots.buffer), Buffer.from(sides.buffer), Buffer.from(Uint16Array.from(index).buffer)]);
}

const [only, coarse = 1] = process.argv.slice(2);
mkdirSync(new URL('../docs/models/', import.meta.url), { recursive: true });
for (const [name, field, low, high, step] of [
  ['knight', knight, [-0.44, -0.02, -0.24], [0.36, 1.0, 0.24], 0.0145],
  ['ma', ma, [-0.42, -0.02, -0.24], [0.32, 1.04, 0.24], 0.0145],
  ['mitre', mitre, [-0.15, -0.02, -0.15], [0.15, 0.33, 0.15], 0.0085],
]) {
  if (only && only !== name) continue;
  const m = mesh(field, low, high, step * coarse), file = pack(m);
  writeFileSync(new URL(`../docs/models/${name}.bin`, import.meta.url), file);
  console.log(name, m.points.length, 'vertices', m.index.length / 3, 'triangles', Math.round(file.length / 1024) + ' KB');
}
