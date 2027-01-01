// Draws the Bible's cover, spine and page artwork on canvases. No image files are used.
// Gold ornament is drawn once as a white mask, then used for colour, metal and embossing.

const TAU = Math.PI * 2;

export function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  return c;
}

// ---------- ornament pieces ----------

export function leaf(g, x, y, angle, len, wid, side = 1) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.scale(1, side);
  g.beginPath();
  g.moveTo(0, 0);
  g.bezierCurveTo(len * 0.15, -wid * 1.1, len * 0.7, -wid * 1.15, len, wid * 0.35);
  g.bezierCurveTo(len * 0.72, -wid * 0.1, len * 0.35, wid * 0.55, 0, 0);
  g.fill();
  g.restore();
}

export function flower(g, x, y, r, petals = 6, rot = 0) {
  for (let i = 0; i < petals; i++) {
    g.save();
    g.translate(x, y);
    g.rotate(rot + (i / petals) * TAU);
    g.beginPath();
    g.ellipse(r * 0.62, 0, r * 0.38, r * (1.75 / petals), 0, 0, TAU);
    g.fill();
    g.restore();
  }
  g.save();
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.arc(x, y, r * 0.33, 0, TAU);
  g.fill();
  g.restore();
  g.beginPath();
  g.arc(x, y, r * 0.2, 0, TAU);
  g.fill();
}

// A vine that runs round a circle and curls into its middle, ending in a flower.
export function scroll(g, x, y, R, a0, dir) {
  const turns = 1.5;
  const steps = 64;
  const pos = (t) => {
    const a = a0 + dir * t * turns * TAU;
    const k = Math.max(0, (t * turns - 0.5) / (turns - 0.5));
    const r = R * (1 - 0.6 * Math.pow(k, 0.85));
    return [x + Math.cos(a) * r, y + Math.sin(a) * r, a];
  };
  g.lineCap = 'round';
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const p = pos(t);
    const q = pos(t + 1 / steps);
    g.lineWidth = R * 0.11 * (1 - 0.45 * t);
    g.beginPath();
    g.moveTo(p[0], p[1]);
    g.lineTo(q[0], q[1]);
    g.stroke();
  }
  for (let i = 0; i < 9; i++) {
    const t = 0.05 + i * 0.075;
    const [px, py, a] = pos(t);
    const out = i % 2 ? -1 : 1;
    leaf(g, px, py, a + (dir * Math.PI) / 2 - out * dir * 0.62, R * (0.52 - t * 0.28), R * 0.15, out * dir);
  }
  flower(g, x, y, R * 0.33, 6, a0);
}

export function palmette(g, x, y, angle, s) {
  for (const [a, l] of [[0, 1], [0.5, 0.86], [-0.5, 0.86], [1.05, 0.62], [-1.05, 0.62]]) {
    leaf(g, x, y, angle + a, s * l, s * 0.17, a > 0 ? -1 : 1);
  }
  g.beginPath();
  g.arc(x, y, s * 0.13, 0, TAU);
  g.fill();
}

// Vine border along a straight side, mirrored about the middle.
export function runner(g, cx, cy, length, height, angle) {
  g.save();
  g.translate(cx, cy);
  g.rotate(angle);
  const R = height * 0.4;
  const gap = height * 0.36;
  const half = length / 2 - gap;
  const n = Math.max(1, Math.round(half / (2 * R)));
  for (const m of [1, -1]) {
    g.save();
    g.scale(m, 1);
    g.translate(gap, 0);
    g.scale(half / (n * 2 * R), 1);
    for (let i = 0; i < n; i++) {
      scroll(g, (2 * i + 1) * R, 0, R, Math.PI, i % 2 ? -1 : 1);
      for (const e of [-1, 1]) leaf(g, (2 * i + 2) * R, e * R * 0.55, (e * Math.PI) / 2, R * 0.6, R * 0.16, i % 2 ? 1 : -1);
    }
    g.restore();
  }
  flower(g, 0, 0, height * 0.36, 8);
  g.restore();
}

function lobed(g, cx, cy, rx, ry, lobes, depth) {
  g.beginPath();
  for (let i = 0; i <= 720; i++) {
    const a = (i / 720) * TAU - Math.PI / 2;
    const k = 1 - depth + depth * Math.pow(Math.abs(Math.cos((a + Math.PI / 2) * lobes * 0.5)), 0.7);
    const tip = 1 + 0.1 * Math.pow(Math.abs(Math.sin(a)), 26) + 0.05 * Math.pow(Math.abs(Math.cos(a)), 30);
    const px = cx + Math.cos(a) * rx * k * tip;
    const py = cy + Math.sin(a) * ry * k * tip;
    if (i) g.lineTo(px, py);
    else g.moveTo(px, py);
  }
  g.closePath();
}

