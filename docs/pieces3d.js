// The 3D view: board, highlights and pieces drawn in one WebGL scene, so a piece can never
// slide off its square. The HTML board stays in place, unseen, for the keyboard and screen
// readers; its CSS tilt uses the same numbers as the camera here. Draws only when something
// changes. One unit is one square and the middle of the board is the origin.
import * as T from './vendor/three.js';
import { loadShapes } from './shapes3d.js';

const RAD = Math.PI / 180;
const GROUND = new T.Plane(new T.Vector3(0, 1, 0), 0);
const spot = (i) => i - 3.5; // middle of a column or row
const flat = (geometry, y) => geometry.rotateX(-Math.PI / 2).translate(0, y, 0);

// ---------- things loaded once and shared by every board ----------

async function picture(path) {
  const image = new Image();
  image.src = new URL(path, import.meta.url);
  await image.decode();
  return image;
}

let assets;
function loadAssets() {
  assets ??= (async () => {
    const [shapes, pearl, teak, frame] = await Promise.all([loadShapes(), picture('./textures/pearl.webp'), picture('./textures/teak.webp'), picture('./frame.svg')]);
    return { shapes, pearl, teak, frame };
  })();
  assets.catch(() => { assets = null; }); // a failed download may be tried again
  return assets;
}

function canvasOf(width, height, paint) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  paint(canvas.getContext('2d'));
  return canvas;
}

function textureOf(image) {
  const texture = new T.Texture(image);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

// Grooves get less light and hold a darker, warmer tone, as on a handled piece.
function worn(material, groove) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.groove = { value: new T.Color(groove) };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float ao;\nvarying float vOpen;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOpen = ao;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 groove;\nvarying float vOpen;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(groove, diffuseColor.rgb, smoothstep(0.15, 0.85, vOpen));')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= vOpen;
        reflectedLight.indirectSpecular *= vOpen;
        reflectedLight.directDiffuse *= mix(0.55, 1.0, vOpen);
        reflectedLight.directSpecular *= vOpen;
        #ifdef USE_CLEARCOAT
          clearcoatSpecularIndirect *= vOpen;
          clearcoatSpecularDirect *= vOpen;
        #endif`);
  };
  return material;
}

const pieceMaterials = () => ({
  w: worn(new T.MeshPhysicalMaterial({ color: '#e6c793', roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.2 }), '#5d3415'),
  b: worn(new T.MeshPhysicalMaterial({ color: '#421417', roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.1 }), '#0c0405'),
  gold: worn(new T.MeshStandardMaterial({ color: '#f0bd55', metalness: 1, roughness: 0.26, envMapIntensity: 1.9 }), '#6b3d10'),
});

// ---------- the board ----------

// The gold frame of frame.svg around an opening of 8 x 8: corners once, sides repeated.
function framePicture(image, rim) {
  const unit = 2048 / (8 + 2 * rim), b = Math.round(rim * unit), inner = 2048 - 2 * b;
  const slice = 24, times = Math.max(1, Math.round(inner / b)), step = inner / times;
  return canvasOf(2048, 2048, (g) => {
    for (let turn = 0; turn < 4; turn++) {
      g.setTransform(1, 0, 0, 1, 1024, 1024);
      g.rotate(turn * Math.PI / 2);
      g.translate(-1024, -1024);
      g.drawImage(image, 0, 0, slice, slice, 0, 0, b, b);
      for (let i = 0; i < times; i++) g.drawImage(image, slice, 0, slice, slice, b + i * step, 0, step + 0.5, b);
    }
  });
}

