// Étape 2 : à partir de .cache/<monde>/height.f32 (tools/height.mjs), produit public/world/<monde>/*. Usage : node tools/gen-world.mjs [island|desert]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import sharp from 'sharp';
import { clamp, smooth, mix, fbm, worley, hash2 } from './lib.mjs';
import { N, WORLD, CELL, WORLDS, canyon, canyonDist, desertZones } from './worlds.mjs';

const A = 4096, D = 512, NAME = isMainThread ? process.argv[2] ?? 'island' : workerData.world, W = WORLDS[NAME], SITES = W.sites, OUT = `public/world/${NAME}/`, CACHE = `.cache/${NAME}/`;
const toW = (px) => (px / 1024 - 0.5) * WORLD;

// ---------- pixels d'albédo + masques (parallélisé par bandes) ----------
const lin = (c) => c; // palette directement en sRGB
const FIELDS = [[122, 112, 74], [98, 104, 58], [84, 98, 52], [142, 130, 84], [112, 101, 66], [92, 108, 60], [150, 138, 98], [76, 88, 46], [120, 110, 74], [104, 116, 66]];
function shade(h, flow, ao, roads, j0, j1, alb, msk) {
  const at = (i, j) => h[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)];
  for (let j = j0; j < j1; j++) for (let i = 0; i < A; i++) {
    const hx = i / 2 - 0.25, hy = j / 2 - 0.25, x0 = Math.floor(hx), y0 = Math.floor(hy), u = hx - x0, v = hy - y0;
    const a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
    const e = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
    const gx = (at(x0 + 1, y0) - at(x0 - 1, y0)) / (2 * CELL), gy = (at(x0, y0 + 1) - at(x0, y0 - 1)) / (2 * CELL), sl = Math.hypot(gx, gy);
    const X = i * 10, Y = j * 10, o = (j * A + i) * 3;
    const n1 = fbm(X / 2600, Y / 2600, 4, 40), n2 = fbm(X / 420, Y / 420, 4, 50), n3 = fbm(X / 60, Y / 60, 3, 60), sp = hash2(i, j, 5) - 0.5;
    let r, g, bl, forest = 0, rock = 0;
    if (e < -1) { const t = clamp(-e / 14); r = mix(150, 40, t); g = mix(148, 62, t); bl = mix(112, 60, t); }
    else {
      // prairie : sèche en bas, verte en vallée, brune en altitude
      const wet = clamp(0.5 + n1 * 0.9 + n2 * 0.35 - sl * 0.5), alt = smooth(900, 1700, e + n2 * 260);
      r = mix(mix(134, 82, wet), 118, alt); g = mix(mix(122, 94, wet), 108, alt); bl = mix(mix(80, 48, wet), 78, alt);
      // cultures
      const fm = smooth(0.105, 0.05, sl) * smooth(210, 130, e) * smooth(9, 16, e) * smooth(-0.32, -0.18, n1 + n2 * 0.25);
      if (fm > 0.02) {
        const rg = worley(X / 2300, Y / 2300, 90), an = rg[2] * 3.14, ca = Math.cos(an), sa = Math.sin(an);
        const wx = X + n2 * 22, wy = Y + n2 * 22, U = wx * ca + wy * sa, V = wy * ca - wx * sa;
        const fh = 95 + 90 * hash2(Math.floor(rg[2] * 999), 1), rw = Math.floor(V / fh), fw = 150 + 230 * hash2(rw, 3), off = hash2(rw, 9) * fw, co = Math.floor((U + off) / fw);
        const id = hash2(rw * 7 + 13, co * 3 + 1, Math.floor(rg[2] * 999)), F = FIELDS[Math.floor(id * FIELDS.length)];
        const ev = Math.min(V / fh - rw, 1 - (V / fh - rw)) * fh, eu = Math.min((U + off) / fw - co, 1 - ((U + off) / fw - co)) * fw, ed = Math.min(ev, eu);
        const row = 1 + 0.05 * Math.sin((id > 0.5 ? U : V) * 0.21), t = 1 + n3 * 0.13;
        let fr = F[0] * row * t, fg = F[1] * row * t, fb = F[2] * row * t;
        if (ed < 9) { const hd = hash2(rw, co, 21) > 0.45 && n3 > -0.25; if (hd) { fr = 52; fg = 62; fb = 34; forest = 0.55 * fm; } else { fr = 148; fg = 134; fb = 104; } }
        r = mix(r, fr, fm); g = mix(g, fg, fm); bl = mix(bl, fb, fm);
      }
      // forêt
      const tl = smooth(1750, 1350, e + n2 * 300) * smooth(0.95, 0.72, sl) * smooth(7, 16, e);
      const f = tl * smooth(0.0, 0.1, n1 * 0.55 + n2 * 0.5 + n3 * 0.16 + smooth(140, 420, e) * 0.34 - fm * 0.42 - 0.02);
      const cn = 1 + sp * 0.34 + n3 * 0.3, con = smooth(300, 1000, e);
      r = mix(r, mix(58, 40, con) * cn, f); g = mix(g, mix(68, 53, con) * cn, f); bl = mix(bl, mix(36, 34, con) * cn, f); forest = Math.max(forest, f);
      // éboulis + falaises
      rock = smooth(0.62, 0.95, sl + n3 * 0.16 + n2 * 0.1); const scree = smooth(0.42, 0.62, sl + n2 * 0.2) * smooth(1100, 1600, e) * (1 - rock);
      const st = 0.86 + 0.16 * Math.sin((e + n2 * 60) * 0.085) + n3 * 0.22 + sp * 0.1;
      r = mix(r, 124 * st, Math.max(rock, scree * 0.7)); g = mix(g, 116 * st, Math.max(rock, scree * 0.7)); bl = mix(bl, 105 * st, Math.max(rock, scree * 0.7)); forest *= 1 - rock;
      // neige
      const sn = smooth(1780, 2050, e + n2 * 330 + n1 * 200) * smooth(1.0, 0.68, sl + n3 * 0.12);
      r = mix(r, 236, sn); g = mix(g, 240, sn); bl = mix(bl, 247, sn); if (sn > 0.4) { forest *= 1 - sn; rock *= 1 - sn; }
      // rivières
      const fl = flow[clamp(Math.round(hy), 0, N - 1) * N + clamp(Math.round(hx), 0, N - 1)], rv = smooth(900, 2600, fl) * (1 - sn) * smooth(0.5, 0.25, sl);
      r = mix(r, 62, rv * 0.8); g = mix(g, 72, rv * 0.8); bl = mix(bl, 66, rv * 0.8);
      // plage
      const bc = smooth(8.5, 4.5, e + n3 * 3) * smooth(0.35, 0.15, sl); r = mix(r, 196 + n3 * 16, bc); g = mix(g, 180 + n3 * 14, bc); bl = mix(bl, 142 + n3 * 12, bc); forest *= 1 - bc;
      const rd = roads[(j >> 1) * N + (i >> 1)] ; if (rd) { const q = rd / 255; r = mix(r, 96, q); g = mix(g, 94, q); bl = mix(bl, 90, q); forest *= 1 - q; }
      const t = 1 + n3 * 0.1 + sp * 0.07; r *= t; g *= t; bl *= t;
    }
    alb[o] = clamp(lin(r), 0, 255); alb[o + 1] = clamp(lin(g), 0, 255); alb[o + 2] = clamp(lin(bl), 0, 255);
    if (!(i & 1) && !(j & 1)) { const m = ((j >> 1) * N + (i >> 1)); msk[m * 3] = forest * 255; msk[m * 3 + 1] = rock * 255; msk[m * 3 + 2] = ao[m] * 255; }
  }
}