// One corner of the field, drawn at the top left and mirrored into the others.
export function corner(g) {
  const edge = (inset) => {
    const pts = [];
    const n = 6;
    const q = 1.7;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * (Math.PI / 2);
      pts.push([(262 - inset) * (1 - Math.pow(Math.sin(t), 2 / q)), (330 - inset) * (1 - Math.pow(Math.cos(t), 2 / q))]);
    }
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(pts[0][0], 0);
    for (let i = 0; i < n; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      g.quadraticCurveTo((x0 + x1) / 2 + (y1 - y0) * 0.42, (y0 + y1) / 2 - (x1 - x0) * 0.42, x1, y1);
    }
    g.closePath();
  };
  g.save();
  edge(9);
  g.clip();
  scroll(g, 58, 62, 50, Math.PI * 0.25, 1);
  scroll(g, 146, 40, 37, Math.PI, -1);
  scroll(g, 42, 164, 39, -Math.PI / 2, 1);
  scroll(g, 210, 22, 25, Math.PI, 1);
  scroll(g, 24, 243, 27, -Math.PI / 2, -1);
  palmette(g, 104, 112, Math.PI * 0.28, 44);
  leaf(g, 100, 16, 0.3, 34, 9, 1);
  leaf(g, 14, 112, 1.2, 34, 9, -1);
  leaf(g, 182, 62, 0.2, 30, 8, -1);
  leaf(g, 70, 205, 1.4, 34, 8, 1);
  g.restore();
  g.lineJoin = 'round';
  g.lineWidth = 6;
  edge(0);
  g.stroke();
  g.lineWidth = 2;
  edge(-12);
  g.stroke();
}

// ---------- gold masks ----------

// The lobed medallion in the middle of the cover, without its lettering.
export function medallion(g, cx, cy) {
  const rx = 246;
  const ry = 298;
  const disc = 140;
  g.save();
  lobed(g, cx, cy, rx - 10, ry - 10, 16, 0.075);
  g.clip();
  for (const mx of [1, -1]) {
    for (const my of [1, -1]) {
      g.save();
      g.translate(cx, cy);
      g.scale(mx, my);
      for (const [deg, dir] of [[21, 1], [44, -1], [66.5, 1]]) {
        const a = (deg * Math.PI) / 180;
        const out = 1 / Math.hypot(Math.cos(a) / (rx - 12), Math.sin(a) / (ry - 12));
        const mid = (disc + 14 + out) / 2;
        scroll(g, Math.cos(a) * mid, Math.sin(a) * mid, (out - disc - 14) * 0.455, a + Math.PI, dir);
        palmette(g, Math.cos(a + 0.2) * (out - 30), Math.sin(a + 0.2) * (out - 30), a + 0.2, 25);
      }
      g.restore();
    }
  }
  for (const s of [1, -1]) {
    palmette(g, cx + s * (disc + 20), cy, s > 0 ? 0 : Math.PI, 62);
    palmette(g, cx, cy + s * (disc + 30), (s * Math.PI) / 2, 92);
  }
  g.restore();
  g.lineWidth = 7;
  lobed(g, cx, cy, rx, ry, 16, 0.075);
  g.stroke();
  g.lineWidth = 2.4;
  lobed(g, cx, cy, rx + 13, ry + 13, 16, 0.075);
  g.stroke();
  g.save();
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.arc(cx, cy, disc + 6, 0, TAU);
  g.fill();
  g.restore();
  g.lineWidth = 6;
  g.beginPath();
  g.arc(cx, cy, disc, 0, TAU);
  g.stroke();
  g.lineWidth = 2;
  g.beginPath();
  g.arc(cx, cy, disc - 10, 0, TAU);
  g.stroke();
}

