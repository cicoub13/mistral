// Prépare les modèles 3D : sources GLB (.cache/glb/<nom>/model.glb) -> public/models/<nom>.glb
// Repère commun : avant = -Z, haut = +Y, mètres. `node tools/models.mjs [noms]` ou `--list <nom>` pour inspecter les pièces.
import fs from 'node:fs';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { metalRough, dedup, prune, unpartition, weld, simplifyPrimitive, meshopt, textureCompress, joinPrimitives, transformMesh } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import MODELS from './models.config.mjs';

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

/** Découpe une primitive en pièces connexes (sommets soudés par position) */
function islands(prim) {
  const P = prim.getAttribute('POSITION').getArray(), ix = prim.getIndices().getArray(), n = P.length / 3, par = new Int32Array(n).map((_, i) => i), find = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; }, seen = new Map();
  for (let i = 0; i < n; i++) { const k = `${Math.round(P[i * 3] * 500)},${Math.round(P[i * 3 + 1] * 500)},${Math.round(P[i * 3 + 2] * 500)}`, j = seen.get(k); if (j === undefined) seen.set(k, i); else par[find(i)] = find(j); }
  for (let t = 0; t < ix.length; t += 3) { const a = find(ix[t]); par[find(ix[t + 1])] = a; par[find(ix[t + 2])] = a; }
  const out = new Map(); for (let t = 0; t < ix.length; t += 3) { const r = find(ix[t]); let c = out.get(r); if (!c) out.set(r, (c = { tris: [], min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] })); c.tris.push(t); for (let k = 0; k < 3; k++) for (let q = 0; q < 3; q++) { const v = P[ix[t + k] * 3 + q]; if (v < c.min[q]) c.min[q] = v; if (v > c.max[q]) c.max[q] = v; } }
  return [...out.values()];
}
const mul = (a, b) => { const o = Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };

/** Recalcule des normales lissées sous un angle seuil (après simplification sans normales) */
function crease(doc, p, deg) {
  const P = p.getAttribute('POSITION').getArray(), T = p.getAttribute('TEXCOORD_0')?.getArray(), ix = p.getIndices().getArray(), n = ix.length, pos = new Float32Array(n * 3), uv = T && new Float32Array(n * 2), nor = new Float32Array(n * 3), F = new Float32Array(n), at = new Map(), lim = Math.cos((deg * Math.PI) / 180), key = (i) => `${Math.round(P[i * 3] * 1e3)},${Math.round(P[i * 3 + 1] * 1e3)},${Math.round(P[i * 3 + 2] * 1e3)}`;
  for (let t = 0; t < n; t += 3) { const [a, b, c] = [ix[t], ix[t + 1], ix[t + 2]].map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]), u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]); F.set([u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], t); for (let k = 0; k < 3; k++) { const q = key(ix[t + k]); if (!at.has(q)) at.set(q, []); at.get(q).push(t); } }
  const len = (t) => Math.hypot(F[t], F[t + 1], F[t + 2]) || 1e-12;
  for (let i = 0; i < n; i++) { const t = i - (i % 3), v = ix[i]; pos.set([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], i * 3); if (uv) uv.set([T[v * 2], T[v * 2 + 1]], i * 2); const s = [0, 0, 0]; for (const o of at.get(key(v))) if ((F[o] * F[t] + F[o + 1] * F[t + 1] + F[o + 2] * F[t + 2]) / (len(o) * len(t)) > lim || o === t) for (let k = 0; k < 3; k++) s[k] += F[o + k]; const l = Math.hypot(...s) || 1; nor.set(s.map((q) => q / l), i * 3); }
  const B = doc.getRoot().listBuffers()[0], A = (ty, arr) => doc.createAccessor().setType(ty).setArray(arr).setBuffer(B); p.setAttribute('POSITION', A('VEC3', pos)).setAttribute('NORMAL', A('VEC3', nor)).setIndices(A('SCALAR', new Uint32Array(n).map((_, i) => i))); if (uv) p.setAttribute('TEXCOORD_0', A('VEC2', uv));
}
const centroid = (mesh) => { const c = [0, 0, 0]; let n = 0; for (const p of mesh.listPrimitives()) { const a = p.getAttribute('POSITION').getArray(), ix = p.getIndices().getArray(); for (const i of ix) { for (let k = 0; k < 3; k++) c[k] += a[i * 3 + k]; n++; } } return c.map((v) => v / n); };