const STRATA = [[164, 98, 64], [178, 118, 80], [138, 78, 54], [186, 142, 104], [156, 88, 58], [170, 124, 92], [128, 74, 56]];
function shadeDesert(h, flow, ao, roads, j0, j1, alb, msk) {
  const at = (i, j) => h[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)], mx = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)], S = Object.values(SITES);
  for (let j = j0; j < j1; j++) for (let i = 0; i < A; i++) {
    const hx = i / 2 - 0.25, hy = j / 2 - 0.25, x0 = Math.floor(hx), y0 = Math.floor(hy), u = hx - x0, v = hy - y0;
    const e = at(x0, y0) * (1 - u) * (1 - v) + at(x0 + 1, y0) * u * (1 - v) + at(x0, y0 + 1) * (1 - u) * v + at(x0 + 1, y0 + 1) * u * v;
    const gx = (at(x0 + 1, y0) - at(x0 - 1, y0)) / (2 * CELL), gy = (at(x0, y0 + 1) - at(x0, y0 - 1)) / (2 * CELL), sl = Math.hypot(gx, gy), X = i * 10, Y = j * 10, wx = X - WORLD / 2, wz = Y - WORLD / 2, o = (j * A + i) * 3;
    const n1 = fbm(X / 2600, Y / 2600, 4, 40), n2 = fbm(X / 420, Y / 420, 4, 50), n3 = fbm(X / 60, Y / 60, 3, 60), sp = hash2(i, j, 5) - 0.5, z = desertZones(wx, wz); let c, forest = 0, rock = 0;
    if (e < -1) c = mx([118, 106, 78], [52, 62, 50], clamp(-e / 9));
    else {
      // sable, reg caillouteux, sel
      c = mx([184, 152, 110], [148, 122, 94], clamp(0.5 + n1 * 1.2 + n2 * 0.7)); c = mx(c, [128, 106, 86], smooth(0.12, 0.42, n2 * 0.7 + n3 * 0.35 - n1 * 0.4) * 0.6);
      const du = z.erg * smooth(46, 78, e + 16 * n2); c = mx(c, [196, 154, 102], Math.max(z.erg * 0.55, du)); c = mx(c, [208, 200, 184], z.salt * smooth(-0.35, 0.1, n1 * 0.6 + n2 * 0.4 + 0.22));
      c = mx(c, mx([172, 116, 78], [150, 98, 70], clamp(0.5 + n2 * 1.4)), smooth(130, 240, e + n2 * 60) * (1 - z.erg));
      // strates des falaises
      rock = smooth(0.42, 0.78, sl + n3 * 0.14 + n2 * 0.08) * (1 - z.erg * 0.85); const q = (e + 26 * n2 + 7 * n3) / 23, k = Math.floor(q), f = smooth(0.25, 0.75, q - k), id = (m) => STRATA[Math.floor(hash2(m, 5, 9) * STRATA.length)], st = mx(id(k), id(k + 1), f), sh = 0.9 + 0.2 * n3 + 0.12 * sp + 0.1 * Math.sin(q * 11); c = mx(c, st.map((t) => t * sh), rock);
      const hi = smooth(620, 1000, e + n2 * 200); c = mx(c, [126, 104, 88].map((t) => t * (0.9 + 0.3 * n3)), hi * 0.7);
      // oueds, buissons, berges cultivées
      const fl = flow[clamp(Math.round(hy), 0, N - 1) * N + clamp(Math.round(hx), 0, N - 1)], wd = smooth(160, 900, fl) * smooth(0.45, 0.2, sl); c = mx(c, [194, 168, 128], wd * 0.75); forest = Math.max(0, smooth(60, 260, fl) * smooth(0.02, 0.3, n3 + n2 * 0.6) * smooth(0.4, 0.2, sl) * 0.45 * (1 - z.erg));
      const [cd, ca] = e < 40 ? canyonDist(wx, wz) : [9e3, 0], bank = smooth(330, 150, cd + n2 * 130) * smooth(26, 12, e) * smooth(0.4, 0.2, sl); if (bank > 0.01) { const id2 = hash2(Math.floor((wx + n2 * 60) / 130), Math.floor((wz + n2 * 60) / 90), 4); c = mx(c, id2 > 0.62 ? [92, 104, 56] : id2 > 0.3 ? [108, 112, 64] : [142, 126, 84], bank * 0.9); forest = Math.max(forest, bank * (0.35 + 0.6 * smooth(-0.1, 0.25, n3 + n2 * 0.5))); }
      // cultures à pivot central
      if (e < 130 && z.erg < 0.3 && z.plateau < 0.3 && z.salt < 0.3) { const P = 860, ci = Math.floor(wx / P), cj = Math.floor(wz / P), r0 = hash2(ci, cj, 31), px = (ci + 0.5) * P, pz = (cj + 0.5) * P, d = Math.hypot(wx - px, wz - pz); if (r0 > 0.62 && d < 390 && canyonDist(px, pz)[0] < 5200 && canyonDist(px, pz)[0] > 900 && Math.abs(H2(at, px, pz)) < 0.045 && !S.some((s) => Math.hypot(s.x - px, s.z - pz) < s.flat * 1.6 + 500)) { const t = hash2(ci, cj, 32), an = Math.atan2(wz - pz, wx - px) + t * 6, col = t > 0.72 ? [150, 128, 84] : t > 0.36 ? [84, 104, 48] : [104, 118, 58], w = smooth(388, 380, d), rg = 1 + 0.07 * Math.sin(d * 0.24) - (an % 1.57 < 0.012 ? 0.3 : 0) + 0.12 * n3; c = mx(c, col.map((q2) => q2 * rg), w); if (d > 376 && d < 384) c = mx(c, [168, 142, 104], 0.6); } }
      forest *= 1 - rock; const rd = roads[(j >> 1) * N + (i >> 1)]; if (rd) { c = mx(c, [112, 104, 94], rd / 255); forest *= 1 - rd / 255; }
      const b = ((Math.abs(wx) / 20480) ** 4 + (Math.abs(wz) / 20480) ** 4) ** 0.25; c = mx(c, [176, 146, 106], smooth(0.86, 0.99, b)); const t = 1 + n3 * 0.1 + sp * 0.07; c = c.map((q2) => q2 * t); void ca;
    }
    for (let q = 0; q < 3; q++) alb[o + q] = clamp(c[q], 0, 255);
    if (!(i & 1) && !(j & 1)) { const m = (j >> 1) * N + (i >> 1); msk[m * 3] = forest * 255; msk[m * 3 + 1] = rock * 255; msk[m * 3 + 2] = ao[m] * 255; }
  }
}
/** Pente moyenne autour d'un point du monde */
function H2(at, x, z) { const i = Math.round((x / WORLD + 0.5) * N), j = Math.round((z / WORLD + 0.5) * N); return Math.max(Math.abs(at(i + 14, j) - at(i - 14, j)), Math.abs(at(i, j + 14) - at(i, j - 14))) / (28 * CELL); }

