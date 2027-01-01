// The 3D Bible. The whole pose is a function of one clock (0 = below the frame,
// TOP = lying open), so opening, closing, pausing and reversing are always smooth.
import { BIBLE_OPENING_SECONDS } from '@studio/shared';
import * as THREE from 'three';
import { frontMask, spineMask, colourMap, surfaceMap, reliefMap, pageSheet, radial, canvas, type Psalm } from './artwork';

const W = 1; // page width; every size below is relative to it
const H = 1.45;
const T = 0.24; // thickness of the page block
const TH = 0.024; // cover board
const OVER = 0.045; // how far the cover stands out past the pages
const N = 84; // leaves
const SPLIT = 48; // leaves left on the right-hand side when the cover has opened
const FLUTTER = 11; // leaves that then turn over by themselves
const BEND = 8;
const M = 20; // segments along a leaf
const PER_LEAF = (M + 1) * 8 + 4;
const K = 14; // segments round the spine
const OPEN_ANGLE = (168 * Math.PI) / 180;

export const TOP = BIBLE_OPENING_SECONDS;
const RISE = 1.3;
const COVER_AT = 1.4;
const COVER_FOR = 1.8;

type Vector = readonly [number, number, number];
const clamp = (v: number): number => Math.min(1, Math.max(0, v));
const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const span = (t: number, start: number, length: number): number => ease(clamp((t - start) / length));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

export class Book {
  size = 1;
  glow = 0.6;
  time = 0;
  private idle = 0;
  /** Extra leaves turned while open. */
  private turns: Array<{ p: number; to: 0 | 1 }> = [];
  private drawnPose = '';
  private width = 1;
  private height = 1;
  private below = 3;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(24, 1, 1, 40);
  private readonly glint = new THREE.PointLight('#ffe9bd', 0, 6, 1.6);
  private readonly warm = new THREE.PointLight('#ffcf80', 0, 5, 1.6);
  /** Position, rise and tilt. The body inside it keeps the book centred while it opens. */
  private readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly frontHinge = new THREE.Group();
  private readonly halo: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly shade: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly masks = { front: frontMask(1000, 1450), spine: spineMask(240, 1450), back: canvas(250, 362) };
  private readonly covers: Record<'front' | 'spine' | 'back', THREE.MeshStandardMaterial>;
  private readonly lining = new THREE.MeshStandardMaterial({ roughness: 0.95, envMapIntensity: 0.5, side: THREE.DoubleSide });
  private readonly spineShape = new THREE.BufferGeometry();
  private readonly leafShape = new THREE.BufferGeometry();
  private readonly pos = new Float32Array(PER_LEAF * N * 3);
  private readonly nor = new Float32Array(PER_LEAF * N * 3);
  private readonly px = new Float32Array(M + 1);
  private readonly pz = new Float32Array(M + 1);
  private readonly pa = new Float32Array(M + 1);