async function build(name, m, list, below = 1e9) {
  const doc = await io.read(`.cache/glb/${name}/model.glb`), root = doc.getRoot(), log = (await import('@gltf-transform/core')).Logger; doc.setLogger(new log(log.Verbosity.ERROR));
  await doc.transform(metalRough(), unpartition()); const scene = root.listScenes()[0]; root.listAnimations().forEach((a) => a.dispose());
  // nœuds écartés, puis aplatissement de toutes les transformations
  const path = (n) => { const o = []; for (let p = n; p?.getName; p = p.getParentNode?.()) o.unshift(p.getName()); return o.join('/'); };
  for (const n of root.listNodes()) if (n.getMesh() && (m.nodes && !m.nodes.test(path(n)) || m.skip?.test(path(n)))) n.setMesh(null);
  const B = getBounds(scene), a = (m.yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), q = B.min.map((v, i) => (v + B.max[i]) / 2), ext = Math.abs((B.max[0] - B.min[0]) * s) + Math.abs((B.max[2] - B.min[2]) * c), k = m.scale ?? m.len / ext, y0 = m.ground ? B.min[1] : m.keepY ? 0 : q[1];
  let T = [c * k, 0, -s * k, 0, 0, k, 0, 0, s * k, 0, c * k, 0, -(q[0] * c + q[2] * s) * k, -y0 * k + (m.y ?? 0), (q[0] * s - q[2] * c) * k + (m.z ?? 0), 1];
  if (m.roll) { const r = (m.roll * Math.PI) / 180, C = Math.cos(r), S = Math.sin(r); T = mul([C, S, 0, 0, -S, C, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], T); }
  T[12] += m.x ?? 0;
  const groups = new Map(); // nom de nœud -> matériau -> primitives
  for (const n of root.listNodes()) { const mesh = n.getMesh(); if (!mesh) continue; const W = mul(T, n.getWorldMatrix()), copy = mesh.clone(); copy.listPrimitives().forEach((p) => { copy.removePrimitive(p); const z = p.clone(); for (const sem of z.listSemantics()) { z.setAttribute(sem, z.getAttribute(sem).clone()); if (!/^(POSITION|NORMAL|TEXCOORD_0)$/.test(sem)) z.setAttribute(sem, null); } if (z.getIndices()) z.setIndices(z.getIndices().clone()); copy.addPrimitive(z); }); transformMesh(copy, W);
    const part = Object.entries(m.parts ?? {}).find(([, r]) => r instanceof RegExp && r.test(path(n)))?.[0] ?? 'body';
    for (const p of copy.listPrimitives()) { if (!p.getIndices()) p.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(p.getAttribute('POSITION').getCount()).map((_, i) => i)).setBuffer(root.listBuffers()[0])); if (!groups.has(part)) groups.set(part, []); groups.get(part).push({ p, n: path(n).split('/').pop() }); } }
  for (const n of root.listNodes()) n.dispose();
  const byPart = new Map();
  for (const [part, prims] of groups) for (const { p, n } of prims) {
    const mat = p.getMaterial(), mn = mat?.getName() ?? '-', ix = p.getIndices().getArray(), keep = new Map();
    for (const isl of islands(p)) { const e = { ...isl, mat: mn, node: n, tris: isl.tris.length, size: isl.max.map((v, i) => v - isl.min[i]), mid: isl.max.map((v, i) => (v + isl.min[i]) / 2) };
      if (list) { if (e.tris >= (list === true ? 1 : list) && e.mid[1] < below && Math.max(...e.size) > 0.2) console.log(n.slice(0, 26).padEnd(26), mn.slice(0, 20).padEnd(20), String(e.tris).padStart(6), ...[0, 1, 2].map((i) => `${e.min[i].toFixed(2)}..${e.max[i].toFixed(2)}`.padStart(14))); continue; }
      if (m.drop?.(e)) continue; const to = m.pick?.(e) ?? part, cut = m.cut?.(e), P = p.getAttribute('POSITION').getArray(), put = (k, t) => { if (!keep.has(k)) keep.set(k, []); keep.get(k).push(t); };
      for (const t of isl.tris) { let c = null; if (cut) { const g = [0, 1, 2].map((i) => (P[ix[t] * 3 + i] + P[ix[t + 1] * 3 + i] + P[ix[t + 2] * 3 + i]) / 3); c = cut(...g); } put(c ?? to, t); } }
    if (list) continue;
    for (const [to, tris] of keep) { const z = p.clone(), arr = new Uint32Array(tris.length * 3); tris.forEach((t, i) => { arr[i * 3] = ix[t]; arr[i * 3 + 1] = ix[t + 1]; arr[i * 3 + 2] = ix[t + 2]; }); z.setIndices(doc.createAccessor().setType('SCALAR').setArray(arr).setBuffer(root.listBuffers()[0])); if (!byPart.has(to)) byPart.set(to, new Map()); const g = byPart.get(to), key = mat; if (!g.has(key)) g.set(key, []); g.get(key).push(z); }
  }
  if (list) return;
  m.materials?.(root.listMaterials(), doc);
  let total = 0; const tri = (p) => p.getIndices().getCount() / 3; for (const g of byPart.values()) for (const l of g.values()) for (const p of l) total += tri(p);
  for (const [part, g] of byPart) { const node = doc.createNode(part), mesh = doc.createMesh(part); node.setMesh(mesh); scene.addChild(node); 
    for (const l of g.values()) { const sem = ['POSITION', 'NORMAL', ...(l.some((p) => p.getAttribute('TEXCOORD_0')) ? ['TEXCOORD_0'] : [])]; for (const p of l) if (sem[2] && !p.getAttribute('TEXCOORD_0')) p.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(p.getAttribute('POSITION').getCount() * 2)).setBuffer(root.listBuffers()[0]));
      for (const p of l) for (const x of sem) { const at = p.getAttribute(x); if (at && !(at.getArray() instanceof Float32Array)) { const f = new Float32Array(at.getCount() * at.getElementSize()), e = []; for (let i = 0; i < at.getCount(); i++) { at.getElement(i, e); f.set(e, i * e.length); } p.setAttribute(x, doc.createAccessor().setType(at.getType()).setArray(f).setBuffer(root.listBuffers()[0])); } if (p.getMode() !== 4) p.setMode(4); }
      mesh.addPrimitive(l.length > 1 ? joinPrimitives(l) : l[0]); }
    if (m.pivots && part !== 'body') { const b = getBounds(node), piv = /rotor|prop|tail/.test(part) ? centroid(mesh) : b.min.map((v, i) => (v + b.max[i]) / 2); transformMesh(mesh, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -piv[0], -piv[1], -piv[2], 1]); node.setTranslation(piv); } }
  if (m.smooth) for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) p.setAttribute('NORMAL', null);
  await doc.transform(prune(), weld()); const ratio = Math.min(1, (m.tris ?? 20000) / total); let out = 0;
  for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) { if (ratio < 0.97) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio, error: m.error ?? 0.004 }); out += tri(p); if (m.smooth) crease(doc, p, m.smooth); }
  if (m.smooth) await doc.transform(weld());
  await doc.transform(dedup(), prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [m.tex ?? 1024, m.tex ?? 1024], quality: 84 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  fs.mkdirSync('public/models', { recursive: true }); await io.write(`public/models/${name}.glb`, doc); console.log(name.padEnd(9), `${total | 0} -> ${out | 0} tri`, `${root.listMaterials().length} mat`, `${(fs.statSync(`public/models/${name}.glb`).size / 1024) | 0} Ko`, getBounds(scene).min.map((v) => v.toFixed(1)).join(), getBounds(scene).max.map((v) => v.toFixed(1)).join());
}

const args = process.argv.slice(2);
if (args[0] === '--list') await build(args[1], MODELS[args[1]], +args[2] || true, +(args[3] ?? 1e9));
else { for (const n of args.length ? args : Object.keys(MODELS)) await build(n, MODELS[n]);
  fs.writeFileSync('src/credits.json', JSON.stringify(Object.values(MODELS).map(({ title, author, uid }) => ({ title, author, url: `https://sketchfab.com/3d-models/${uid}`, licence: 'CC BY 4.0' })), null, 1) + '\n'); }