class Board {
  constructor(scene, { pearl, teak, frame }) {
    this.scene = scene;
    this.frame = frame;
    this.surfaces = { chess: textureOf(pearl), makruk: textureOf(teak) };
    this.top = new T.Mesh(flat(new T.PlaneGeometry(8, 8), 0), new T.MeshStandardMaterial({ map: this.surfaces.chess, roughness: 0.36 }));
    this.top.receiveShadow = true;
    // Letters stand only along the left and the near edge.
    const strip = (x, y, w, h) => {
      const g = new T.PlaneGeometry(w, h).translate(x + w / 2 - 4, 4 - y - h / 2, 0), { position, uv } = g.attributes;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, position.getX(i) / 8 + 0.5, position.getY(i) / 8 + 0.5);
      return g;
    };
    this.lettering = new T.Mesh(flat(T.mergeGeometries([strip(0, 0, 0.35, 7.65), strip(0, 7.65, 8, 0.35)]), 0.004), new T.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false }));
    this.lettering.renderOrder = 2;
    this.lettering.visible = false;
    this.marks = new T.Group();
    this.arrow = new T.Group();
    scene.add(this.top, this.lettering, this.marks, this.arrow);

    const paint = (color, opacity) => new T.MeshStandardMaterial({ color, opacity, roughness: 0.6, transparent: true, depthWrite: false });
    const tile = flat(new T.PlaneGeometry(0.985, 0.985), 0.002);
    this.kinds = {
      last: [tile, paint('#f0b93c', 0.62)],
      selected: [tile, paint('#ffab1a', 0.85)],
      check: [tile, paint('#e2341a', 0.85)],
      target: [flat(new T.CircleGeometry(0.15, 32), 0.003), paint('#2b0f14', 0.68)],
      capture: [flat(new T.RingGeometry(0.4, 0.465, 48), 0.003), paint('#d92f16', 0.95)],
    };
    this.arrowPaint = [paint('#e8b950', 1), paint('#3a1216', 0.95)];
  }

  /** Border of `rim` squares and a body `deep` squares thick. */
  build(rim, deep) {
    if (this.rim === rim) return;
    this.rim = rim;
    this.body?.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); });
    if (this.body) this.scene.remove(this.body);
    const side = 8 + 2 * rim;
    const lacquer = new T.MeshPhysicalMaterial({ color: '#3d1216', roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.15 });
    const gold = new T.MeshStandardMaterial({ color: '#e5b04c', metalness: 1, roughness: 0.3, envMapIntensity: 1.6 });
    const block = new T.Mesh(new T.RoundedBoxGeometry(side + 0.04, deep, side + 0.04, 3, 0.05).translate(0, -deep / 2 - 0.012, 0), lacquer);
    const border = new T.Mesh(flat(new T.PlaneGeometry(side, side), -0.006), new T.MeshStandardMaterial({ map: textureOf(framePicture(this.frame, rim)), roughness: 0.34 }));
    border.receiveShadow = true;
    const band = new T.Mesh(new T.RoundedBoxGeometry(side + 0.07, 0.035, side + 0.07, 2, 0.015).translate(0, -deep * 0.62, 0), gold);
    this.body = new T.Group().add(block, border, band);
    this.scene.add(this.body);
  }

  /** labels: { files, ranks } from the viewer's left and from the top; size in squares. */
  letter({ files, ranks }, dark, size) {
    const old = this.lettering.material.map;
    const canvas = canvasOf(1024, 1024, (g) => {
      g.scale(128, 128);
      g.font = `700 ${size}px Anuphan, "Noto Sans Thai", sans-serif`;
      const ink = (col, row) => { g.fillStyle = dark ? '#3f1d0c' : (col + row) % 2 ? '#f6efe2' : '#2c5b5a'; };
      ranks.forEach((text, row) => { ink(0, row); g.textAlign = 'left'; g.textBaseline = 'top'; g.fillText(text, 0.055, row + 0.06); });
      files.forEach((text, col) => { ink(col, 7); g.textAlign = 'right'; g.textBaseline = 'alphabetic'; g.fillText(text, col + 0.945, 7.935); });
    });
    this.lettering.material.map = textureOf(canvas);
    this.lettering.material.needsUpdate = true;
    this.lettering.visible = true;
    old?.dispose();
  }

  /** marks: [{ kind: last|selected|check|target|capture, col, row }] */
  mark(marks) {
    this.marks.clear();
    for (const { kind, col, row } of marks) {
      const mesh = new T.Mesh(...this.kinds[kind]);
      mesh.position.set(spot(col), 0, spot(row));
      mesh.receiveShadow = true;
      mesh.renderOrder = 1;
      this.marks.add(mesh);
    }
  }

  point(outline) {
    for (const mesh of this.arrow.children) mesh.geometry.dispose();
    this.arrow.clear();
    if (!outline) return;
    const points = outline.map(([x, y]) => new T.Vector2(x - 4, 4 - y));
    const edges = points.map((p, i) => [points.at(i - 1), p]);
    // A golden rim: the same outline with every corner moved out by a fixed distance.
    const wide = points.map((p, i) => {
      const normal = ([a, b]) => new T.Vector2(b.y - a.y, a.x - b.x).normalize();
      const n1 = normal(edges[i]), n2 = normal(edges[(i + 1) % points.length]);
      const out = n1.clone().add(n2).normalize();
      const sign = Math.sign(T.ShapeUtils.area(points)) || 1;
      return p.clone().addScaledVector(out, sign * Math.min(0.07, 0.028 / Math.max(0.3, out.dot(n1))));
    });
    [wide, points].forEach((shape, i) => {
      const mesh = new T.Mesh(flat(new T.ShapeGeometry(new T.Shape(shape)), 0.006 + i * 0.002), this.arrowPaint[i]);
      mesh.renderOrder = 3 + i;
      mesh.receiveShadow = true;
      this.arrow.add(mesh);
    });
  }
}