  constructor(canvasEl: HTMLCanvasElement, psalms: Psalm[], antialias: boolean) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas: canvasEl, alpha: true, antialias }));
    r.setClearColor(0, 0);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.12;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.camera.position.z = 11.5;
    this.lights();
    const flat = (stops: ReadonlyArray<readonly [number, string]>, z: number, order: number): typeof this.halo => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.texture(radial(stops), true), transparent: true, depthWrite: false, toneMapped: false }));
      m.position.z = z;
      m.renderOrder = order;
      this.scene.add(m);
      return m;
    };
    this.halo = flat([[0, 'rgba(255,214,130,.95)'], [0.35, 'rgba(255,190,90,.4)'], [0.7, 'rgba(255,175,70,.09)'], [1, 'rgba(255,170,60,0)']], -1.2, -1);
    this.shade = flat([[0, 'rgba(0,0,0,.75)'], [0.5, 'rgba(0,0,0,.4)'], [1, 'rgba(0,0,0,0)']], -0.9, -2);
    const cover = (mask: HTMLCanvasElement): THREE.MeshStandardMaterial => {
      const surface = this.texture(surfaceMap(mask));
      return new THREE.MeshStandardMaterial({ metalness: 1, roughness: 1, roughnessMap: surface, metalnessMap: surface, bumpMap: this.texture(reliefMap(mask)), bumpScale: 1.4 });
    };
    this.covers = { front: cover(this.masks.front), spine: cover(this.masks.spine), back: cover(this.masks.back) };
    this.covers.spine.side = THREE.DoubleSide;
    this.build(this.texture(pageSheet(psalms), true));
  }

  private texture(c: HTMLCanvasElement, colour = false): THREE.CanvasTexture {
    const t = new THREE.CanvasTexture(c);
    if (colour) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }

  private lights(): void {
    // A dark room with a few soft panels gives the gold something to reflect.
    const room = new THREE.Scene();
    room.background = new THREE.Color('#2b2622');
    const panel = (x: number, y: number, z: number, w: number, h: number, colour: string, power: number): void => {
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

    const key = new THREE.DirectionalLight('#fff0d8', 2.1);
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
  }

  private build(sheet: THREE.Texture): void {
    this.root.add(this.body);
    this.scene.add(this.root, this.glint, this.warm);

    const board = this.boardShape();
    const shape = this.outline(0.022);
    const inside = new THREE.Mesh(new THREE.ShapeGeometry(shape), this.lining);
    inside.position.z = -0.0008;
    this.frontHinge.add(new THREE.Mesh(board, this.covers.front), inside);
    const back = new THREE.Mesh(board, this.covers.back);
    back.position.z = -TH;
    const backInside = new THREE.Mesh(inside.geometry, this.lining);
    backInside.position.z = 0.0008;
    this.body.add(this.frontHinge, back, backInside);

    this.buildSpine();
    const edges = this.buildLeaves(sheet);
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
    });
    // Edges take no shadows: on faces this thin they only make noise.
    edges.receiveShadow = false;
  }

  private outline(r: number): THREE.Shape {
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

  private boardShape(): THREE.BufferGeometry {
    const b = 0.006;
    const g = new THREE.ExtrudeGeometry(this.outline(0.03), { depth: TH - 2 * b, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 3, curveSegments: 6 });
    g.translate(0, 0, b);
    const p = g.getAttribute('position');
    const uv = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / (W + OVER), p.getY(i) / (H + 2 * OVER) + 0.5);
    return g;
  }

  private buildSpine(): void {
    const n = (K + 1) * 4;
    const g = this.spineShape;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const uv = new Float32Array(n * 2);
    const index: number[] = [];
    for (let k = 0; k <= K; k++) {
      for (let j = 0; j < 4; j++) uv.set([k / K, j % 2], (k * 4 + j) * 2);
      if (k === K) break;
      const a = k * 4;
      const b = a + 4;
      index.push(a, b, b + 1, a, b + 1, a + 1); // outside
      index.push(a + 2, b + 3, b + 2, a + 2, a + 3, b + 3); // inside
      index.push(a, a + 2, b + 2, a, b + 2, b, a + 1, b + 1, b + 3, a + 1, b + 3, a + 3); // ends
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(index);
    const m = new THREE.Mesh(g, this.covers.spine);
    m.frustumCulled = false;
    this.body.add(m);
  }

  private buildLeaves(sheet: THREE.Texture): THREE.Mesh {
    const per = PER_LEAF;
    const count = per * N;
    const g = this.leafShape;
    const uv = new Float32Array(count * 2);
    const col = new Float32Array(count * 3);
    const pages: number[] = [];
    const edges: number[] = [];
    let seed = 11;
    const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < N; i++) {
      const o = i * per;
      const top = o;
      const bot = o + (M + 1) * 2;
      const head = bot + (M + 1) * 2;
      const tail = head + (M + 1) * 2;
      const fore = tail + (M + 1) * 2;
      const pair = ((N - i + 1) % 2) * 2;
      const shade = 0.72 + 0.28 * rnd();
      for (let k = 0; k <= M; k++) {
        for (let j = 0; j < 2; j++) {
          this.leafUv(uv, top + k * 2 + j, i === N - 1 ? -1 : pair, k, j);
          this.leafUv(uv, bot + k * 2 + j, pair + 1, k, j);
          col.fill(1, (top + k * 2 + j) * 3, (top + k * 2 + j) * 3 + 3);
          col.fill(1, (bot + k * 2 + j) * 3, (bot + k * 2 + j) * 3 + 3);
          col.fill(shade, (head + k * 2 + j) * 3, (head + k * 2 + j) * 3 + 3);
          col.fill(shade, (tail + k * 2 + j) * 3, (tail + k * 2 + j) * 3 + 3);
        }
        if (k === M) break;
        const q = k * 2;
        pages.push(top + q + 1, top + q + 3, top + q + 2, top + q + 1, top + q + 2, top + q);
        pages.push(bot + q + 1, bot + q + 2, bot + q + 3, bot + q + 1, bot + q, bot + q + 2);
        // head and tail strips hold (top, bottom) pairs
        edges.push(head + q + 1, head + q + 2, head + q + 3, head + q + 1, head + q, head + q + 2);
        edges.push(tail + q + 1, tail + q + 3, tail + q + 2, tail + q + 1, tail + q + 2, tail + q);
      }
      col.fill(shade, fore * 3, fore * 3 + 12);
      edges.push(fore + 3, fore + 2, fore, fore + 3, fore, fore + 1);
    }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(pages);
    const paper = new THREE.MeshStandardMaterial({ map: sheet, roughness: 0.92, envMapIntensity: 0.42 });
    const gilt = new THREE.MeshStandardMaterial({ color: '#e0ad4e', metalness: 0.6, roughness: 0.45, vertexColors: true });
    const e = new THREE.BufferGeometry();
    for (const n of ['position', 'normal', 'color']) e.setAttribute(n, g.getAttribute(n));
    e.setIndex(edges);
    const faces = new THREE.Mesh(g, paper);
    const edge = new THREE.Mesh(e, gilt);
    faces.frustumCulled = edge.frustumCulled = false;
    this.body.add(faces, edge);
    return edge;
  }

  private leafUv(uv: Float32Array, v: number, page: number, k: number, j: number): void {
    if (page < 0) { uv.set([0.25, 0.992], v * 2); return; } // blank first leaf
    const t = k / M;
    const recto = page % 2 === 0;
    const u = recto ? t : 1 - t;
    uv.set([(page % 2) * 0.5 + 0.0015 + u * 0.497, (page > 1 ? 0 : 0.5) + 0.0015 + (1 - j) * 0.497], v * 2);
  }

  setCover(leather: string, gold: string): void {
    this.lining.color.set(leather);
    for (const name of ['front', 'spine', 'back'] as const) {
      const m = this.covers[name];
      m.map?.dispose();
      m.map = this.texture(colourMap(this.masks[name], leather, gold), true);
      m.needsUpdate = true;
    }
  }

  resize(w: number, h: number, ratio: number): void {
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.width = w;
    this.height = h;
    this.place();
  }

  // Slides the picture so the book sits at the bottom left without being seen at a skewed angle.
  private place(): void {
    const unit = this.height / 4.888; // pixels per page width
    this.camera.aspect = this.width / this.height;
    const cx = this.height * (16 / 9) * 0.05 + 1.17 * unit * this.size;
    const cy = this.height * 0.93 - 0.74 * unit * this.size;
    this.camera.setViewOffset(this.width, this.height, this.width / 2 - cx, this.height / 2 - cy, this.width, this.height);
    this.below = (this.height - cy) / unit + 1.0 * this.size;
  }

  turn(step: 1 | -1): void {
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

  // Moves page turns and the resting drift along. The caller moves `time`.
  advance(dt: number): void {
    this.idle += dt;
    for (const t of this.turns) t.p = clamp(t.p + (t.to ? dt : -dt) / 1.15);
    while (this.turns.length && this.turns.at(-1)?.to === 0 && this.turns.at(-1)?.p === 0) this.turns.pop();
    if (this.time < COVER_AT) this.turns.length = 0;
  }

  /** Whether a page is still in the air. */
  get turning(): boolean { return this.turns.some((t) => t.p !== t.to); }

  dispose(): void {
    this.renderer.dispose();
    // Browsers allow only a few 3D pictures at once, so this one is given back now, not whenever memory is tidied.
    this.renderer.forceContextLoss();
  }

  render(): void {
    const t = this.time;
    const open = span(t, COVER_AT, COVER_FOR);
    const rise = 1 - Math.pow(1 - clamp(t / RISE), 3);
    const rest = clamp((t - TOP + 0.6) / 0.6);
    const key = t + '|' + this.turns.map((q) => q.p).join();
    if (key !== this.drawnPose) {
      this.shapeBook(t, open);
      this.drawnPose = key;
    }
    const s = this.size;
    const drift = Math.sin(this.idle * 0.9) * rest;
    this.body.position.x = mix(-W / 2, T / 2, open);
    this.body.position.z = -T * 0.4;
    this.root.scale.setScalar(s);
    this.root.position.y = -(1 - rise) * this.below * 1.25 + drift * 0.012 * s;
    this.root.rotation.set(-0.3 + drift * 0.008, mix(mix(1.5, 0.42, rise), -(Math.PI - OPEN_ANGLE) / 2 + Math.sin(this.idle * 0.6) * 0.02 * rest, open), mix((1 - rise) * -0.12, 0, open));

    const y = this.root.position.y;
    const light = open * this.glow;
    this.halo.position.set(0, y + 0.05, -1.2);
    this.halo.scale.set(4.1 * s, 3.3 * s, 1);
    this.halo.material.opacity = light * 1.1 + rise * this.glow * 0.14;
    this.halo.visible = this.glow > 0.01;
    this.shade.position.set(0.02, y - 0.1 * s, -0.9);
    this.shade.scale.set(mix(1.7, 3.0, open) * s, 2.1 * s, 1);
    this.shade.material.opacity = mix(0.55, 0.3, open) * rise;
    this.warm.position.set(0, y + 0.2, 1.1 * s);
    this.warm.intensity = light * 0.8;
    // a gleam that crosses the gold while the book is still closed
    const g = clamp((t - 0.55) / 1.3);
    this.glint.position.set(mix(-1.3, 1.5, g) * s, y + mix(0.9, -0.2, g) * s, 0.9 * s);
    this.glint.intensity = Math.sin(g * Math.PI) * 1.6;
    this.renderer.render(this.scene, this.camera);
  }

  private shapeBook(t: number, open: number): void {
    const A = OPEN_ANGLE;
    const alpha = A * open; // cover angle
    const phi = alpha / 2; // spine angle
    const sp = Math.sin(phi);
    const cp = Math.cos(phi);
    const bulge = 0.05 * (1 - open);
    this.frontHinge.position.set(-T * sp, 0, T * cp);
    this.frontHinge.rotation.y = -alpha;

    // leather over the spine
    const P = this.spineShape.getAttribute('position');
    const Q = this.spineShape.getAttribute('normal');
    const h = H / 2 + OVER;
    for (let k = 0; k <= K; k++) {
      const f = k / K;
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
        raw = clamp((t - 2.35 - (SPLIT - 1 - i) * 0.095) / 1.05);
        e = ease(raw);
        curl = 1;
      } else {
        const x = this.turns[firstExtra - i];
        if (x) {
          raw = Math.min(x.p, clamp((t - 2.9) / 1.3));
          e = ease(raw);
          curl = 1;
        }
      }
      this.shapeLeaf(i, A * e, phi, sp, cp, bulge, Math.sin(raw * Math.PI * 2) * curl);
    }
    this.leafShape.getAttribute('position').needsUpdate = true;
    this.leafShape.getAttribute('normal').needsUpdate = true;
  }

  // A leaf leaves the spine square to it, bends round to its own angle, then runs straight.
  // While it turns, `curl` makes the free edge lead at first and trail afterwards.
  private shapeLeaf(i: number, beta: number, phi: number, sp: number, cp: number, bulge: number, curl: number): void {
    const { px, pz, pa, pos, nor } = this;
    const s = 0.01 + 0.98 * (i / N);
    const thick = (0.98 * T) / N;
    const bow = bulge * Math.sin(Math.PI * s);
    let x = -sp * s * T - cp * bow;
    let z = cp * s * T - sp * bow;
    const bend = beta - phi;
    const radius = Math.max(0.004, bend < 0 ? s * T : (1 - s) * T);
    const arc = Math.min(W * 0.6, Math.abs(bend) * radius);
    const flat = W - arc;
    px[0] = x;
    pz[0] = z;
    pa[0] = phi;
    for (let k = 1; k <= M; k++) {
      let len: number;
      if (k <= BEND) {
        pa[k] = phi + (bend * k) / BEND;
        len = arc / BEND;
      } else {
        const v = (k - BEND) / (M - BEND);
        pa[k] = beta + curl * (0.35 * v + 0.75 * v * v);
        len = flat / (M - BEND);
      }
      const a = (pa[k]! + pa[k - 1]!) / 2;
      x += Math.cos(a) * len;
      z += Math.sin(a) * len;
      px[k] = x;
      pz[k] = z;
    }
    const y = H / 2;
    const step = (M + 1) * 2;
    const o = i * PER_LEAF * 3;
    const put = (at: number, [X, Y, Z]: Vector, [nx, ny, nz]: Vector): void => {
      const p = o + at * 3;
      pos[p] = X;
      pos[p + 1] = Y;
      pos[p + 2] = Z;
      nor[p] = nx;
      nor[p + 1] = ny;
      nor[p + 2] = nz;
    };
    let [nx, nz, tx, tz] = [0, 1, 0, 0];
    for (let k = 0; k <= M; k++) {
      nx = -Math.sin(pa[k]!);
      nz = Math.cos(pa[k]!);
      tx = px[k]! + nx * thick;
      tz = pz[k]! + nz * thick;
      const q = k * 2;
      put(q, [tx, y, tz], [nx, 0, nz]);
      put(q + 1, [tx, -y, tz], [nx, 0, nz]);
      put(step + q, [px[k]!, y, pz[k]!], [-nx, 0, -nz]);
      put(step + q + 1, [px[k]!, -y, pz[k]!], [-nx, 0, -nz]);
      put(step * 2 + q, [tx, y, tz], [0, 1, 0]);
      put(step * 2 + q + 1, [px[k]!, y, pz[k]!], [0, 1, 0]);
      put(step * 3 + q, [tx, -y, tz], [0, -1, 0]);
      put(step * 3 + q + 1, [px[k]!, -y, pz[k]!], [0, -1, 0]);
    }
    const f = step * 4;
    put(f, [tx, y, tz], [nz, 0, -nx]);
    put(f + 1, [tx, -y, tz], [nz, 0, -nx]);
    put(f + 2, [px[M]!, y, pz[M]!], [nz, 0, -nx]);
    put(f + 3, [px[M]!, -y, pz[M]!], [nz, 0, -nx]);
  }
}
