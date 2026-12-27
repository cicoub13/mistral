import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyAerial } from '../world/atmosphere';
import { model } from '../models';
import { rng, smooth } from '../util';

// Habillage des modèles GLB : livrées, réacteurs, emports, gouvernes, hélices. Avant = -Z, haut = +Y, mètres.
type G = THREE.BufferGeometry;
type P3 = [number, number, number];

const cyl = (r0: number, r1: number, z0: number, z1: number, seg = 16): G => { const g = new THREE.CylinderGeometry(r1, r0, z1 - z0, seg, 1); g.rotateX(Math.PI / 2); g.translate(0, 0, (z0 + z1) / 2); g.deleteAttribute('uv'); return g; };

// ---------- livrées ----------
interface Livery { base: string; belly: string; camo?: string[]; scale: number; size: number; draw: (top: CanvasRenderingContext2D, side: CanvasRenderingContext2D, k: number) => void }
function paint(l: Livery) {
  const S = l.size, mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c.getContext('2d')!; }, top = mk(), side = mk(), R = rng(42), k = S / l.scale;
  for (const [c, isTop] of [[top, 1], [side, 0]] as const) {
    c.fillStyle = l.base; c.fillRect(0, 0, S, S);
    if (l.camo) for (let i = 0; i < 46; i++) { c.fillStyle = l.camo[i % l.camo.length]; c.beginPath(); const x = R() * S, y = R() * S, s = S * (0.05 + R() * 0.09); for (let a = 0; a < 5; a++) c.lineTo(x + Math.cos(a * 1.256 + R()) * s * (0.5 + R()), y + Math.sin(a * 1.256 + R()) * s * (0.5 + R())); c.fill(); }
    // variations de teinte par panneau
    for (let i = 0; i < 420; i++) { const w = S * (0.012 + R() * 0.06), h = S * (0.012 + R() * 0.05); c.fillStyle = R() > 0.5 ? `rgba(255,255,255,${R() * 0.045})` : `rgba(0,0,0,${R() * 0.06})`; c.fillRect(Math.round((R() * S) / 16) * 16, Math.round((R() * S) / 16) * 16, w, h); }
    // lignes de structure et rivets
    c.lineWidth = Math.max(1, S / 1400);
    for (let i = 0; i < 150; i++) { const v = R() > 0.45, x = Math.round((R() * S) / 22) * 22, y = Math.round((R() * S) / 22) * 22, L = S * (0.03 + R() * 0.16); c.strokeStyle = `rgba(12,14,18,${0.28 + R() * 0.3})`; c.beginPath(); c.moveTo(x, y); c.lineTo(v ? x : x + L, v ? y + L : y); c.stroke(); c.fillStyle = 'rgba(15,18,22,.28)'; for (let q = 0; q < L; q += S / 170) c.fillRect((v ? x + S / 400 : x + q) | 0, (v ? y + q : y + S / 400) | 0, S / 1024, S / 1024); }
    for (let i = 0; i < 26; i++) { c.strokeStyle = 'rgba(12,14,18,.45)'; c.strokeRect(R() * S, R() * S, S * (0.01 + R() * 0.02), S * (0.01 + R() * 0.02)); }
    // coulures dans le sens du vent
    for (let i = 0; i < 170; i++) { const x = R() * S, y = R() * S, L = S * (0.02 + R() * 0.1), g = isTop ? c.createLinearGradient(x, y, x, y + L) : c.createLinearGradient(x, y, x + L, y); const a = 0.05 + R() * 0.16; g.addColorStop(0, `rgba(25,22,18,${a})`); g.addColorStop(1, 'rgba(25,22,18,0)'); c.fillStyle = g; isTop ? c.fillRect(x, y, S * (0.001 + R() * 0.004), L) : c.fillRect(x, y, L, S * (0.001 + R() * 0.003)); }
  }
  l.draw(top, side, k);
  return [top, side].map((c) => { const t = new THREE.CanvasTexture(c.canvas); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 8; return t; });
}
/** Matériau peau : projection planaire dessus/côtés en espace objet, relief tiré de la luminance */
function skinMaterial(l: Livery) {
  const [t, s] = paint(l), belly = new THREE.Color(l.belly);
  const m = new THREE.MeshStandardMaterial({ roughness: 0.54, metalness: 0.16 });
  return applyAerial(m, (sh) => {
    Object.assign(sh.uniforms, { uTop: { value: t }, uSide: { value: s }, uBelly: { value: belly } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vO, vON;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvO = position; vON = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vO, vON; uniform sampler2D uTop, uSide; uniform vec3 uBelly;
      vec3 skin(){ vec3 n = normalize(vON); float w = smoothstep(.45, .75, abs(n.x)); const float S = ${l.scale.toFixed(1)}; vec3 a = texture2D(uTop, vec2(vO.x, vO.z) / S + .5).rgb;
        vec2 q = vec2(vO.z / S + .5, .36 - vO.y / S); if (n.x > 0.) q.y += .5; vec3 b = texture2D(uSide, q).rgb; float lo = smoothstep(-.25, -.7, n.y); return mix(mix(a, b, w), uBelly * (.5 + .5 * a / max(max(a.r, a.g), .05)), lo * (1. - w) * .8); }
      vec3 skinN(vec3 N, vec3 P, float h, float k){ vec3 sx = dFdx(P), sy = dFdy(P), r1 = cross(sy, N), r2 = cross(N, sx); float d = dot(sx, r1); vec3 g = sign(d) * (dFdx(h) * r1 + dFdy(h) * r2); return normalize(abs(d) * N - k * g); }`)
      .replace('#include <map_fragment>', 'vec3 sk = skin(); float skl = dot(sk, vec3(.33)); diffuseColor.rgb = sk;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor += (.18 - skl) * .35;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = skinN(normal, -vViewPosition, skl, .035);');
  }, 'skin' + l.base);
}

const star = (c: CanvasRenderingContext2D, x: number, y: number, r: number) => { c.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, q = i & 1 ? r * 0.4 : r; c.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } c.closePath(); c.fillStyle = '#a02a26'; c.strokeStyle = '#d8d4c8'; c.lineWidth = r * 0.16; c.fill(); c.stroke(); };

const SU27: Livery = { base: '#6f8394', belly: '#93a5b2', camo: ['#4b5e6e', '#8b9ca8', '#5a6c7a'], scale: 24, size: 1024, draw: (t, s, k) => {
    const X = (x: number) => (x + 12) * k; star(t, X(-5), X(3.3), 0.6 * k); star(t, X(5), X(3.3), 0.6 * k); t.fillStyle = 'rgba(200,204,206,.92)'; t.fillRect(X(-0.8), X(-12), 1.6 * k, 2.4 * k);
    for (const h of [0, 0.5]) { const Y = (y: number) => (0.36 + h) * 1024 - y * k; star(s, X(7.4), Y(1.1), 0.45 * k); s.fillStyle = 'rgba(200,204,206,.92)'; s.fillRect(0, Y(1.2), 2.4 * k, 2.4 * k); }
} };
const MIRAGE5: Livery = { base: '#a98c62', belly: '#9aa6ab', camo: ['#7d6340', '#6c6a45', '#b99b70'], scale: 17, size: 1024, draw: (t, s, k) => {
  const X = (x: number) => (x + 8.5) * k; star(t, X(-2.6), X(4.2), 0.42 * k); star(t, X(2.6), X(4.2), 0.42 * k); t.fillStyle = '#1f2122'; t.fillRect(X(-0.6), 0, 1.2 * k, 2.1 * k);
  for (const h of [0, 0.5]) { const Y = (y: number) => (0.36 + h) * 1024 - y * k; star(s, X(6), Y(1.35), 0.32 * k); s.fillStyle = '#1f2122'; s.fillRect(0, Y(1), 2.1 * k, 2 * k); }
} };

// ---------- types ----------
export type JetType = 'rafale' | 'm2000' | 'typhoon' | 'su27' | 'as' | 'mirage5' | 'tu95' | 'transall' | 'mi24';
interface Def { glb: string; /** tuyères : x, y, z, rayon */ noz: [number, number, number, number][]; /** saumon d'aile droit */ tip: P3; stores: P3[]; /** demi-longueur */ nose: number; tint?: number; skin?: { l: Livery; on: RegExp }; canopy?: { at: P3; r: P3 }; fixed?: RegExp }
const sym = (...p: P3[]): P3[] => p.flatMap(([x, y, z]) => [[-x, y, z], [x, y, z]] as P3[]), two = (x: number, y: number, z: number, r: number): Def['noz'] => [[-x, y, z, r], [x, y, z, r]];
export const DEFS: Record<JetType, Def> = {
  rafale: { glb: 'rafale', noz: two(0.815, 0.035, 6.9, 0.38), tip: [5.5, -0.6, 5], nose: 7.6, tint: 0xa4abb2, stores: sym([5.72, -0.63, 3.6], [4.38, -0.98, 3.2], [1.95, -1.05, 2.6]) },
  m2000: { glb: 'm2000', noz: [[0, -0.52, 7.2, 0.5]], tip: [4.5, -1.15, 5.4], nose: 7.2, stores: sym([3.3, -1.45, 3.4], [2.2, -1.5, 2.2]) },
  typhoon: { glb: 'typhoon', noz: two(0.46, -0.41, 6.93, 0.44), tip: [5.45, -0.6, 5.3], nose: 8, tint: 0xb4bcc2, fixed: /elev/, stores: sym([4.6, -0.88, 2.9], [3.5, -0.92, 2.1], [2.4, -0.95, 1.3]) },
  su27: { glb: 'su27', noz: two(1.14, -1.6, 8.9, 0.5), tip: [7.1, -0.9, 3.8], nose: 10.9, stores: [], skin: { l: SU27, on: /^(Camo|White)$/ } },
  as: { glb: 'su27', noz: two(1.14, -1.6, 8.9, 0.5), tip: [7.1, -0.9, 3.8], nose: 10.9, stores: [] },
  mirage5: { glb: 'mirage5', noz: [[0, -0.22, 7.5, 0.45]], tip: [4.1, -0.65, 5.7], nose: 7.8, stores: [], skin: { l: MIRAGE5, on: /texture/ }, canopy: { at: [0, 0.02, -2.95], r: [0.4, 0.46, 1.15] } },
  tu95: { glb: 'tu95', noz: [], tip: [24.8, 0.4, 8], nose: 24, stores: [], tint: 0xc4cacd },
  transall: { glb: 'transall', noz: [], tip: [19.8, 1.6, -3], nose: 16, stores: [], tint: 0xd0d0cc },
  mi24: { glb: 'mi24', noz: [], tip: [3.4, 0, 0], nose: 9, stores: [] },
};

// ---------- matériaux ----------
let M: { glass: THREE.Material; metal: THREE.Material; store: THREE.Material } | undefined;
const mats = () => (M ??= {
  glass: applyAerial(new THREE.MeshStandardMaterial({ color: 0x1d2220, roughness: 0.04, metalness: 0.8, transparent: true, opacity: 0.72, envMapIntensity: 1.3 })),
  metal: applyAerial(new THREE.MeshStandardMaterial({ color: 0x4a4440, roughness: 0.38, metalness: 0.92, side: THREE.DoubleSide })),
  store: applyAerial(new THREE.MeshStandardMaterial({ color: 0xa9adae, roughness: 0.45, metalness: 0.15 })),
});
let pan: THREE.Texture | undefined;
/** Tôlerie carrelable (lignes de structure, rivets, coulures vers l'arrière) autour du gris neutre */
function panels() {
  if (pan) return pan; const S = 1024, cv = document.createElement('canvas'); cv.width = cv.height = S; const c = cv.getContext('2d')!, R = rng(9); c.fillStyle = '#808080'; c.fillRect(0, 0, S, S);
  for (let i = 0; i < 260; i++) { c.fillStyle = `rgba(${R() > 0.5 ? 255 : 0},${R() > 0.5 ? 255 : 0},0,${R() * 0.03})`; const v = R() > 0.5 ? 255 : 0; c.fillStyle = `rgba(${v},${v},${v},${R() * 0.07})`; c.fillRect(((R() * 16) | 0) * 64, ((R() * 16) | 0) * 64, 64 * (1 + ((R() * 3) | 0)), 64 * (1 + ((R() * 3) | 0))); }
  for (let i = 0; i < 46; i++) { const v = R() > 0.5, x = ((R() * 32) | 0) * 32, y = ((R() * 32) | 0) * 32, L = 64 + R() * 400; c.fillStyle = 'rgba(0,0,0,.42)'; c.fillRect(x, y, v ? 1.6 : L, v ? L : 1.6); c.fillStyle = 'rgba(0,0,0,.26)'; for (let q = 6; q < L; q += 12) c.fillRect(v ? x + 5 : x + q, v ? y + q : y + 5, 2, 2); }
  for (let i = 0; i < 150; i++) { const x = R() * S, y = R() * S, L = 40 + R() * 190, g = c.createLinearGradient(0, y, 0, y + L); g.addColorStop(0, `rgba(0,0,0,${0.06 + R() * 0.17})`); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(x, y, 1.5 + R() * 6, L); }
  pan = new THREE.CanvasTexture(cv); pan.wrapS = pan.wrapT = THREE.RepeatWrapping; pan.anisotropy = 8; return pan;
}
/** Texture d'origine + tôlerie en projection planaire : le détail reste net de près */
function detail(src: THREE.MeshStandardMaterial, tint = 0xffffff) {
  const m = src.clone(); m.color.multiply(new THREE.Color(tint)); m.transparent = false; m.depthWrite = true; if (!m.roughnessMap) m.roughness = Math.min(m.roughness, 0.62);
  return applyAerial(m, (s) => { s.uniforms.uPan = { value: panels() }; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vO, vON;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvO = position; vON = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vO, vON; uniform sampler2D uPan;').replace('#include <map_fragment>', '#include <map_fragment>\nvec3 pw = abs(normalize(vON)); diffuseColor.rgb *= .3 + 1.4 * texture2D(uPan, (pw.x > .62 ? vO.yz : vO.xz) / 6.5).r;'); }, 'jet');
}
const skins = new Map<Livery, THREE.Material>(), done = new Map<string, THREE.Material>();
function material(type: JetType, src: THREE.MeshStandardMaterial): THREE.Material {
  const key = `${type}/${src.uuid}`, D = DEFS[type]; let m = done.get(key); if (m) return m;
  if (/glass|trans/i.test(src.name)) m = mats().glass; else if (D.skin?.on.test(src.name)) { if (!skins.has(D.skin.l)) skins.set(D.skin.l, skinMaterial(D.skin.l)); m = skins.get(D.skin.l)!; } else if (/exhaust/.test(src.name) || (type === 'mirage5' && src.name === 'DefaultWhite')) m = mats().metal; else m = detail(src, D.tint);
  done.set(key, m); return m;
}

const FLAME = { vs: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fs: `varying vec2 vUv; uniform float uK, uTime; void main(){ float l = clamp(vUv.y, 0., 1.); float x = abs(vUv.x - .5) * 2.; float fl = .9 + .1*sin(uTime*71. + l*9.) ; float d = pow(max(0., cos(l * 38. - uTime * 2.)), 3.) * exp(-l * 3.6) * smoothstep(.75, .0, x);
  float w = mix(.92, .25, l); float body = smoothstep(w, w*.1, x) * pow(1. - l, 1.5); vec3 c = mix(vec3(.35,.42,1.), vec3(1.,.42,.12), smoothstep(.0,.6,l)) * body * 5.5 + vec3(1.,.72,.42) * d * 8.; gl_FragColor = vec4(c * uK * fl, 0.); }` };
const flameGeo = (() => { const g: G[] = []; for (let i = 0; i < 3; i++) { const p = new THREE.PlaneGeometry(1, 1, 1, 8); p.translate(0, 0.5, 0); p.rotateX(Math.PI / 2); p.rotateZ((i * Math.PI) / 3); g.push(p); } return mergeGeometries(g)!; })();

export function missileGeo(L = 3.1, r = 0.08): G { const p: G[] = [cyl(r, r, -L / 2 + 0.35, L / 2, 12), cyl(0.012, r, -L / 2, -L / 2 + 0.35, 12)]; for (let i = 0; i < 4; i++) for (const [z, s, c] of [[L * 0.42, 0.24, 0.32], [L * 0.02, 0.13, 0.9]]) { const b = new THREE.BoxGeometry(s, 0.012, c); b.translate(r + s / 2, 0, z); b.rotateZ((i * Math.PI) / 2 + Math.PI / 4); p.push(b); } return mergeGeometries(p.map(plain))!; }
function plain(g: G): G { for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]); return g; }
const KIND: [RegExp, string][] = [[/canard/, 'canard'], [/elevL/, 'elevL'], [/elevR/, 'elevR'], [/rudder/, 'rudder'], [/prop/, 'prop'], [/rotor/, 'rotor'], [/tail/, 'tail']], X = new THREE.Vector3(1, 0, 0), HINGE = new THREE.Vector3(0, 0.99, 0.14);
export class JetModel {
  root = new THREE.Group(); stores: THREE.Mesh[] = []; def: Def; private mv: { m: THREE.Object3D; kind: string }[] = []; private flames: THREE.Mesh[] = []; private glow: THREE.Mesh[] = []; private k = { value: 0 }; private s = { e: 0, a: 0, r: 0 };
  constructor(public type: JetType, time: { value: number }, shadows = false) {
    const D = (this.def = DEFS[type]), add = (g: G, mt: THREE.Material, to: THREE.Object3D = this.root) => { const o = new THREE.Mesh(g, mt); o.castShadow = o.receiveShadow = shadows; if (mt.transparent) { o.renderOrder = 8; o.castShadow = false; } to.add(o); return o; };
    for (const [name, part] of Object.entries(model(D.glb))) { const h = new THREE.Group(); h.position.copy(part.pivot); for (const q of part.meshes) add(q.g, material(type, q.m), h); this.root.add(h); const kind = KIND.find(([r]) => r.test(name))?.[1]; if (kind && !D.fixed?.test(name)) this.mv.push({ m: h, kind }); }
    if (D.canopy) { const c = new THREE.SphereGeometry(1, 24, 12); c.scale(...D.canopy.r); c.translate(...D.canopy.at); add(c, mats().glass); }
    const fm = new THREE.ShaderMaterial({ uniforms: { uK: this.k, uTime: time }, vertexShader: FLAME.vs, fragmentShader: FLAME.fs, transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true });
    fm.blending = THREE.CustomBlending; fm.blendSrc = THREE.OneFactor; fm.blendDst = THREE.OneFactor;
    for (const n of D.noz) { const f = new THREE.Mesh(flameGeo, fm); f.position.set(n[0], n[1], n[2] - 0.15); f.renderOrder = 12; this.root.add(f); this.flames.push(f); const d = new THREE.Mesh(new THREE.CircleGeometry(n[3] * 1.05, 20), new THREE.MeshBasicMaterial({ color: 0x000000 })); d.position.set(n[0], n[1], n[2] - 0.45); this.root.add(d); this.glow.push(d); }
    const sg = missileGeo(); for (const s of D.stores) { const o = add(sg, mats().store); o.position.set(...s); this.stores.push(o); }
  }
  /** pitch/roll/yaw : commandes -1..1 ; thrust 0..1 ; ab : postcombustion 0..1 */
  animate(pitch: number, roll: number, yaw: number, thrust: number, ab: number, dt: number) {
    const s = this.s, q = 1 - Math.exp(-10 * dt); s.e += (pitch - s.e) * q; s.a += (roll - s.a) * q; s.r += (yaw - s.r) * q;
    for (const { m, kind } of this.mv) { if (kind === 'prop') m.rotation.z += dt * 19; else if (kind === 'rotor') m.rotation.y += dt * 23; else if (kind === 'tail') m.rotation.x += dt * 41; else m.quaternion.setFromAxisAngle(kind === 'rudder' ? HINGE : X, kind === 'canard' ? s.e * 0.35 : kind === 'rudder' ? -s.r * 0.35 : -s.e * 0.28 + (kind === 'elevL' ? s.a : -s.a) * 0.3); }
    this.k.value = ab; this.flames.forEach((f, i) => { const r = this.def.noz[i][3] * 2.35; f.visible = ab > 0.02; f.scale.set(r, r, (2.2 + 4.2 * ab) * (0.55 + r * 0.5)); });
    const h = smooth(0.2, 1, thrust) * 0.16 + ab * 9; for (const g of this.glow) (g.material as THREE.MeshBasicMaterial).color.setRGB(h, h * 0.42, h * 0.16);
  }
}