export function frontMask(w, h) {
  const c = canvas(w, h);
  const g = c.getContext('2d');
  g.scale(w / 1000, h / 1450);
  g.fillStyle = g.strokeStyle = '#fff';
  const rule = (d, lw) => {
    g.lineWidth = lw;
    g.strokeRect(d, d, 1000 - 2 * d, 1450 - 2 * d);
  };
  rule(30, 7);
  rule(42, 2);
  rule(138, 2);
  rule(150, 7);

  const m = 90;
  runner(g, 500, m, 722, 90, 0);
  runner(g, 500, 1450 - m, 722, 90, Math.PI);
  runner(g, m, 725, 1172, 90, Math.PI / 2);
  runner(g, 1000 - m, 725, 1172, 90, -Math.PI / 2);
  for (const x of [m, 1000 - m]) {
    for (const y of [m, 1450 - m]) {
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(x, y, 42, 0, TAU);
      g.stroke();
      flower(g, x, y, 36, 8, Math.PI / 8);
    }
  }

  for (const [x, y, sx, sy] of [[153, 153, 1, 1], [847, 153, -1, 1], [153, 1297, 1, -1], [847, 1297, -1, -1]]) {
    g.save();
    g.translate(x, y);
    g.scale(sx, sy);
    corner(g);
    g.restore();
  }

  const cx = 500;
  const cy = 725;
  const ry = 298;
  medallion(g, cx, cy);

  // pendants above and below
  for (const s of [1, -1]) {
    g.save();
    g.translate(cx, cy + s * (ry * 1.1 + 12));
    g.scale(1, s);
    flower(g, 0, 14, 12, 6);
    g.lineJoin = 'round';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(0, 26);
    g.bezierCurveTo(10, 44, 50, 44, 46, 76);
    g.bezierCurveTo(42, 104, 12, 104, 0, 144);
    g.bezierCurveTo(-12, 104, -42, 104, -46, 76);
    g.bezierCurveTo(-50, 44, -10, 44, 0, 26);
    g.stroke();
    palmette(g, 0, 62, Math.PI / 2, 56);
    g.restore();
  }

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '600 47px "EB Garamond", serif';
  g.letterSpacing = '1.5px';
  g.fillText('HOLY', cx + 1, cy - 24);
  g.fillText('SCRIPTURES', cx + 1, cy + 28, 240);
  return c;
}

export function spineMask(w, h) {
  const c = canvas(w, h);
  const g = c.getContext('2d');
  g.scale(w / 260, h / 1450);
  g.fillStyle = g.strokeStyle = '#fff';
  for (const y of [40, 250, 1200, 1410]) {
    g.fillRect(0, y - 9, 260, 5);
    g.fillRect(0, y + 1, 260, 10);
    g.fillRect(0, y + 17, 260, 5);
  }
  for (const y of [150, 1310]) {
    scroll(g, 78, y, 42, 0, 1);
    scroll(g, 182, y, 42, Math.PI, -1);
    flower(g, 130, y, 20, 8);
  }
  g.translate(130, 725);
  g.rotate(Math.PI / 2);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '600 88px "EB Garamond", serif';
  g.letterSpacing = '7px';
  g.fillText('HOLY SCRIPTURES', 0, 6, 800);
  return c;
}

// ---------- leather and gold maps ----------

let grain;
function leatherGrain() {
  if (grain) return grain;
  const n = 192;
  const cells = 22;
  const pts = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < cells * cells; i++) pts.push([rnd(), rnd()]);
  grain = canvas(n, n);
  const g = grain.getContext('2d');
  const img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const fx = (x / n) * cells;
      const fy = (y / n) * cells;
      let d1 = 9;
      let d2 = 9;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const ix = Math.floor(fx) + i;
          const iy = Math.floor(fy) + j;
          const p = pts[((iy + cells) % cells) * cells + ((ix + cells) % cells)];
          const d = Math.hypot(ix + p[0] - fx, iy + p[1] - fy);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) d2 = d;
        }
      }
      const v = 255 * Math.min(1, (d2 - d1) * 2.2);
      img.data.set([v, v, v, 255], (y * n + x) * 4);
    }
  }
  g.putImageData(img, 0, 0);
  return grain;
}

function tint(mask, colour) {
  const c = canvas(mask.width, mask.height);
  const g = c.getContext('2d');
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = colour;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

function layer(mask, base, grainAlpha, grainMode, gold, blur) {
  const c = canvas(mask.width, mask.height);
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, c.width, c.height);
  if (grainAlpha) {
    g.globalAlpha = grainAlpha;
    g.globalCompositeOperation = grainMode;
    g.fillStyle = g.createPattern(leatherGrain(), 'repeat');
    g.fillRect(0, 0, c.width, c.height);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }
  if (blur) g.filter = `blur(${blur}px)`;
  g.drawImage(tint(mask, gold), 0, 0);
  return c;
}

export const colourMap = (mask, leather, gold) => layer(mask, leather, 0.22, 'multiply', gold);
// green is roughness, blue is metalness
export const surfaceMap = (mask) => layer(mask, 'rgb(0,150,0)', 0, '', 'rgb(0,88,255)');
export const reliefMap = (mask) => layer(mask, '#8a8a8a', 0.3, 'source-over', '#303030', 1);

// ---------- printed pages: four pages of the Psalms on one sheet ----------

const INK = '#120d09';

// Soft, uneven tone, so the paper is never one flat colour.
function paperGrain(g, x, y, w, h, n) {
  let seed = 31 + n * 97;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const c = canvas(24, 35);
  const m = c.getContext('2d');
  const img = m.createImageData(24, 35);
  for (let i = 0; i < 24 * 35; i++) img.data.set([112, 88, 56, rnd() * 26], i * 4);
  m.putImageData(img, 0, 0);
  g.imageSmoothingQuality = 'high';
  g.drawImage(c, x, y, w, h);
}

