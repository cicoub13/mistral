import zlib from 'node:zlib';
import fs from 'node:fs';

export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;

export function hash2(x, y, s = 0) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const G = [];
for (let i = 0; i < 256; i++) { const a = (i / 256) * Math.PI * 2; G.push(Math.cos(a), Math.sin(a)); }
/** Bruit de Perlin 2D (gradient), ~[-1,1]. per = période entière pour le rendre tuilable. */
export function perlin(x, y, s = 0, per = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const w = per ? (n) => ((n % per) + per) % per : (n) => n;
  const g = (ix, iy, dx, dy) => { const k = ((hash2(w(ix), w(iy), s) * 256) | 0) * 2; return G[k] * dx + G[k + 1] * dy; };
  const a = g(xi, yi, fx, fy), b = g(xi + 1, yi, fx - 1, fy), c = g(xi, yi + 1, fx, fy - 1), d = g(xi + 1, yi + 1, fx - 1, fy - 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.5;
}
export function fbm(x, y, oct, s = 0, per = 0, gain = 0.5) {
  let a = 1, f = 1, sum = 0, n = 0;
  for (let i = 0; i < oct; i++) { sum += a * perlin(x * f, y * f, s + i * 17, per * f); n += a; a *= gain; f *= 2; }
  return sum / n;
}
export function ridged(x, y, oct, s = 0) {
  let a = 1, f = 1, sum = 0, n = 0, prev = 1;
  for (let i = 0; i < oct; i++) {
    let r = 1 - Math.abs(perlin(x * f, y * f, s + i * 31)); r *= r;
    sum += a * r * prev; n += a; prev = clamp(r * 1.4); a *= 0.5; f *= 2.03;
  }
  return sum / n;
}
/** Worley tuilable : renvoie [d1, d2, idCellule] */
export function worley(x, y, s = 0, per = 0) {
  const xi = Math.floor(x), yi = Math.floor(y); let d1 = 9, d2 = 9, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = xi + i, cy = yi + j, wx = per ? ((cx % per) + per) % per : cx, wy = per ? ((cy % per) + per) % per : cy;
    const dx = cx + hash2(wx, wy, s) - x, dy = cy + hash2(wx, wy, s + 7) - y, d = Math.sqrt(dx * dx + dy * dy);
    if (d < d1) { d2 = d1; d1 = d; id = hash2(wx, wy, s + 13); } else if (d < d2) d2 = d;
  }
  return [d1, d2, id];
}

const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = (b) => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
/** Écrit un PNG RGB 8 bits. */
export function writePNG(file, w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { // filtre "Sub"
    const o = y * (w * 3 + 1); raw[o] = 1;
    for (let i = 0; i < w * 3; i++) raw[o + 1 + i] = rgb[y * w * 3 + i] - (i >= 3 ? rgb[y * w * 3 + i - 3] : 0);
  }
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(8); o.writeUInt32BE(d.length); o.writeUInt32BE(crc(b), 4); return Buffer.concat([o.subarray(0, 4), b, o.subarray(4)]); };
  const hd = Buffer.alloc(13); hd.writeUInt32BE(w); hd.writeUInt32BE(h, 4); hd[8] = 8; hd[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hd), chunk('IDAT', zlib.deflateSync(raw, { level: 7 })), chunk('IEND', Buffer.alloc(0))]));
}
