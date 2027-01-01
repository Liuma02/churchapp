// From "Scripture reveal animation v3". Changes made for Production Studio are marked STUDIO.
// The 3D Bible. The whole pose is a function of one clock (0 = below the frame,
// TOP = lying open), so opening, closing, pausing and reversing are always smooth.
import * as THREE from 'three'; // STUDIO: the application's own copy
import { frontMask, spineMask, colourMap, surfaceMap, reliefMap, pageSheet, radial, canvas } from './cover.js';

const W = 1; // page width; every size below is relative to it
const H = 1.45;
const T = 0.24; // thickness of the page block
const TH = 0.024; // cover board
const OVER = 0.045; // how far the cover stands out past the pages
const N = 84; // leaves
const SPLIT = 48; // leaves left on the right-hand side when the cover has opened
const FLUTTER = 11; // leaves that then turn over by themselves
const ROWS = 7; // points down the height of a leaf, so paper can twist and lift
const CORNER = 0.035; // rounded page corners
const LAST = 0.963; // a leaf's points crowd at the spine, where it bends, and at the corners
const AT = [...Array.from({ length: 25 }, (_, k) => LAST * Math.pow(k / 24, 1.6)), 0.976, 0.987, 0.995, 1];
const M = AT.length - 1; // segments along a leaf
const HALF_Y = AT.map((t) => {
  const c = Math.max(0, (t - (1 - CORNER)) / CORNER);
  return H / 2 - CORNER * (1 - Math.sqrt(Math.max(0, 1 - c * c)));
});
// Height of the open page block across a page: a steep climb out of the gutter,
// a soft crown, then a long fall to the edge.
const crown = (t) => (1 - Math.exp(-t / 0.055)) * (0.45 + 0.95 * Math.exp(-(((t - 0.2) / 0.33) ** 2)));
const CROWN = AT.map(crown);
const SLOPE = AT.map((t) => (crown(t + 0.001) - crown(Math.max(0, t - 0.001))) / (t < 0.001 ? 0.001 + t : 0.002));
const OPEN_ANGLE = (168 * Math.PI) / 180;
const GOLD = '#e2b55a';
const PALE_GILT = new THREE.Color('#d2b782');

export const TOP = 4.4;
const RISE = 1.3;
const COVER_AT = 1.4;
const COVER_FOR = 1.8;

const clamp = (v) => Math.min(1, Math.max(0, v));
const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const span = (t, start, length) => ease(clamp((t - start) / length));
const mix = (a, b, t) => a + (b - a) * t;