// ---------- scene ----------

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2);
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export class Pieces3D {
  /** Loads what the scene needs, then builds it. Rejects when WebGL is not available. */
  static async create(options) {
    return new Pieces3D(options, await loadAssets());
  }

  /**
   * board     the tilted element; its content box is the 8x8 grid
   * tilt/turn degrees, distance in px: functions returning the values used in the CSS transform
   * rim       width of the frame in squares; taken from the element's border when left out
   * deep      thickness of the board in squares
   * span      canvas size relative to the board element, [width, height]
   * scale     piece size, [width, height]
   * nudge     how far pieces stand in front of the middle of their square
   */
  constructor({ board, tilt, turn = () => 0, distance, rim, deep = 0.36, span, scale = [1, 1], nudge = 0, moveMs = 260 }, loaded) {
    Object.assign(this, { board, tilt, turn, distance, rim, deep, span, scale, nudge, moveMs, shapes: loaded.shapes, pieces: [], held: null, frame: 0 });
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
    renderer.toneMapping = T.NeutralToneMapping;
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
    // High above the far left: shadows are short and stay by the foot of the piece.
    const key = new T.DirectionalLight('#fff0da', 2.6);
    key.position.set(-5, 10, -1.2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 4;
    key.shadow.normalBias = 0.015;
    Object.assign(key.shadow.camera, { left: -5.2, right: 5.2, top: 5.2, bottom: -5.2, near: 1, far: 20 });
    const fill = new T.DirectionalLight('#ffd9c0', 0.35);
    fill.position.set(3, 4, 8);
    this.scene.add(key, fill);
    this.materials = pieceMaterials();
    this.surface = new Board(this.scene, loaded);
    // Soft darkening where a foot meets the board.
    this.contact = [flat(new T.PlaneGeometry(1, 1), 0.005), new T.MeshBasicMaterial({
      map: textureOf(canvasOf(128, 128, (g) => {
        const shade = g.createRadialGradient(64, 64, 0, 64, 64, 64);
        for (const [stop, alpha] of [[0, 0.7], [0.66, 0.62], [0.76, 0.26], [0.88, 0.07], [1, 0]]) shade.addColorStop(stop, `rgb(20 6 8 / ${alpha})`);
        g.fillStyle = shade;
        g.fillRect(0, 0, 128, 128);
      })), transparent: true, depthWrite: false, toneMapped: false,
    })];
    this.reflections();
    // Phones drop the graphics context in the background; three.js restores everything but this.
    this.canvas.addEventListener('webglcontextrestored', () => { this.reflections(); this.redraw(); });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(board);
    this.resize();
    // Labels are painted with the page's own font, which may still be on its way.
    document.fonts?.load('700 16px Anuphan', '1aก').then(() => { this.relabel(); this.redraw(); }, () => {});
  }

  reflections() {
    const generator = new T.PMREMGenerator(this.renderer);
    this.scene.environment = generator.fromScene(new T.RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.34;
    generator.dispose();
  }

  resize() {
    const { board, camera, canvas } = this;
    const size = board.offsetWidth;
    if (!size) return;
    const [w, h] = this.span.map((k) => Math.round(size * k));
    // As sharp as the screen, up to about four million pixels.
    this.renderer.setPixelRatio(Math.min(3, devicePixelRatio, Math.sqrt(4.4e6 / (w * h))));
    this.renderer.setSize(w, h);
    canvas.style.left = `${board.offsetLeft + size / 2 - w / 2}px`;
    canvas.style.top = `${board.offsetTop + size / 2 - h / 2}px`;
    const square = board.clientWidth / 8;
    this.square = square;
    this.surface.build(this.rim ?? board.clientLeft / square, this.deep);
    this.relabel();
    const away = this.distance();
    camera.fov = 2 * Math.atan(h / 2 / away) / RAD;
    camera.aspect = w / h;
    camera.near = 1;
    camera.far = 300;
    // Inverse of the CSS rotation, so that lights and reflections stay fixed to the board.
    camera.quaternion.setFromEuler(new T.Euler((90 - this.tilt()) * RAD, -this.turn() * RAD, 0)).invert();
    camera.position.set(0, 0, away / square).applyQuaternion(camera.quaternion);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.redraw();
  }

  relabel() {
    if (!this.labels) return;
    this.surface.letter(this.labels, this.variant === 'makruk', Math.min(0.24, Math.max(10.5 / this.square, 0.155)));
  }

  /** variant: chess or makruk; labels: { files, ranks } as strings from the viewer's left and from the top. */
  dress(variant, labels) {
    this.variant = variant;
    this.labels = labels;
    this.surface.top.material.map = this.surface.surfaces[variant];
    this.relabel();
    this.redraw();
  }

  /** Highlighted squares: [{ kind, col, row }]. */
  mark(marks) {
    this.surface.mark(marks);
    this.redraw();
  }

  /** An arrow lying on the board: the corners of its outline in a board of 8 x 8, or null for none. */
  point(outline) {
    this.surface.point(outline);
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
      const goal = { x: spot(want.col), z: spot(want.row) + this.nudge, y: want.sq === raised ? 0.1 : 0, scale: 1 };
      this.animate(p, goal, instant ? 0 : this.moveMs, 0, now, jump);
    }
    this.redraw();
  }

  add({ sq, color, type, col, row }) {
    const { body, gold } = this.shapes[type];
    const group = new T.Group();
    const [width, height] = this.scale;
    const figure = new T.Group();
    for (const [geometry, material] of [[body, this.materials[color]], [gold, this.materials.gold]]) {
      if (!geometry) continue;
      const mesh = new T.Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.scale.set(width, height, width);
      figure.add(mesh);
    }
    const contact = new T.Mesh(...this.contact);
    body.boundingBox ?? body.computeBoundingBox();
    const { min, max } = body.boundingBox;
    contact.scale.set((max.x - min.x) * width * 1.42, 1, (max.z - min.z) * width * 1.42);
    contact.renderOrder = 5;
    group.add(contact, figure);
    group.position.set(spot(col), 0, spot(row) + this.nudge);
    this.scene.add(group);
    const piece = { sq, color, type, group, figure, contact, goal: null, from: null, leaving: false };
    figure.userData.piece = piece;
    return piece;
  }

  animate(p, goal, ms, delay, now, jump = 0) {
    const { x, z } = p.group.position;
    const { y } = p.figure.position;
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
      const { from, goal, group, figure } = p;
      const t = from.ms ? Math.min(1, Math.max(0, (now - from.start) / from.ms)) : 1;
      const k = ease(t);
      const mix = (key) => from[key] + (goal[key] - from[key]) * k;
      group.position.set(mix('x'), 0, mix('z'));
      figure.position.y = mix('y') + from.jump * 4 * t * (1 - t);
      group.scale.setScalar(mix('scale'));
      if (t < 1) busy = true;
      else p.from = null;
    }
    this.pieces = this.pieces.filter((p) => {
      if (!p.leaving || p.from) return true;
      this.scene.remove(p.group);
      return false;
    });
    for (const p of this.pieces) p.contact.visible = p.figure.position.y < 0.02 && !p.leaving;
    this.renderer.render(this.scene, this.camera);
    if (busy) this.redraw();
  }

  // ---------- pointer ----------

  aim(clientX, clientY) {
    const box = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new T.Vector2((clientX - box.left) / box.width * 2 - 1, 1 - (clientY - box.top) / box.height * 2), this.camera);
    return this.ray.ray.intersectPlane(GROUND, new T.Vector3());
  }

  /** Square of the piece drawn under the pointer, which may stand in front of another square. */
  pick(clientX, clientY) {
    this.aim(clientX, clientY);
    const standing = this.pieces.filter((p) => !p.leaving && p !== this.held).map((p) => p.figure);
    return this.ray.intersectObjects(standing)[0]?.object.parent.userData.piece.sq ?? null;
  }

  /** Column and row of the square under the pointer, or null outside the board. */
  ground(clientX, clientY) {
    const hit = this.aim(clientX, clientY);
    if (!hit || Math.max(Math.abs(hit.x), Math.abs(hit.z)) >= 4) return null;
    return [Math.floor(hit.x + 4), Math.floor(hit.z + 4)];
  }

  /** Carry the piece from `sq` so that its foot stays under the pointer. */
  hold(sq, clientX, clientY) {
    this.held ??= this.pieces.find((p) => p.sq === sq && !p.leaving) ?? null;
    const hit = this.aim(clientX, clientY);
    if (!this.held || !hit) return;
    const edge = (v) => Math.max(-4.5, Math.min(4.5, v));
    this.held.group.position.set(edge(hit.x), 0, edge(hit.z));
    this.held.figure.position.y = 0.18;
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
