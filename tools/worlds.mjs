// Description des théâtres d'opérations, partagée par height.mjs et gen-world.mjs
import { clamp, smooth, mix, fbm, ridged, perlin, worley, hash2 } from './lib.mjs';
export const N = 2048, WORLD = 40960, CELL = WORLD / N;
const toW = (px) => (px / 1024 - 0.5) * WORLD;
const segDist = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)); return [Math.hypot(px - ax - dx * t, py - ay - dy * t), t]; };

// ---------- île de Kessel ----------
function island(x, y) {
  const wx = x + 0.09 * fbm(x * 3, y * 3, 4, 1), wy = y + 0.09 * fbm(x * 3, y * 3, 4, 2);
  const r = Math.hypot(wx * 1.02, wy * 1.12) + 0.2 * fbm(x * 1.6 + 5, y * 1.6, 4, 3);
  // golfe côté est
  const bay = 1 - smooth(0.12, 0.36, Math.hypot((wx - 0.78) * 0.75, (wy - 0.22) * 1.35)), m = smooth(0.92, 0.74, r) * (1 - bay);
  // chaîne de montagnes
  const [d1, t1] = segDist(wx, wy, -0.62, -0.05, 0.1, -0.5), [d2] = segDist(wx, wy, 0.1, -0.5, 0.52, -0.38), [d3] = segDist(wx, wy, -0.62, -0.05, -0.45, 0.4);
  const mm = clamp(Math.exp(-(d1 * d1) / 0.028) * (0.85 + 0.3 * t1) + Math.exp(-(d2 * d2) / 0.02) * 0.75 + Math.exp(-(d3 * d3) / 0.014) * 0.6);
  const rg = ridged(wx * 3.2 + 3, wy * 3.2, 8, 5), hills = fbm(wx * 4.5, wy * 4.5, 7, 9) * 0.5 + 0.5;
  const plains = smooth(-0.2, 0.35, fbm(wx * 2.2 + 9, wy * 2.2, 3, 12)); // zones vallonnées ou plates
  const e = 14 + 45 * hills + plains * 330 * hills * hills + mm * (300 + 2500 * rg * (0.55 + 0.45 * mm));
  return mix(-90, e, m) + 6 * perlin(x * 60, y * 60, 77) * m;
}

