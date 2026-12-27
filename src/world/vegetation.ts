import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyAerial } from './atmosphere';
import type { Terrain } from './terrain';
import { rng, V } from '../util';

const TILE = 150, _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), UP = V(0, 1, 0);
const colored = (g: THREE.BufferGeometry, lo: number, hi: number, y0: number, y1: number) => { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); const p = g.attributes.position, c = new Float32Array(p.count * 3), a = new THREE.Color(lo), b = new THREE.Color(hi), t = new THREE.Color(); for (let i = 0; i < p.count; i++) { t.lerpColors(a, b, Math.max(0, Math.min(1, (p.getY(i) - y0) / (y1 - y0)))); c.set([t.r, t.g, t.b], i * 3); } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };

/** Arbres instanciés autour de la caméra (sens de la vitesse à basse altitude) + villages */
export class Vegetation {
  group = new THREE.Group(); extra: [number, number, number][] = []; private conif: THREE.InstancedMesh; private broad: THREE.InstancedMesh; private tiles = new Map<string, Float32Array>(); private last = ''; private R: number; private houses?: THREE.InstancedMesh; private dry = false;
  constructor(private ter: Terrain, private max: number) {
    this.R = max > 4000 ? 9 : 6; const mat = applyAerial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }), (s) => { s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\nfloat dq = distance(instanceMatrix[3].xyz, cameraPosition); transformed *= smoothstep(${(this.R * TILE).toFixed(1)}, ${(this.R * TILE * 0.72).toFixed(1)}, dq);`); }, 'tree');
    this.conif = new THREE.InstancedMesh(undefined, mat, max); this.broad = new THREE.InstancedMesh(undefined, mat, max); for (const m of [this.conif, this.broad]) { m.frustumCulled = false; m.count = 0; this.group.add(m); }
  }
  /** Adapte la flore et les villages au monde chargé dans le terrain */
  setWorld() {
    const ter = this.ter; this.dry = ter.name === 'desert'; this.tiles.clear(); this.invalidate(); const [c, b] = this.dry ? this.arid() : this.temperate(); this.conif.geometry.dispose(); this.broad.geometry.dispose(); this.conif.geometry = c; this.broad.geometry = b;
    let hg: THREE.BufferGeometry; const wall = new THREE.BoxGeometry(9, 5.5, 12); wall.translate(0, 2.2, 0);
    if (this.dry) { const bx = (w: number, h: number, d: number, x: number, y: number, z: number, lo: number, hi: number) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return colored(g, lo, hi, 0, 5); }; hg = mergeGeometries([bx(9, 5.5, 12, 0, 2.2, 0, 0x7d5f42, 0xb08c64), bx(9.6, 0.7, 12.6, 0, 5.1, 0, 0xa88560, 0xb8946c), bx(5, 3.4, 5.2, 1.8, 6.4, -3, 0x8a6a4a, 0xa88560), bx(12, 2.4, 0.5, 5, 0.9, 8.6, 0x7d5f42, 0x9c7a56), bx(0.5, 2.4, 9, 10.8, 0.9, 4.4, 0x7d5f42, 0x9c7a56), bx(1.3, 2.5, 0.2, 0, 1, 6.05, 0x20180f, 0x2b2218)])!; }
    else { const roof = new THREE.CylinderGeometry(0.01, 6.6, 3.4, 4, 1); roof.rotateY(Math.PI / 4); roof.scale(1.08, 1, 1.42); roof.translate(0, 6.5, 0); hg = mergeGeometries([colored(wall, 0x9a8c74, 0xcabda2, 0, 5), colored(roof, 0x5a2f1e, 0x7d4630, 5, 8)])!; }
    hg.computeVertexNormals(); if (this.houses) { this.houses.removeFromParent(); this.houses.geometry.dispose(); }
    const H = ter.data.houses, hm = (this.houses = new THREE.InstancedMesh(hg, applyAerial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), undefined, 'house'), H.length)), R = rng(8), col = new THREE.Color(); H.forEach(([x, z, r, s], i) => { hm.setMatrixAt(i, _m.compose(V(x, ter.ground(x, z) - 0.6, z), _q.setFromAxisAngle(UP, r), V(s, s * (0.8 + R() * 0.6), s))); hm.setColorAt(i, col.setScalar(0.75 + R() * 0.4)); }); hm.frustumCulled = false; this.group.add(hm);
  }
  private temperate() {
    const cone = (r: number, h: number, y: number, s: number) => { const g = new THREE.ConeGeometry(r, h, s, 1, true); g.translate(0, y + h / 2, 0); const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) < y + 0.1) { const k = 0.8 + 0.4 * Math.abs(Math.sin(i * 2.4)); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); } g.computeVertexNormals(); return g; };
    const c = mergeGeometries([colored(cone(2.6, 5, 1.5, 7), 0x0f1a0b, 0x2b3c1a, 1.5, 6), colored(cone(2.0, 4.6, 4.4, 7), 0x141f0e, 0x33461f, 4, 9), colored(cone(1.3, 4.4, 7.4, 6), 0x1a2712, 0x3d5226, 7, 12)])!;
    const blob = (r: number, x: number, y: number, z: number) => { const g = new THREE.IcosahedronGeometry(r, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.86 + 0.28 * Math.abs(Math.sin(p.getX(i) * 5 + p.getY(i) * 7 + p.getZ(i) * 3)); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.85, p.getZ(i) * k); } const nn = g.attributes.normal; for (let i = 0; i < p.count; i++) { const v = V(p.getX(i), p.getY(i) * 1.2 + r * 0.25, p.getZ(i)).normalize(); nn.setXYZ(i, v.x, v.y, v.z); } g.translate(x, y, z); return colored(g, 0x1a240e, 0x4c5a28, y - r, y + r); };
    const trunk = new THREE.CylinderGeometry(0.25, 0.4, 3.4, 5, 1, true); trunk.translate(0, 1.5, 0); const b = mergeGeometries([blob(3, 0, 5.6, 0), blob(2.1, 1.8, 4.6, 0.8), blob(1.9, -1.5, 4.9, -1.1), colored(trunk, 0x2a2118, 0x3a2e20, 0, 3)])!;
    return [c, b];
  }
  /** Buissons d'épineux et palmiers dattiers */
  private arid() {
    const tuft = (r: number, x: number, z: number) => { const g = new THREE.IcosahedronGeometry(r, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.7 + 0.5 * Math.abs(Math.sin(p.getX(i) * 9 + p.getZ(i) * 11 + p.getY(i) * 5)); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.62 + r * 0.4, p.getZ(i) * k); } g.translate(x, 0, z); g.computeVertexNormals(); return colored(g, 0x3b3a20, 0x7c7a4c, 0, r * 1.2); };
    const shrub = mergeGeometries([tuft(1.5, 0, 0), tuft(1.05, 1.5, 0.7), tuft(0.9, -1.2, 1.1)])!, frond = (a: number, up: number) => { const g = new THREE.PlaneGeometry(1.25, 4.6, 2, 5), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const t = (p.getY(i) + 2.3) / 4.6, x = p.getX(i) * Math.sin(Math.min(1, t * 1.15 + 0.12) * Math.PI) * 1.05; p.setXYZ(i, x, up * t * 2.2 - t * t * 3.1 - Math.abs(x) * 0.35, t * 4.2); } g.rotateY(a); g.translate(0, 9.6, 0); g.computeVertexNormals(); return colored(g, 0x2f3d17, 0x66743a, 7, 10.5); };
    const trunk = new THREE.CylinderGeometry(0.2, 0.34, 9.8, 6, 3, true), tp = trunk.attributes.position; for (let i = 0; i < tp.count; i++) tp.setX(i, tp.getX(i) + Math.sin((tp.getY(i) + 4.9) * 0.16) * 0.7 - 0.7); trunk.translate(0, 4.7, 0);
    const palm = mergeGeometries([colored(trunk, 0x3a2c1c, 0x6b5638, 0, 9), ...Array.from({ length: 13 }, (_, i) => frond((i / 13) * 6.283 + (i % 3) * 0.2, 0.55 + (i % 3) * 0.42))])!; return [shrub, palm];
  }
  private tile(i: number, j: number) {
    const k = i + ',' + j; let t = this.tiles.get(k); if (t) return t; const R = rng((i * 73856093) ^ (j * 19349663)), o: number[] = [], n = this.max > 4000 ? 34 : 22;
    for (let q = 0; q < n; q++) { const x = (i + R()) * TILE, z = (j + R()) * TILE, f = this.ter.forestAt(x, z), r = R(), s = 0.75 + R() * 0.75; if (f < 0.25 + r * 0.5) { if (r > 0.03 || f > 0.2) continue; } const y = this.ter.height(x, z); if (y < (this.dry ? 1.2 : 4)) continue; o.push(x, y - (this.dry ? 0.15 : 0.4), z, s * (this.dry ? 0.8 : 1), this.dry ? (y < 22 && R() < 0.62 ? 1 : 0) : R() < Math.min(1, y / 700) + 0.15 ? 0 : 1); }
    t = new Float32Array(o); if (this.tiles.size > 1400) this.tiles.clear(); this.tiles.set(k, t); return t;
  }
  update(p: THREE.Vector3) {
    const i = Math.floor(p.x / TILE), j = Math.floor(p.z / TILE), high = p.y > 3200, k = high ? 'x' : i + ',' + j; if (k === this.last) return; this.last = k; let a = 0, b = 0;
    if (!high) { const put = (x: number, y: number, z: number, s: number, t: number) => { _m.makeRotationY(x * 0.7 + z); _m.scale(V(s, s * (0.9 + ((x * 7.3) % 1) * 0.2), s)); _m.setPosition(x, y, z); if (t && b < this.max) this.broad.setMatrixAt(b++, _m); else if (!t && a < this.max) this.conif.setMatrixAt(a++, _m); };
      for (const [x, z, s] of this.extra) put(x, this.ter.height(x, z) - 0.2, z, s * 1.3, 1);
      const R = this.R; for (let r = 0; r <= R; r++) for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (Math.max(Math.abs(x), Math.abs(y)) === r && Math.hypot(x, y) <= R) { const t = this.tile(i + x, j + y); for (let q = 0; q < t.length; q += 5) put(t[q], t[q + 1], t[q + 2], t[q + 3], t[q + 4]); } }
    this.conif.count = a; this.broad.count = b; this.conif.instanceMatrix.needsUpdate = this.broad.instanceMatrix.needsUpdate = true;
  }
  invalidate() { this.last = ''; }
}