export class Book {
  constructor(canvasEl, psalms, antialias = true) { // STUDIO: antialias is off in Light quality
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas: canvasEl, alpha: true, antialias, powerPreference: 'high-performance' }));
    r.setClearColor(0, 0);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.12;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(24, 1, 7, 17);
    this.camera.position.z = 11.5;
    this.size = 1;
    this.glow = 0.6;
    this.time = 0;
    this.idle = 0;
    this.turns = []; // extra leaves turned while open: {p, to}
    this.sheet = this.texture(pageSheet(psalms), true);
    this.lights();
    this.build(); // STUDIO: the caller sets the cover
  }

  texture(c, colour) {
    const t = new THREE.CanvasTexture(c);
    if (colour) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }

  lights() {
    // A dark room with a few soft panels gives the gold something to reflect.
    const room = new THREE.Scene();
    room.background = new THREE.Color('#2b2622');
    const panel = (x, y, z, w, h, colour, power) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(power), side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
    panel(-5, 5, 6, 6, 4, '#fff1d6', 7);
    panel(6, 2, 4, 2, 7, '#ffe2b0', 5);
    panel(0, 7, 1, 9, 2, '#ffffff', 5);
    panel(1, -1, 9, 5, 1.2, '#fff4df', 3.5);
    panel(-7, -2, 1, 2, 5, '#a9c4ff', 2);
    panel(0, -6, 4, 7, 2, '#ffd9a0', 4);
    panel(0, -5, -7, 10, 3.5, '#ffd693', 6);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(room, 0.03).texture;
    this.scene.environmentIntensity = 0.85;
    pm.dispose();

    const key = (this.key = new THREE.DirectionalLight('#fff0d8', 2.1));
    key.position.set(-2.6, 3.6, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const s = key.shadow.camera;
    s.left = s.bottom = -2.2;
    s.right = s.top = 2.2;
    s.near = 1;
    s.far = 14;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.012;
    key.shadow.radius = 4;
    this.scene.add(key, key.target);
    this.glint = new THREE.PointLight('#ffe9bd', 0, 6, 1.6);
    this.warm = new THREE.PointLight('#ffcf80', 0, 5, 1.6);
  }

  build() {
    this.root = new THREE.Group(); // place, rise and tilt
    this.body = new THREE.Group(); // keeps the book centred while it opens
    this.root.add(this.body);
    this.scene.add(this.root, this.glint, this.warm);

    const flat = (stops, w, h, z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: this.texture(radial(stops), true), transparent: true, depthWrite: false, toneMapped: false }));
      m.position.z = z;
      this.scene.add(m);
      return m;
    };
    this.halo = flat([[0, 'rgba(255,214,130,.95)'], [0.35, 'rgba(255,190,90,.4)'], [0.7, 'rgba(255,175,70,.09)'], [1, 'rgba(255,170,60,0)']], 1, 1, -1.2);
    this.shade = flat([[0, 'rgba(0,0,0,.75)'], [0.5, 'rgba(0,0,0,.4)'], [1, 'rgba(0,0,0,0)']], 1, 1, -0.9);
    this.shade.renderOrder = -2;
    this.halo.renderOrder = -1;

    // cover
    this.front = frontMask(1000, 1450);
    this.spineArt = spineMask(240, 1450);
    const blank = canvas(250, 362);
    this.blank = blank;
    const cover = (mask) => new THREE.MeshStandardMaterial({ metalness: 1, roughness: 1, roughnessMap: this.texture(surfaceMap(mask)), metalnessMap: null, bumpMap: this.texture(reliefMap(mask)), bumpScale: 1.4 });
    this.mat = { front: cover(this.front), spine: cover(this.spineArt), back: cover(blank) };
    for (const m of Object.values(this.mat)) m.metalnessMap = m.roughnessMap;
    this.mat.spine.side = THREE.DoubleSide;
    this.lining = new THREE.MeshStandardMaterial({ roughness: 0.95, envMapIntensity: 0.5, side: THREE.DoubleSide });
    this.lining.bumpMap = this.texture(reliefMap(blank));
    this.lining.bumpMap.wrapS = this.lining.bumpMap.wrapT = 1000; // repeat (three.js constant)
    this.lining.bumpScale = 1.4;
    this.lining.roughness = 0.8;
    this.lining.envMapIntensity = 0.35;

    const board = this.boardShape();
    const shape = this.outline(0.022);
    this.frontHinge = new THREE.Group();
    const inside = new THREE.Mesh(new THREE.ShapeGeometry(shape), this.lining);
    inside.position.z = -0.0008;
    this.frontHinge.add(new THREE.Mesh(board, this.mat.front), inside);
    const back = new THREE.Mesh(board, this.mat.back);
    back.position.z = -TH;
    const backInside = new THREE.Mesh(inside.geometry, this.lining);
    backInside.position.z = 0.0008;
    this.body.add(this.frontHinge, back, backInside);

    this.buildSpine();
    this.buildLeaves();
    this.root.traverse((o) => {
      if (o.isMesh) o.castShadow = o.receiveShadow = true;
    });
    this.edges.receiveShadow = false;
  }

  outline(r) {
    const w = W + OVER;
    const h = H / 2 + OVER;
    const s = new THREE.Shape();
    s.moveTo(0, -h);
    s.lineTo(w - r, -h);
    s.quadraticCurveTo(w, -h, w, -h + r);
    s.lineTo(w, h - r);
    s.quadraticCurveTo(w, h, w - r, h);
    s.lineTo(0, h);
    s.closePath();
    return s;
  }

  boardShape() {
    const b = 0.006;
    const g = new THREE.ExtrudeGeometry(this.outline(0.03), { depth: TH - 2 * b, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 3, curveSegments: 6 });
    g.translate(0, 0, b);
    const p = g.attributes.position;
    const uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / (W + OVER), p.getY(i) / (H + 2 * OVER) + 0.5);
    return g;
  }

  buildSpine() {
    this.K = 14;
    const n = (this.K + 1) * 4;
    const g = (this.spineGeo = new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const uv = new Float32Array(n * 2);
    const index = [];
    const inner = [];
    for (let k = 0; k <= this.K; k++) {
      for (let j = 0; j < 4; j++) uv.set([k / this.K, j < 2 ? j : 0.004], (k * 4 + j) * 2); // plain leather inside
      if (k === this.K) break;
      const a = k * 4;
      const b = a + 4;
      index.push(a, b, b + 1, a, b + 1, a + 1); // outside
      inner.push(a + 2, b + 3, b + 2, a + 2, a + 3, b + 3); // inside
      inner.push(a, a + 2, b + 2, a, b + 2, b, a + 1, b + 1, b + 3, a + 1, b + 3, a + 3); // ends
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex([...index, ...inner]);
    g.addGroup(0, index.length, 0);
    g.addGroup(index.length, inner.length, 1);
    const m = new THREE.Mesh(g, [this.mat.spine, this.lining]);
    m.frustumCulled = false;
    this.body.add(m);
  }

  buildLeaves() {
    const K = M + 1;
    const face = K * ROWS;
    const per = face * 2 + K * 4 + ROWS * 2;
    const count = per * N;
    const g = (this.leafGeo = new THREE.BufferGeometry());
    this.pos = new Float32Array(count * 3);
    this.nor = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const col = new Float32Array(count * 3);
    const pages = [];
    const edges = [];
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const paint = (v, r, gr, b) => col.set([r, gr, b], v * 3);
    this.leafInfo = [];
    let start = 0;
    for (let i = 0; i < N; i++) {
      const o = i * per;
      const bot = o + face;
      const head = bot + face;
      const tail = head + K * 2;
      const fore = tail + K * 2;
      const pair = ((N - i + 1) % 2) * 2;
      const shade = 0.5 + 0.5 * rnd();
      const tone = 0.955 + 0.045 * rnd(); // no two sheets are quite the same white
      for (let k = 0; k <= M; k++) {
        for (let j = 0; j < ROWS; j++) {
          const a = k * ROWS + j;
          this.leafUv(uv, o + a, i === N - 1 ? -1 : pair, k, j);
          this.leafUv(uv, bot + a, pair + 1, k, j);
          paint(o + a, tone, tone, tone * 0.99);
          paint(bot + a, tone, tone, tone * 0.99);
          if (k < M && j < ROWS - 1) {
            const n = a + ROWS;
            pages.push(o + a + 1, o + n + 1, o + n, o + a + 1, o + n, o + a);
            pages.push(bot + a + 1, bot + n, bot + n + 1, bot + a + 1, bot + a, bot + n);
          }
        }
        const q = k * 2;
        for (const e of [head, tail]) for (const j of [0, 1]) paint(e + q + j, shade, shade, shade);
        if (k === M) break;
        // head and tail strips hold (top, bottom) pairs
        edges.push(head + q + 1, head + q + 2, head + q + 3, head + q + 1, head + q, head + q + 2);
        edges.push(tail + q + 1, tail + q + 3, tail + q + 2, tail + q + 1, tail + q + 2, tail + q);
      }
      for (let j = 0; j < ROWS; j++) {
        const q = fore + j * 2;
        paint(q, shade, shade, shade);
        paint(q + 1, shade, shade, shade);
        if (j < ROWS - 1) edges.push(q + 2, q + 3, q + 1, q + 2, q + 1, q);
      }
      this.leafInfo.push({ tone, jit: rnd() - 0.5, twist: 0.1 + 0.16 * rnd(), curl: 0.75 + 0.4 * rnd(), start: 0, key: '' });
    }
    // Leaves let go at uneven moments, in ones and twos, the way a thumb releases them.
    for (let i = SPLIT - 1; i >= SPLIT - FLUTTER; i--) {
      this.leafInfo[i].start = start;
      start += 0.03 + 0.15 * rnd() ** 1.4;
    }
    for (let i = SPLIT - FLUTTER; i < SPLIT; i++) this.leafInfo[i].start *= 0.92 / start;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(pages);
    const paper = (this.paper = new THREE.MeshStandardMaterial({ map: this.sheet, roughness: 0.94, envMapIntensity: 0.42, vertexColors: true }));
    const gilt = (this.gilt = new THREE.MeshStandardMaterial({ color: '#e0ad4e', metalness: 0.6, roughness: 0.45, vertexColors: true }));
    // Edges skip received shadows: on faces this thin they only make noise.
    const e = new THREE.BufferGeometry();
    for (const n of ['position', 'normal', 'color']) e.setAttribute(n, g.attributes[n]);
    e.setIndex(edges);
    this.leaves = new THREE.Mesh(g, paper);
    this.edges = new THREE.Mesh(e, gilt);
    this.leaves.frustumCulled = this.edges.frustumCulled = false;
    this.body.add(this.leaves, this.edges);
    this.per = per;
    this.X = Array.from({ length: ROWS }, () => new Float32Array(K));
    this.Z = Array.from({ length: ROWS }, () => new Float32Array(K));
    this.pa = new Float32Array(K);
    // How long each leaf must be for the open fore-edge to line up on either side.
    for (let i = 0; i < N; i++) {
      const f = this.leafInfo[i];
      const reach = (side) => {
        const [h, r] = this.stack(i, side);
        let run = 0;
        for (let k = 1; k <= M; k++) run += Math.cos((this.lie(h, r, k, 0, side) + this.lie(h, r, k - 1, 0, side)) / 2) * (AT[k] - AT[k - 1]);
        // Sections of five leaves step back together, as sewn gatherings do.
        const c = r > 0.86 ? r : Math.round(r * 7) / 7;
        return (W + h - 0.05 * c ** 1.5 + 0.02 * Math.sin(c * 40 + side) * c * (1 - c)) / run;
      };
      f.right = reach(0);
      f.left = reach(1);
    }
  }

  gildSheet(i, amount) {
    const col = this.leafGeo.attributes.color;
    const face = (M + 1) * ROWS;
    for (let k = M - 4; k <= M; k++) {
      const a = k === M - 4 ? 0 : amount;
      for (let j = 0; j < ROWS; j++) {
        for (const side of [0, face]) {
          const v = i * this.per + side + k * ROWS + j;
          const tone = this.leafInfo[i].tone;
          col.setXYZ(v, tone * mix(1, 0.86, a), tone * mix(1, 0.62, a), tone * mix(0.99, 0.26, a));
        }
      }
    }
    col.needsUpdate = true;
  }

  // A leaf's height above the cover it lies on, and its place in that pile (1 = on top).
  stack(i, side) {
    const rest = SPLIT - FLUTTER;
    const s = 0.01 + 0.98 * (i / N);
    return side ? [(1 - s) * T, Math.min(1, (N - 1 - i) / (N - 1 - rest))] : [s * T, Math.min(1, i / (rest - 1))];
  }

  // Slope of a leaf lying in the open book at point k; `row` runs -1 (head) to 1 (tail).
  lie(h, r, k, row, side) {
    const t = AT[k];
    const wave = 0.05 * Math.min(1, r * 3) * t * Math.sin(t * 6.5 + (side ? 0.6 : 2.4) + row * 0.7);
    const loose = Math.pow(r, 14) * t * t * (0.1 + 0.09 * (side ? -row : row) + 0.07 * row * row);
    return Math.atan(h * SLOPE[k]) + wave + loose;
  }

  leafUv(uv, v, page, k, j) {
    if (page < 0) return uv.set([0.25, 0.992], v * 2); // blank first leaf
    const t = AT[k];
    const recto = page % 2 === 0;
    const u = recto ? t : 1 - t;
    const y = 0.5 + (0.5 - j / (ROWS - 1)) * ((2 * HALF_Y[k]) / H);
    uv.set([(page % 2) * 0.5 + 0.0015 + u * 0.497, (page > 1 ? 0 : 0.5) + 0.0015 + y * 0.497], v * 2);
  }

  setCover(leather, gold = GOLD) {
    this.lining.color.set(leather).multiplyScalar(0.72);
    for (const [name, mask] of [['front', this.front], ['spine', this.spineArt], ['back', this.blank]]) {
      const m = this.mat[name];
      m.map?.dispose();
      m.map = this.texture(colourMap(mask, leather, gold), true);
      m.needsUpdate = true;
    }
  }

  resize(w, h, ratio) {
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.vw = w;
    this.vh = h;
    this.place();
  }

  // Slides the picture so the book sits in the banner, at the left, without being seen at a skewed angle.
  place() {
    const unit = this.vh / 4.888; // pixels per page width
    this.camera.aspect = this.vw / this.vh;
    const cx = this.vh * (16 / 9) * 0.05 + 1.17 * unit * this.size;
    const cy = this.vh * (1 - this.band * 0.50625); // the open book's middle sits on the middle of the banner. STUDIO: of any height
    this.camera.setViewOffset(this.vw, this.vh, this.vw / 2 - cx, this.vh / 2 - cy, this.vw, this.vh);
    this.below = (this.vh - cy) / unit + 1.0 * this.size;
  }

  turn(step) {
    if (this.time < TOP) return;
    if (step > 0) {
      const settled = this.turns.filter((t) => t.p === 1 && t.to === 1);
      if (this.turns.length > 11 && settled.length > 2) this.turns.splice(0, 2);
      const waiting = this.turns.find((t) => t.to === 0);
      if (waiting) waiting.to = 1;
      else this.turns.push({ p: 0, to: 1 });
    } else {
      const last = this.turns.findLast((t) => t.to === 1);
      if (last) last.to = 0;
    }
  }

  // STUDIO: whether a page is still in the air
  get turning() {
    return this.turns.some((t) => t.p !== t.to);
  }

  // STUDIO: browsers allow only a few 3D pictures at once, so this one is given back at once
  dispose() {
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  // Moves page turns and the resting drift along. The caller moves `time`.
  advance(dt) {
    this.idle += dt;
    for (const t of this.turns) t.p = clamp(t.p + (t.to ? dt : -dt) / 1.15);
    while (this.turns.length && this.turns.at(-1).to === 0 && this.turns.at(-1).p === 0) this.turns.pop();
    if (this.time < COVER_AT) this.turns.length = 0;
  }

  render() {
    const t = this.time;
    const open = span(t, COVER_AT, COVER_FOR);
    const rise = 1 - Math.pow(1 - clamp(t / RISE), 3);
    const rest = clamp((t - TOP + 0.6) / 0.6);
    const key = t + '|' + this.turns.map((q) => q.p).join();
    if (key !== this.key0) {
      this.shapeBook(t, open);
      this.key0 = key;
    }
    const s = this.size;
    const drift = Math.sin(this.idle * 0.9) * rest;
    this.body.position.x = mix(-W / 2, T / 2, open);
    this.body.position.z = -T * 0.4;
    this.root.scale.setScalar(s);
    this.root.position.y = -(1 - rise) * this.below * 1.25 + drift * 0.012 * s;
    this.root.rotation.set(mix(-0.3, -0.56, open) + drift * 0.008, mix(mix(1.5, 0.42, rise), -(Math.PI - OPEN_ANGLE) / 2 + Math.sin(this.idle * 0.6) * 0.02 * rest, open), mix((1 - rise) * -0.12, 0, open));

    const y = this.root.position.y;
    const light = open * this.glow;
    this.halo.position.set(0, y + 0.05, -1.2);
    this.halo.scale.set(4.1 * s, 3.3 * s, 1);
    this.halo.material.opacity = light * 1.1 + rise * this.glow * 0.14;
    this.halo.visible = this.glow > 0.01;
    this.shade.position.set(0.02, y - 0.1 * s, -0.9);
    this.shade.scale.set(mix(1.7, 3.0, open) * s, 2.1 * s, 1);
    this.shade.material.opacity = mix(0.55, 0.3, open) * rise;
    this.warm.position.set(0, y + 0.5, 2.6 * s);
    this.warm.intensity = light * 0.3;
    // a gleam that crosses the gold while the book is still closed
    const g = clamp((t - 0.55) / 1.3);
    this.glint.position.set(mix(-1.3, 1.5, g) * s, y + mix(0.9, -0.2, g) * s, 0.9 * s);
    this.glint.intensity = Math.sin(g * Math.PI) * 1.6;
    // Once open, the light drops lower and rakes across the paper, so its curves show.
    this.key.position.set(mix(-2.6, -4.6, open), mix(3.6, 3.4, open), mix(5, 3.1, open));
    this.key.shadow.intensity = mix(1, 0.72, open);
    this.key.shadow.radius = mix(4, 7, open);
    this.key.intensity = mix(2.1, 2.3, open);
    this.gilt.color.set('#e0ad4e').lerp(PALE_GILT, open);
    this.paper.envMapIntensity = mix(0.42, 0.27, open);
    this.renderer.render(this.scene, this.camera);
  }

  shapeBook(t, open) {
    const A = OPEN_ANGLE;
    const alpha = A * open; // cover angle
    const phi = alpha / 2; // spine angle
    const sp = Math.sin(phi);
    const cp = Math.cos(phi);
    const bulge = 0.05 * (1 - open);
    this.frontHinge.position.set(-T * sp, 0, T * cp);
    this.frontHinge.rotation.y = -alpha;

    // leather over the spine
    const P = this.spineGeo.attributes.position;
    const Q = this.spineGeo.attributes.normal;
    const h = H / 2 + OVER - 0.006 * open;
    for (let k = 0; k <= this.K; k++) {
      const f = k / this.K;
      const d = -TH + f * (T + 2 * TH);
      const b = bulge * Math.sin(Math.PI * f);
      const slope = (bulge * Math.PI * Math.cos(Math.PI * f)) / (T + 2 * TH);
      const len = Math.hypot(1, slope);
      const nx = (-cp + sp * slope) / len;
      const nz = (-sp - cp * slope) / len;
      for (let j = 0; j < 4; j++) {
        const out = j < 2 ? b + TH * 0.8 : b;
        P.setXYZ(k * 4 + j, -sp * d - cp * out, j % 2 ? h : -h, cp * d - sp * out);
        Q.setXYZ(k * 4 + j, j < 2 ? nx : -nx, 0, j < 2 ? nz : -nz);
      }
    }
    P.needsUpdate = Q.needsUpdate = true;

    const firstExtra = SPLIT - FLUTTER - 1;
    for (let i = 0; i < N; i++) {
      let e = 0;
      let raw = 0; // 0..1 progress of a leaf in the air, for its curl
      let curl = 0;
      if (i >= SPLIT) {
        const lag = 0.03 + 0.5 * ((N - 1 - i) / (N - SPLIT));
        raw = clamp((t - COVER_AT - lag) / COVER_FOR);
        e = ease(raw);
        curl = 0.25 + 0.35 * (1 - (i - SPLIT) / (N - SPLIT));
      } else if (i > firstExtra) {
        raw = clamp((t - 2.2 - this.leafInfo[i].start) / 1.25);
        e = ease(raw);
        curl = this.leafInfo[i].curl;
      } else {
        const x = this.turns[firstExtra - i];
        if (x) {
          raw = Math.min(x.p, clamp((t - 2.9) / 1.3));
          e = ease(raw);
          curl = this.leafInfo[i].curl;
        }
      }
      const info = this.leafInfo[i];
      const same = open + '|' + raw;
      if (same === info.key) continue;
      info.key = same;
      this.shapeLeaf(i, e, raw, phi, sp, cp, bulge, i < SPLIT ? Math.sin(raw * Math.PI * 2) * curl : -(Math.sin(raw * Math.PI) ** 2) * curl * 0.8 * ((N - 1 - i) / (N - SPLIT)), open); // the first pages stay tucked against the cover
    }
    this.leafGeo.attributes.position.needsUpdate = true;
    this.leafGeo.attributes.normal.needsUpdate = true;
  }

  // While the book opens, a leaf leaves the spine square to it and bends round to its own
  // angle. Once open, it lies along the crown of the pile on its side. While it turns,
  // `curl` makes the free edge lead at first and trail afterwards, and the lower corner,
  // where a finger would lift it, runs ahead of the upper one.
  shapeLeaf(i, e, raw, phi, sp, cp, bulge, curl, open) {
    const { X, Z, pa, pos, nor } = this;
    const A = OPEN_ANGLE;
    const info = this.leafInfo[i];
    const s = 0.01 + 0.98 * (i / N);
    const thick = (0.98 * T) / N;
    const bow = bulge * Math.sin(Math.PI * s);
    const x0 = -sp * s * T - cp * bow;
    const z0 = cp * s * T - sp * bow;
    const beta = A * e;
    const bend = beta - phi;
    const radius = Math.max(0.004, bend < 0 ? s * T : (1 - s) * T);
    const arc = Math.max(1e-4, Math.min(0.6, Math.abs(bend) * radius));
    const [hr, rr] = this.stack(i, 0);
    const [hl, rl] = this.stack(i, 1);
    const len = mix(W, mix(info.right, info.left, e), open ** 3);
    const air = Math.sin(raw * Math.PI);
    for (let j = 0; j < ROWS; j++) {
      const row = (2 * j) / (ROWS - 1) - 1;
      // Leaves still under the opening cover may only hang back, never push through it.
      const lead = i < SPLIT ? row * 0.5 : ((row - 1) * 0.5 * (N - 1 - i)) / (N - SPLIT);
      const ahead = ease(clamp(raw + info.twist * air * lead)) - e;
      let x = (X[j][0] = x0);
      let z = (Z[j][0] = z0);
      for (let k = 0; k <= M; k++) {
        const t = AT[k];
        const v = clamp((t - arc) / (1 - arc));
        const plain = phi + bend * Math.min(1, t / arc);
        let a = plain;
        if (open > 0) {
          const f = clamp(e + ahead * t);
          const lying = mix(this.lie(hr, rr, k, row, 0), A - this.lie(hl, rl, k, row, 1), f);
          a = mix(plain, lying, open);
          if (i >= SPLIT) a = Math.min(a, A * open + 0.3 * open ** 6); // stay under the cover
        }
        pa[k] = a + curl * (0.3 * v + 0.7 * v * v);
        if (!k) continue;
        const m = (pa[k] + pa[k - 1]) / 2;
        const d = len * (t - AT[k - 1]);
        x += Math.cos(m) * d;
        z += Math.sin(m) * d;
        X[j][k] = x;
        Z[j][k] = z;
      }
    }
    // Gold on the very edge of each sheet, strongest while the pile is fanned and gone once it lies open.
    const goldEdge = 1 - ease(clamp((open - 0.55) / 0.45));
    if (info.gold !== goldEdge) {
      info.gold = goldEdge;
      this.gildSheet(i, goldEdge);
    }
    const flatness = open * (1 - air) ** 2;
    // Paper thickness: keeps every sheet of a resting pile clear of the one beneath it.
    const upR = flatness * hr * 0.75 * (1 - e);
    const upL = flatness * hl * 0.75 * e;
    for (let k = 1; k <= M; k++) {
      const w = ease(clamp(AT[k] / 0.22));
      for (let j = 0; j < ROWS; j++) {
        X[j][k] += upL * w * Math.sin(A);
        Z[j][k] += (upR - upL * Math.cos(A)) * w;
      }
    }
    const K = M + 1;
    const o = i * this.per * 3;
    const bot = K * ROWS;
    const head = bot * 2;
    const tail = head + K * 2;
    const fore = tail + K * 2;
    const put = (at, x, y, z, nx, ny, nz) => {
      const p = o + at * 3;
      pos[p] = x;
      pos[p + 1] = y;
      pos[p + 2] = z;
      nor[p] = nx;
      nor[p + 1] = ny;
      nor[p + 2] = nz;
    };
    for (let k = 0; k <= M; k++) {
      const k0 = Math.max(0, k - 1);
      const k1 = Math.min(M, k + 1);
      const deep = thick * mix(1, Math.max(0.15, CROWN[k] + 0.5 * clamp(AT[k] / 0.22)), flatness);
      for (let j = 0; j < ROWS; j++) {
        const j0 = Math.max(0, j - 1);
        const j1 = Math.min(ROWS - 1, j + 1);
        let tx = X[j][k1] - X[j][k0];
        let tz = Z[j][k1] - Z[j][k0];
        const tl = Math.hypot(tx, tz);
        tx /= tl;
        tz /= tl;
        const dy = (HALF_Y[k] * 2 * (j1 - j0)) / (ROWS - 1);
        const dx = X[j0][k] - X[j1][k];
        const dz = Z[j0][k] - Z[j1][k];
        let nx = -tz * dy;
        let ny = tz * dx - tx * dz;
        let nz = tx * dy;
        const nl = Math.hypot(nx, ny, nz);
        nx /= nl;
        ny /= nl;
        nz /= nl;
        const x = X[j][k];
        const z = Z[j][k];
        const y = HALF_Y[k] * (1 - (2 * j) / (ROWS - 1));
        const ux = x + nx * deep;
        const uz = z + nz * deep;
        // In the pile each leaf reaches down into the next, so no light shows between them.
        const lx = x - nx * deep * 1.6 * flatness;
        const lz = z - nz * deep * 1.6 * flatness;
        put(k * ROWS + j, ux, y, uz, nx, ny, nz);
        put(bot + k * ROWS + j, lx, y, lz, -nx, -ny, -nz);
        if (j === 0 || j === ROWS - 1) {
          const at = (j ? tail : head) + k * 2;
          put(at, ux, y, uz, 0, j ? -1 : 1, 0);
          put(at + 1, lx, y, lz, 0, j ? -1 : 1, 0);
        }
        if (k === M) {
          put(fore + j * 2, ux, y, uz, tx, 0, tz);
          put(fore + j * 2 + 1, lx, y, lz, tx, 0, tz);
        }
      }
    }
  }
}