// ---------- tuiles de détail : 4 couches empilées (forêt, herbe, roche, sol) ; RG = normale, B = luminance ----------
const PHOTO = { island: [null, 'aerial_grass_rock', 'aerial_rocks_02', 'aerial_ground_rock'], desert: [null, 'aerial_sand', 'rocky_terrain_03', 'aerial_ground_rock'] }[NAME]; // Poly Haven, CC0
async function detail(layer, buf) {
  if (PHOTO[layer]) { const raw = (f) => sharp(`.cache/tex/${PHOTO[layer]}/${f}.jpg`).resize(D, D).removeAlpha().raw().toBuffer(), [c, n] = await Promise.all([raw('diff'), raw('nor_gl')]), L = new Float32Array(D * D); for (let i = 0; i < D * D; i++) L[i] = (c[i * 3] * 0.4 + c[i * 3 + 1] * 0.4 + c[i * 3 + 2] * 0.2) / 255;
    // retire les grandes taches de la photo pour que la répétition ne se voie pas
    const R = 40, low = new Float32Array(D * D), t = new Float32Array(D * D); for (let j = 0; j < D; j++) { let q = 0; for (let i = -R; i <= R; i++) q += L[j * D + ((i + D) % D)]; for (let i = 0; i < D; i++) { t[j * D + i] = q; q += L[j * D + ((i + R + 1) % D)] - L[j * D + ((i - R + D) % D)]; } } for (let i = 0; i < D; i++) { let q = 0; for (let j = -R; j <= R; j++) q += t[((j + D) % D) * D + i]; for (let j = 0; j < D; j++) { low[j * D + i] = q / (2 * R + 1) ** 2; q += t[((j + R + 1) % D) * D + i] - t[((j - R + D) % D) * D + i]; } }
    const k = layer === 1 ? 1.7 : 1.2; for (let i = 0; i < D * D; i++) { const o = (layer * D * D + i) * 3; buf[o] = clamp(128 + (n[i * 3] - 128) * k, 0, 255); buf[o + 1] = clamp(128 - (n[i * 3 + 1] - 128) * k, 0, 255); buf[o + 2] = 255 * clamp(0.5 + (L[i] / low[i] - 1) * 0.62); } return; }
  const H = new Float32Array(D * D), L = new Float32Array(D * D); // canopée procédurale
  for (let j = 0; j < D; j++) for (let i = 0; i < D; i++) { const x = i / D, y = j / D, a = worley(x * 26, y * 26, 3, 26), b = worley(x * 52, y * 52, 4, 52), c1 = Math.sqrt(clamp(1 - a[0] * a[0] * 2.2)), c2 = Math.sqrt(clamp(1 - b[0] * b[0] * 2.4)), h = Math.max(c1 * (0.7 + 0.3 * a[2]), c2 * 0.62) + 0.12 * fbm(x * 64, y * 64, 2, 8, 64); H[j * D + i] = h; L[j * D + i] = 0.25 + 0.55 * h + 0.2 * (a[2] - 0.5); }
  const g = (i, j) => H[((j + D) % D) * D + ((i + D) % D)]; for (let j = 0; j < D; j++) for (let i = 0; i < D; i++) { const nx = (g(i - 1, j) - g(i + 1, j)) * 9, ny = (g(i, j - 1) - g(i, j + 1)) * 9, l = Math.hypot(nx, ny, 1), o = (j * D + i) * 3; buf[o] = (nx / l * 0.5 + 0.5) * 255; buf[o + 1] = (ny / l * 0.5 + 0.5) * 255; buf[o + 2] = clamp(L[j * D + i]) * 255; }
}
// ---------- bruit 3D pour les nuages ----------
function cloudNoise(buf) {
  const S = 64, w3 = (x, y, z, per, s) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z); let m = 9; const w = (n) => ((n % per) + per) % per;
    for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const k = w(xi + a) + 57 * w(yi + b), q = w(zi + c), dx = xi + a + hash2(k, q, s) - x, dy = yi + b + hash2(k, q, s + 1) - y, dz = zi + c + hash2(k, q, s + 2) - z; m = Math.min(m, dx * dx + dy * dy + dz * dz);
    } return clamp(1 - Math.sqrt(m));
  };
  for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const X = x / S, Y = y / S, Z = z / S, o = (z * S * S + y * S + x) * 2;
    buf[o] = 255 * clamp(w3(X * 4, Y * 4, Z * 4, 4, 1) * 0.625 + w3(X * 8, Y * 8, Z * 8, 8, 5) * 0.25 + w3(X * 16, Y * 16, Z * 16, 16, 9) * 0.125);
    buf[o + 1] = 255 * clamp(w3(X * 9, Y * 9, Z * 9, 9, 21) * 0.6 + w3(X * 18, Y * 18, Z * 18, 18, 25) * 0.4);
  }
}

