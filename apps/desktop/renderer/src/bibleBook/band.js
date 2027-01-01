// Paints the lower-third band the Bible and the scripture share, using the same ornament
// as the Bible's cover: its medallion woven into the cloth, its vine border and corners in gold.
import { corner, flower, leaf, medallion, palmette, runner, scroll } from './cover.js';

export const themes = {
  plum: { name: 'Plum', deep: '#120c18', mid: '#2b1e38', light: '#4b3560', sheen: '#9a7bb8' },
  burgundy: { name: 'Burgundy', deep: '#150306', mid: '#3d0913', light: '#6d1626', sheen: '#d0656d' },
  royal: { name: 'Royal blue', ...shades(222, 0.62) },
  emerald: { name: 'Emerald', ...shades(156, 0.6, 0.85) },
  teal: { name: 'Teal', ...shades(187, 0.65, 0.88) },
  chocolate: { name: 'Chocolate', ...shades(24, 0.5, 0.95) },
  black: { name: 'Black', ...shades(36, 0.07, 0.8) },
  rose: { name: 'Rose', ...shades(338, 0.5, 1.15) },
};

// A dark-to-light family from one hue, always deep enough for pale lettering to read on it.
function shades(h, s, k = 1) {
  const c = (l, sat = s) => `hsl(${h} ${Math.round(sat * 100)}% ${(l * k).toFixed(1)}%)`;
  return { deep: c(5), mid: c(14), light: c(27), sheen: c(62, s * 0.62) };
}

export function themeFrom(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const top = Math.max(r, g, b);
  const low = Math.min(r, g, b);
  const d = top - low;
  const l = (top + low) / 2;
  const h = !d ? 0 : top === r ? ((g - b) / d) % 6 : top === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  return shades(Math.round((h * 60 + 360) % 360), Math.min(0.75, s), 0.8 + 0.4 * l);
}
// STUDIO: the banner can be any share of the frame's height. It is always painted this tall and as long as that
// needs, so the border and the pattern keep their proportions.
const H = 576;
const lengthFor = (share) => Math.round((H * 16) / 9 / share);
const EDGE = 0.44; // border and corners, against the cover's own drawing size
const RIM = 104 * EDGE; // depth of the border

const sheet = (w, h) => {
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) });
  const g = c.getContext('2d');
  g.fillStyle = g.strokeStyle = '#fff';
  return [c, g];
};

function tint(mask, paint) {
  const [c, g] = sheet(mask.width, mask.height);
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = typeof paint === 'function' ? paint(g) : paint;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

// The cover's medallions in a half-drop repeat, with its flowers and scrolls between them.
function cloth() {
  const w = 780;
  const h = 960;
  const k = 0.44;
  const [c, g] = sheet(w * k, h * k);
  g.scale(c.width / w, c.height / h);
  const place = (x, y, draw) => {
    const [t, q] = sheet(700 * k, 840 * k);
    q.scale(k, k);
    q.translate(350, 420);
    draw(q);
    g.drawImage(t, x - 350, y - 420, 700, 840);
  };
  const motif = (q) => {
    medallion(q, 0, 0);
    flower(q, 0, 0, 74, 8, Math.PI / 8);
    for (const s of [1, -1]) palmette(q, 0, s * 352, (s * Math.PI) / 2, 58);
  };
  const filler = (q) => {
    flower(q, 0, 0, 30, 8);
    for (const m of [1, -1]) {
      scroll(q, m * 62, 0, 30, m > 0 ? Math.PI : 0, m);
      leaf(q, 0, m * 34, (m * Math.PI) / 2, 46, 13, m);
    }
  };
  for (const [x, y] of [[w / 2, h / 2], [0, 0], [w, 0], [0, h], [w, h]]) place(x, y, motif);
  for (const [x, y] of [[w / 2, 0], [w / 2, h], [0, h / 2], [w, h / 2]]) place(x, y, filler);
  return c;
}

// Border and corners, laid out as on the cover.
function gilding(W) {
  const [c, g] = sheet(W, H);
  const line = (y, t) => g.fillRect(0, y, W, t);
  for (const flip of [1, -1]) {
    g.save();
    if (flip < 0) {
      g.translate(0, H);
      g.scale(1, -1);
    }
    line(0, 4);
    line(8, 1.5);
    line(RIM - 3, 1.5);
    line(RIM + 1, 4);
    g.save();
    g.translate(W / 2, (RIM + 6) / 2);
    g.scale(EDGE * 0.82, EDGE * 0.82);
    runner(g, 0, 0, W / (EDGE * 0.82) + 20, 90, 0);
    g.restore();
    for (const m of [1, -1]) {
      const [t, q] = sheet(300 * EDGE, 370 * EDGE);
      q.scale(EDGE, EDGE);
      corner(q);
      g.save();
      if (m < 0) {
        g.translate(W, 0);
        g.scale(-1, 1);
      }
      g.drawImage(t, 0, RIM + 6);
      g.restore();
    }
    g.restore();
  }
  return c;
}

let weave;
let gilt;

export function paintBand(c, t, share) {
  const W = lengthFor(share);
  weave ??= cloth();
  if (gilt?.width !== W) gilt = gilding(W);
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const ground = g.createLinearGradient(0, 0, 0, H);
  ground.addColorStop(0, t.mid);
  ground.addColorStop(1, t.deep);
  g.fillStyle = ground;
  g.fillRect(0, 0, W, H);
  const pool = (x, y, r, a) => {
    const p = g.createRadialGradient(x, y, 0, x, y, r);
    p.addColorStop(0, t.light);
    p.addColorStop(1, 'transparent');
    g.globalAlpha = a;
    g.fillStyle = p;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 1;
  };
  pool(W * 0.19, H * 0.5, W * 0.3, 0.9);
  pool(W * 0.93, H * 0.4, W * 0.26, 0.9);
  // the cloth: tone on tone
  g.save();
  g.globalAlpha = 0.46;
  g.translate(W / 2 - weave.width / 2, H / 2 - weave.height / 2);
  g.fillStyle = g.createPattern(tint(weave, t.sheen), 'repeat');
  g.fillRect(-W, -H, W * 3, H * 3);
  g.restore();
  // quieter behind the words
  const v = g.createLinearGradient(0, 0, W, 0);
  for (const [p, a] of [[0, 0.3], [0.12, 0], [0.3, 0.15], [0.45, 0.5], [0.75, 0.46], [0.94, 0.05], [1, 0.25]]) v.addColorStop(p, `rgba(0,0,0,${a})`);
  g.fillStyle = v;
  g.fillRect(0, 0, W, H);
  // a darker ground under the border, then the gilding pressed into it
  g.fillStyle = 'rgba(0,0,0,.32)';
  g.fillRect(0, 0, W, RIM);
  g.fillRect(0, H - RIM, W, RIM);
  g.globalAlpha = 0.7;
  g.drawImage(tint(gilt, '#000'), 1.5, 2.5);
  g.globalAlpha = 1;
  g.drawImage(tint(gilt, (q) => {
    const l = q.createLinearGradient(0, 0, W, H * 0.6);
    for (const [p, col] of [[0, '#a87732'], [0.14, '#ecc97e'], [0.34, '#b58338'], [0.55, '#f2d592'], [0.76, '#b98a3e'], [0.92, '#f0cf86'], [1, '#a87732']]) l.addColorStop(p, col);
    return l;
  }), 0, 0);
}
