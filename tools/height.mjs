// Étape 1 : relief brut + érosion hydraulique -> .cache/<monde>/height.f32. Usage : node tools/height.mjs [island|desert]
import fs from 'node:fs';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { clamp, writePNG } from './lib.mjs';
import { N, CELL, WORLDS } from './worlds.mjs';

if (!isMainThread) { const { name, h, j0, j1 } = workerData, f = WORLDS[name].height; for (let j = j0; j < j1; j++) for (let i = 0; i < N; i++) h[j * N + i] = f((i / N) * 2 - 1, (j / N) * 2 - 1); parentPort.postMessage(1); }
else {
  const name = process.argv[2] ?? 'island', W = WORLDS[name], h = new Float32Array(new SharedArrayBuffer(N * N * 4)), rows = []; for (let j = 0; j < N; j += 64) rows.push(j);
  await Promise.all(Array.from({ length: Math.min(8, os.cpus().length - 1) }, async () => { while (rows.length) { const j0 = rows.pop(); await new Promise((ok, ko) => new Worker(new URL(import.meta.url), { workerData: { name, h, j0, j1: j0 + 64 } }).on('message', ok).on('error', ko)); } }));

  // Érosion par gouttelettes
  const rng = (() => { let s = 1234567; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296; })();
  const R = 3, brush = []; let wsum = 0;
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const d = Math.hypot(x, y); if (d < R) { brush.push([y * N + x, R - d]); wsum += R - d; } }
  for (const b of brush) b[1] /= wsum;
  const flow = new Float32Array(N * N);
  for (let n = 0; n < W.drops; n++) {
    let x = R + 1 + rng() * (N - 2 * R - 3), y = R + 1 + rng() * (N - 2 * R - 3), dx = 0, dy = 0, sp = 1, water = 1, sed = 0;
    if (h[(y | 0) * N + (x | 0)] < 1) continue;
    for (let k = 0; k < 90; k++) {
      const xi = x | 0, yi = y | 0, o = yi * N + xi, u = x - xi, v = y - yi;
      const a = h[o], b = h[o + 1], c = h[o + N], d = h[o + N + 1];
      const gx = (b - a) * (1 - v) + (d - c) * v, gy = (c - a) * (1 - u) + (d - b) * u, H = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
      dx = dx * 0.06 - gx * 0.94; dy = dy * 0.06 - gy * 0.94; const l = Math.hypot(dx, dy); if (l < 1e-6) break;
      dx /= l; dy /= l; x += dx; y += dy;
      if (x < R + 1 || y < R + 1 || x > N - R - 2 || y > N - R - 2) break;
      const o2 = (y | 0) * N + (x | 0), u2 = x - (x | 0), v2 = y - (y | 0);
      const H2 = h[o2] * (1 - u2) * (1 - v2) + h[o2 + 1] * u2 * (1 - v2) + h[o2 + N] * (1 - u2) * v2 + h[o2 + N + 1] * u2 * v2;
      const dh = H2 - H; flow[o] += water;
      const cap = Math.max(-dh / CELL * 20, 0.25) * sp * water * 1.6;
      if (sed > cap || dh > 0) {
        const dep = dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.25; sed -= dep;
        h[o] += dep * (1 - u) * (1 - v); h[o + 1] += dep * u * (1 - v); h[o + N] += dep * (1 - u) * v; h[o + N + 1] += dep * u * v;
      } else {
        const er = Math.min((cap - sed) * 0.22, -dh);
        for (const [k2, w] of brush) h[o + k2] -= er * w; sed += er;
      }
      sp = Math.sqrt(Math.max(0, sp * sp - dh * 0.35)); sp = Math.min(sp, 9); water *= 0.975;
      if (H2 < 0) break;
    }
  }
  // Rive franche : fond qui plonge vite (évite le z-fighting mer/terre au loin)
  for (let i = 0; i < N * N; i++) if (h[i] < 0.5) h[i] = Math.max(-90, (h[i] - 0.5) * 2.2);
  fs.mkdirSync(`.cache/${name}`, { recursive: true }); fs.writeFileSync(`.cache/${name}/height.f32`, Buffer.from(h.buffer)); fs.writeFileSync(`.cache/${name}/flow.f32`, Buffer.from(flow.buffer));

  // Aperçu ombré
  const P = 1024, img = new Uint8Array(P * P * 3);
  for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
    const o = j * 2 * N + i * 2, e = h[o], s = clamp(0.6 + (h[Math.min(o + 1, N * N - 1)] - e + (h[Math.min(o + N, N * N - 1)] - e)) * 0.035), k = (j * P + i) * 3;
    const c = e < 0 ? [20, 50, 90] : W.sea ? (e < 25 ? [190, 200, 140] : e < 200 ? [120, 160, 100] : e < 1500 ? [150, 135, 110] : [240, 240, 240]) : e < 70 ? [214, 184, 130] : e < 200 ? [205, 160, 110] : e < 500 ? [190, 120, 80] : [160, 120, 100];
    for (let q = 0; q < 3; q++) img[k + q] = c[q] * (e < 0 ? 1 : s);
  }
  writePNG(`.cache/${name}/preview.png`, P, P, img); let mx = 0; for (const e of h) mx = Math.max(mx, e); console.log(name, 'max', mx);
}