export function pageSheet(psalms) {
  const W = 1024;
  const H = 1485;
  const c = canvas(W * 2, H * 2);
  const g = c.getContext('2d');
  const body = '600 27px "EB Garamond", serif';
  const small = '600 16px "EB Garamond", serif';
  const lead = 33;
  const colW = 396;
  const words = [];
  for (const p of psalms) {
    words.push({ head: p.n });
    p.v.forEach((t, i) => {
      if (i) words.push({ t: String(i + 1), num: true });
      for (const s of t.split(' ')) words.push({ t: s });
      words.push({ end: true });
    });
  }
  let k = 0;
  for (let page = 0; page < 4; page++) {
    const ox = (page % 2) * W;
    const oy = page > 1 ? H : 0;
    const recto = page % 2 === 0;
    g.fillStyle = '#f3ecdd';
    g.fillRect(ox, oy, W, H);
    paperGrain(g, ox, oy, W, H, page);
    g.fillStyle = INK;
    g.textAlign = 'center';
    g.font = '600 34px "EB Garamond", serif';
    g.letterSpacing = '4px';
    g.fillText('PSALMS', ox + W / 2, oy + 84);
    g.letterSpacing = '0px';
    g.fillRect(ox + 90, oy + 102, W - 180, 2);
    g.fillRect(ox + W / 2 - 1, oy + 122, 2, H - 220);
    g.textAlign = 'left';
    for (let col = 0; col < 2; col++) {
      const x0 = ox + 90 + col * (colW + 52);
      const bottom = oy + H - 96;
      let y = oy + 146;
      let line = [];
      let width = 0;
      const flush = (last) => {
        const extra = last || line.length < 3 ? 0 : Math.min(16, (colW - width) / (line.length - 1));
        let x = x0;
        for (const w of line) {
          g.font = w.num ? small : body;
          g.fillStyle = w.num ? '#7d2a30' : INK;
          g.fillText(w.t, x, y - (w.num ? 8 : 0));
          x += w.w + extra;
        }
        line = [];
        width = 0;
        y += lead;
      };
      while (y < bottom && k < words.length) {
        const w = words[k];
        if (w.head) {
          if (y > bottom - 130) break;
          y += y > oy + 160 ? 26 : 10;
          g.font = '600 29px "EB Garamond", serif';
          g.fillStyle = '#8c1f2b';
          g.textAlign = 'center';
          g.fillText('PSALM ' + w.head, x0 + colW / 2, y);
          g.textAlign = 'left';
          y += 42;
        } else if (w.end) {
          if (line.length) flush(true);
        } else {
          g.font = w.num ? small : body;
          w.w = g.measureText(w.t).width + (w.num ? 4 : 6);
          if (width + w.w > colW + 6) {
            flush(false);
            if (y >= bottom) break;
          }
          line.push(w);
          width += w.w;
        }
        k++;
      }
      if (line.length) flush(true);
    }
    // the printing on the other side, faintly showing through thin paper
    g.fillStyle = 'rgba(80,66,48,.055)';
    for (let col = 0; col < 2; col++) {
      for (let y = oy + 160; y < oy + H - 110; y += lead) g.fillRect(ox + 96 + col * (colW + 52), y, colW - 14 - ((y * 7) % 60), 13);
    }
    // a little shade towards the spine; the shape of the page does the rest
    const s = g.createLinearGradient(recto ? ox : ox + W, 0, recto ? ox + 210 : ox + W - 210, 0);
    s.addColorStop(0, 'rgba(52,38,24,.8)');
    s.addColorStop(0.2, 'rgba(70,52,34,.34)');
    s.addColorStop(0.55, 'rgba(90,70,48,.09)');
    s.addColorStop(1, 'rgba(90,70,48,0)');
    g.fillStyle = s;
    g.fillRect(ox, oy, W, H);
    // trimmed outer edge: handled paper, then a hair of gilt
    const e = g.createLinearGradient(recto ? ox + W : ox, 0, recto ? ox + W - 60 : ox + 60, 0);
    e.addColorStop(0, 'rgba(120,92,52,.4)');
    e.addColorStop(0.3, 'rgba(130,105,70,.1)');
    e.addColorStop(1, 'rgba(130,105,70,0)');
    g.fillStyle = e;
    g.fillRect(ox, oy, W, H);
    g.fillStyle = '#a98246';
    g.fillRect(recto ? ox + W - 4 : ox, oy, 4, H);
  }
  return c;
}

export function radial(stops, n = 256) {
  const c = canvas(n, n);
  const g = c.getContext('2d');
  const r = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  for (const [p, col] of stops) r.addColorStop(p, col);
  g.fillStyle = r;
  g.fillRect(0, 0, n, n);
  return c;
}