// ---------- désert du Tassar ----------
/** Axe du canyon (Catmull-Rom, mètres) : du nord-ouest au sud-est, virages larges pour rester volable */
const CP = [[-19500, -9200], [-15800, -7600], [-13200, -9100], [-10300, -7900], [-8600, -5000], [-5600, -4300], [-3300, -6300], [-300, -6100], [1500, -3300], [4400, -2200], [7000, -300], [10200, 300], [13600, 2300], [16800, 2700], [19800, 4300]];
export const canyon = []; for (let i = 0; i < CP.length - 1; i++) for (let k = 0; k < 16; k++) { const t = k / 16, p = [CP[Math.max(0, i - 1)], CP[i], CP[i + 1], CP[Math.min(CP.length - 1, i + 2)]]; canyon.push([0, 1].map((q) => 0.5 * (2 * p[1][q] + (p[2][q] - p[0][q]) * t + (2 * p[0][q] - 5 * p[1][q] + 4 * p[2][q] - p[3][q]) * t * t + (3 * p[1][q] - p[0][q] - 3 * p[2][q] + p[3][q]) * t ** 3))); }
export const canyonDist = (X, Z) => { let b = 1e9, at = 0; for (let i = 0; i < canyon.length - 1; i++) { const a = canyon[i], c = canyon[i + 1]; if (Math.abs(a[0] - X) > b + 500 && Math.abs(c[0] - X) > b + 500) continue; const [d, t] = segDist(X, Z, a[0], a[1], c[0], c[1]); if (d < b) { b = d; at = (i + t) / canyon.length; } } return [b, at]; };
/** Gradins : falaises raides entre des paliers */
const terrace = (h, s, k) => { const q = h / s, i = Math.floor(q), f = q - i; return (i + mix(f, smooth(0.32, 0.68, f), k)) * s; };
/** Mesas isolées : une par cellule de Worley, profil plat à flancs raides et talus */
function mesas(X, Z) { const u = X / 3300, v = Z / 3300, xi = Math.floor(u), yi = Math.floor(v); let best = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const a = xi + i, b = yi + j, r0 = hash2(a, b, 71); if (r0 < 0.3) continue; const cx = (a + 0.2 + 0.6 * hash2(a, b, 72)) * 3300, cz = (b + 0.2 + 0.6 * hash2(a, b, 73)) * 3300, R = 230 + 620 * hash2(a, b, 74) ** 2, H = 130 + 260 * hash2(a, b, 75), d = Math.hypot(X - cx, Z - cz) * (1 + 0.34 * fbm(X / 620, Z / 620, 4, 76)); best = Math.max(best, H * (0.62 * smooth(R * 1.12, R * 0.9, d) + 0.38 * smooth(R * 2.3, R * 1.02, d) ** 1.6)); } return best; }
/** Dunes en croissant : crêtes asymétriques */
function dunes(X, Z) { const wx = X + 1500 * fbm(X / 5200, Z / 5200, 5, 81), wz = Z + 1500 * fbm(X / 5200, Z / 5200, 5, 82), u = (wx * 0.86 + wz * 0.5) / 760, f = u - Math.floor(u), c = f < 0.72 ? smooth(0, 0.72, f) : 1 - smooth(0.72, 1, f), s = (wx * 0.8 + wz * 0.6) / 170, g = s - Math.floor(s), c2 = f < 0.7 && g < 0.75 ? g / 0.75 : (1 - g) / 0.25; return c * 105 * smooth(-0.42, 0.45, fbm(X / 1900, Z / 1100, 4, 83)) + 5 * clamp(c2) * (1 - c); }
export const desertZones = (X, Z) => { const n = fbm(X / 5200, Z / 5200, 4, 60), plateau = smooth(-1200, 1900, -(X * 0.42 + Z * 0.9) - 900 + n * 4200), erg = smooth(3600, 6800, Z * 0.95 + X * 0.18 + n * 2600) * smooth(16500, 13500, Math.abs(X + 1500)), salt = smooth(4200, 2300, Math.hypot((X + 10500) * 0.8, Z - 4200) + n * 1500); return { plateau, erg: erg * (1 - salt), salt }; };
function desert(x, y) {
  const X = x * WORLD / 2, Z = y * WORLD / 2, { plateau, erg, salt } = desertZones(X, Z), n2 = fbm(X / 900, Z / 900, 5, 61);
  let e = 46 + 22 * fbm(X / 2600, Z / 2600, 5, 62) + 7 * n2; e += dunes(X, Z) * erg; e = mix(e, 24 + 1.2 * n2, salt);
  e += mesas(X, Z) * (1 - erg * 0.85) * (1 - salt) * (1 - plateau * 0.4) * smooth(1500, 2700, canyonDist(X, Z)[0]);
  // haut plateau gréseux, entaillé par des ravines, puis montagnes au nord
  const mt = smooth(10500, 16500, -Z + 2600 * fbm(X / 6000, Z / 6000, 3, 63)), top = 285 + 95 * fbm(X / 4200, Z / 4200, 5, 64) + 70 * (ridged(X / 2600, Z / 2600, 5, 65) - 0.5);
  const g1 = Math.abs(fbm(X / 3900, Z / 3900, 4, 84)), g2 = Math.abs(fbm(X / 1500 + 5, Z / 1500, 4, 85)), gorge = 175 * smooth(0.1, 0.012, g1) + 70 * smooth(0.1, 0.01, g2) * smooth(0.3, 0.08, g1); // réseau de ravins
  e = mix(e, terrace(Math.max(e, top - gorge), 74, 0.82), plateau) + mt * 1150 * ridged(X / 5200 + 7, Z / 5200, 7, 66);
  // canyon
  const [d0, at] = canyonDist(X, Z), w = 235 + 60 * Math.sin(at * 21) + 40 * fbm(X / 700, Z / 700, 3, 67), d = d0 + 46 * fbm(X / 330, Z / 330, 4, 68), wall = smooth(w, w + 330, d);
  const lift = smooth(1700, 500, d0) * (1 - salt) * smooth(1, 0.72, at); e = mix(e, Math.max(e, 215 + 45 * n2 + 40 * fbm(X / 2200, Z / 2200, 3, 69)), lift); // épaulement : le canyon reste encaissé
  const floor = d < 70 ? -7 : mix(-7, 7 + 5 * n2, smooth(66, 105, d)); e = mix(floor, terrace(e, 58, 0.72), Math.pow(wall, 0.8));
  const b = (x ** 4 + y ** 4) ** 0.25; return mix(e, 3.5, smooth(0.84, 1, b + 0.07 * fbm(X / 3800, Z / 3800, 4, 86))); // raccord avec la plaine infinie
}

export const WORLDS = {
  island: { height: island, drops: 2.6e6, sea: true, sites: { // rot : l'axe local +X du port pointe vers la mer
    port: { x: toW(716), z: toW(628), y: 7, rot: 0, flat: 850 }, airbase: { x: toW(575), z: toW(600), y: 0, rot: 0.35, flat: 1150 }, hq: { x: toW(850), z: toW(478), y: 0, rot: -0.2, flat: 800 } } },
  desert: { height: desert, drops: 0.9e6, sea: false, sites: { refinery: { x: 9300, z: 5200, y: 0, rot: 0.3, flat: 800 }, desertbase: { x: -3600, z: 3300, y: 0, rot: -0.25, flat: 1150 }, bridge: { x: 0, z: 0, y: 1, rot: 0, flat: 0 } } },
};
// Le pont enjambe le canyon perpendiculairement à son axe, là où il est le plus rectiligne
{ const i = 7 * 16 - 10, a = canyon[i - 3], c = canyon[i + 3], b = WORLDS.desert.sites.bridge; [b.x, b.z] = canyon[i].map(Math.round); b.rot = +(Math.atan2(c[1] - a[1], c[0] - a[0]) + Math.PI / 2).toFixed(3); }