if (!isMainThread) {
  const w = workerData;
  if (w.job === 'shade') (W.sea ? shade : shadeDesert)(w.h, w.flow, w.ao, w.roads, w.j0, w.j1, w.alb, w.msk);
  if (w.job === 'detail') await detail(w.layer, w.buf);
  if (w.job === 'cloud') cloudNoise(w.buf);
  parentPort.postMessage(1);
} else {
  const sab = (T, n) => new T(new SharedArrayBuffer(n * T.BYTES_PER_ELEMENT));
  const load = (f) => { const b = fs.readFileSync(f), s = sab(Float32Array, N * N); new Uint8Array(s.buffer).set(b); return s; };
  const h = load(CACHE + 'height.f32'), flow = load(CACHE + 'flow.f32');
  const H = (x, z) => h[clamp(Math.round((z / WORLD + 0.5) * N), 0, N - 1) * N + clamp(Math.round((x / WORLD + 0.5) * N), 0, N - 1)];

  // Aplanissement des sites
  for (const [name, s] of Object.entries(SITES)) { if (!s.flat) continue;
    if (!s.y) { let t = 0; for (let k = 0; k < 64; k++) t += H(s.x + Math.cos(k) * s.flat * (k % 8) / 8, s.z + Math.sin(k) * s.flat * (k % 8) / 8); s.y = Math.round(t / 64); }
    const cs = Math.cos(s.rot), sn = Math.sin(s.rot);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = (i / N - 0.5) * WORLD - s.x, z = (j / N - 0.5) * WORLD - s.z, d = Math.hypot(x, z); if (d > s.flat * 2.4) continue;
      let tgt = s.y; const lx = x * cs + z * sn, lz = -x * sn + z * cs;
      if (name === 'port') tgt = lx > 20 ? -40 : s.y; // quai rectiligne
      const o = j * N + i, w = name === 'port' ? smooth(s.flat * 1.9, s.flat * 1.05, Math.hypot(lx * (lx > 0 ? 0.75 : 1), lz)) : smooth(s.flat * 2.2, s.flat, d);
      h[o] = mix(h[o], tgt, w); flow[o] *= 1 - w;
    }
  }
  // Villages (maisons 3D instanciées) et routes
  const rng = (() => { let k = 0; return () => hash2(++k, 77, 3); })();
  const roads = sab(Uint8Array, N * N), houses = [], P = SITES;
  const stamp = (x, z, rad) => { const ci = (x / WORLD + 0.5) * N, cj = (z / WORLD + 0.5) * N, R = Math.ceil(rad / CELL) + 1; for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const a = Math.round(ci) + i, b = Math.round(cj) + j, dd = Math.hypot(a - ci, b - cj) * CELL, q = 255 * clamp(1.4 - dd / rad); const o = b * N + a; if (q > roads[o]) roads[o] = q; } };
  const road = (ax, az, bx, bz, s) => { const L = Math.hypot(bx - ax, bz - az), nx = -(bz - az) / L, nz = (bx - ax) / L, pts = []; for (let t = 0; t <= L; t += 8) { const q = Math.sin((t / L) * Math.PI), o = q * 900 * fbm(t / 3500, s, 3, 200); const x = ax + (bx - ax) * t / L + nx * o, z = az + (bz - az) * t / L + nz * o; if (H(x, z) > 3) stamp(x, z, 15); if (t % 160 === 0) pts.push([Math.round(x), Math.round(z)]); } return pts; };
  const paths = {};
  if (W.sea) { road(P.port.x - 300, P.port.z, P.airbase.x + 900, P.airbase.z, 1); road(P.port.x - 300, P.port.z - 200, P.hq.x - 300, P.hq.z + 300, 2); road(P.airbase.x, P.airbase.z - 900, P.hq.x - 700, P.hq.z, 3); road(P.airbase.x - 900, P.airbase.z, toW(430), toW(760), 4); road(toW(430), toW(760), toW(560), toW(850), 5); } else { const a = P.refinery, b = P.desertbase; paths.convoy = road(a.x - 700, a.z, b.x + 1150, b.z, 1); road(a.x + 600, a.z, 19000, 7500, 2); road(b.x - 900, b.z, -15500, 5200, 3); road(b.x, b.z + 300, -2500, 13800, 4); road(a.x, a.z - 500, 13500, 3600, 5); }
  let v = 0;
  for (let k = 0; k < 4000 && v < 16; k++) {
    const cx = toW(200 + rng() * 650), cz = toW(250 + rng() * 620), e = H(cx, cz), g = Math.hypot(H(cx + 150, cz) - H(cx - 150, cz), H(cx, cz + 150) - H(cx, cz - 150));
    if (e < 15 || e > 420 || g > 26 || (!W.sea && desertZones(cx, cz).erg > 0.1) || Object.values(P).some((s) => Math.hypot(s.x - cx, s.z - cz) < s.flat * 2.2) || houses.some((q) => Math.hypot(q[0] - cx, q[1] - cz) < 2600)) continue;
    v++; const n = 40 + rng() * 60, an = rng() * 3.14;
    for (let q = 0; q < n; q++) { const rr = Math.sqrt(rng()) * (90 + n * 2.2), t = rng() * 6.28, lx = Math.round(Math.cos(t) * rr / 26) * 26 + rng() * 6, lz = Math.round(Math.sin(t) * rr / 34) * 34 + rng() * 6; const x = cx + lx * Math.cos(an) - lz * Math.sin(an), z = cz + lx * Math.sin(an) + lz * Math.cos(an); houses.push([Math.round(x), Math.round(z), +(an + (rng() > 0.5 ? 1.57 : 0)).toFixed(2), +(0.8 + rng() * 0.7).toFixed(2)]); }
    road(cx, cz, cx + 700 * Math.cos(an), cz + 700 * Math.sin(an), v + 20); road(cx, cz, cx - 700 * Math.cos(an), cz - 700 * Math.sin(an), v + 40);
  }
  // Occlusion ambiante approchée (écart à la moyenne locale, 2 échelles)
  const blur = (src, r) => { const t = new Float32Array(N * N), o = new Float32Array(N * N); for (let j = 0; j < N; j++) { let s = 0; for (let i = -r; i < N; i++) { s += src[j * N + Math.min(N - 1, i + r)] - (i - r - 1 >= 0 ? src[j * N + i - r - 1] : 0); if (i >= 0) t[j * N + i] = s / (2 * r + 1); } } for (let i = 0; i < N; i++) { let s = 0; for (let j = -r; j < N; j++) { s += t[Math.min(N - 1, j + r) * N + i] - (j - r - 1 >= 0 ? t[(j - r - 1) * N + i] : 0); if (j >= 0) o[j * N + i] = s / (2 * r + 1); } } return o; };
  const b1 = blur(h, 4), b2 = blur(h, 20), ao = sab(Float32Array, N * N);
  for (let i = 0; i < N * N; i++) ao[i] = clamp(0.92 - Math.max(0, b1[i] - h[i]) * 0.011 - Math.max(0, b2[i] - h[i]) * 0.0024 + Math.max(0, h[i] - b1[i]) * 0.004, 0.25, 1);

  // Hauteurs 2048² : résidus de prédiction planaire, octets séparés, gzip
  const Q = new Uint16Array(N * N).map((_, i) => Math.round((clamp(h[i], -100, 4000) + 100) * 8)), res = new Uint8Array(N * N * 2);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const o = j * N + i, l = i ? Q[o - 1] : 0, u = j ? Q[o - N] : 0, ul = i && j ? Q[o - N - 1] : 0, d = Q[o] - (l + u - ul), z = d >= 0 ? d * 2 : -d * 2 - 1; res[o] = z & 255; res[N * N + o] = z >> 8; }
  fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(OUT + 'height.bin', zlib.gzipSync(res, { level: 9 }));
  if (!W.sea) paths.canyon = canyon.filter((_, i) => i % 4 === 0).map((p) => p.map(Math.round));
  fs.writeFileSync(OUT + 'world.json', JSON.stringify({ sites: SITES, houses, paths }));

  const alb = sab(Uint8Array, A * A * 3), msk = sab(Uint8Array, N * N * 3), det = sab(Uint8Array, D * D * 4 * 3), cl = sab(Uint8Array, 64 ** 3 * 2);
  const run = (d) => new Promise((ok, ko) => new Worker(new URL(import.meta.url), { workerData: { ...d, world: NAME } }).on('message', ok).on('error', ko));
  const jobs = []; for (let j = 0; j < A; j += 256) jobs.push({ job: 'shade', h, flow, ao, roads, j0: j, j1: j + 256, alb, msk });
  for (let l = 0; l < 4; l++) jobs.push({ job: 'detail', layer: l, buf: det }); jobs.push({ job: 'cloud', buf: cl });
  await Promise.all(Array.from({ length: 6 }, async () => { while (jobs.length) await run(jobs.pop()); }));
  fs.writeFileSync('public/world/clouds.bin', cl); const img = (buf, w, hh) => sharp(Buffer.from(buf.buffer), { raw: { width: w, height: hh, channels: 3 } });
  await Promise.all([img(alb, A, A).webp({ quality: 80, effort: 4 }).toFile(OUT + 'albedo.webp'), img(alb, A, A).resize(2048).webp({ quality: 82 }).toFile(OUT + 'albedo-2k.webp'), img(msk, N, N).webp({ quality: 84 }).toFile(OUT + 'masks.webp'), img(det, D, D * 4).webp({ quality: 90, smartSubsample: true }).toFile(OUT + 'detail.webp'), img(alb, A, A).resize(1100).jpeg().toFile(CACHE + 'alb-small.jpg')]);
  console.log(SITES, 'maisons', houses.length, 'villages', v);
}
