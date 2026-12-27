import * as THREE from 'three';
import { U, LUT_GLSL } from '../world/atmosphere';
import { rand, rng } from '../util';

/** Atlas 2×2 de volutes : RG = normale, B = turbulence, A = densité */
function puffAtlas() {
  const T = 256, S = T * 2, d = new Uint8Array(S * S * 4), R = rng(5);
  const G = 64, g = new Float32Array(G * G).map(() => R()), n2 = (x: number, y: number) => { const xi = Math.floor(x), yi = Math.floor(y); let u = x - xi, v = y - yi; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const a = (i: number, j: number) => g[(((yi + j) % G + G) % G) * G + (((xi + i) % G) + G) % G]; return (a(0, 0) * (1 - u) + a(1, 0) * u) * (1 - v) + (a(0, 1) * (1 - u) + a(1, 1) * u) * v; };
  const fb = (x: number, y: number) => n2(x, y) * 0.5 + n2(x * 2.1, y * 2.1) * 0.26 + n2(x * 4.3, y * 4.3) * 0.15 + n2(x * 8.7, y * 8.7) * 0.09;
  for (let t = 0; t < 4; t++) {
    const b = Array.from({ length: 22 }, () => { const a = R() * 6.28, r = Math.sqrt(R()) * 0.55; return [Math.cos(a) * r, Math.sin(a) * r, 0.16 + R() * 0.24]; }), H = new Float32Array(T * T);
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const px = (x / T) * 2 - 1, py = (y / T) * 2 - 1, w = (fb(x / 26 + t * 9, y / 26) - 0.5) * 0.34, w2 = (fb(x / 26 + 31, y / 26 + t * 7) - 0.5) * 0.34; let h = 0; for (const q of b) { const dd = 1 - ((px + w - q[0]) ** 2 + (py + w2 - q[1]) ** 2) / (q[2] * q[2]); if (dd > 0) h += (1 - h) * Math.sqrt(dd) * 0.62; } H[y * T + x] = h * Math.max(0, 1 - Math.pow(Math.hypot(px, py), 6)); }
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const i = y * T + x, dx = H[y * T + Math.max(0, x - 2)] - H[y * T + Math.min(T - 1, x + 2)], dy = H[Math.max(0, y - 2) * T + x] - H[Math.min(T - 1, y + 2) * T + x], o = ((y + (t >> 1) * T) * S + x + (t & 1) * T) * 4; d[o] = Math.max(0, Math.min(255, 128 + dx * 420)); d[o + 1] = Math.max(0, Math.min(255, 128 + dy * 420)); d[o + 2] = fb(x / 18 + t * 5, y / 18 + 3) * 255; const a = Math.min(1, H[i] * 1.5); d[o + 3] = a * a * (3 - 2 * a) * 255; }
  }
  const tx = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); tx.minFilter = THREE.LinearMipmapLinearFilter; tx.magFilter = THREE.LinearFilter; tx.generateMipmaps = true; tx.needsUpdate = true; return tx;
}

export interface Puff { x: number; y: number; z: number; vx?: number; vy?: number; vz?: number; life: number; s0: number; s1: number; a?: number; heat?: number; cool?: number; col?: [number, number, number]; drag?: number; buoy?: number; glow?: boolean; fadeIn?: number }

const F = 18; // flottants par particule
export class Particles {
  mesh: THREE.Mesh; n = 0; private d: Float32Array; private order: Uint16Array; private key: Float32Array; private A: THREE.InstancedBufferAttribute; private B: THREE.InstancedBufferAttribute; private C: THREE.InstancedBufferAttribute; private geo = new THREE.InstancedBufferGeometry(); wind = [2.5, 1.2];
  constructor(public max: number) {
    this.d = new Float32Array(max * F); this.order = new Uint16Array(max); this.key = new Float32Array(max); const q = new THREE.PlaneGeometry(1, 1), at = () => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); a.setUsage(THREE.DynamicDrawUsage); return a; };
    this.geo.index = q.index; this.geo.setAttribute('position', q.attributes.position); this.geo.setAttribute('iA', (this.A = at())); this.geo.setAttribute('iB', (this.B = at())); this.geo.setAttribute('iC', (this.C = at())); this.geo.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      uniforms: { ...U, uTex: { value: puffAtlas() } }, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute vec4 iA, iB, iC; varying vec2 vUv, vQ; varying vec4 vB; varying vec3 vC, vT, vI, vSun; varying float vG; ${LUT_GLSL}
      void main(){ vec4 mv = viewMatrix * vec4(iA.xyz, 1.); float c = cos(iB.x), s = sin(iB.x); vQ = position.xy * 2.; vec2 p = mat2(c, s, -s, c) * position.xy; mv.xy += p * iA.w; gl_Position = projectionMatrix * mv; if (iC.a > .5) { vec4 q = projectionMatrix * vec4(mv.xy, min(mv.z + iA.w * .6, -3.), 1.); gl_Position.z = q.z / q.w * gl_Position.w; } // lueurs : jamais coupées net par le sol
        float t = mod(iB.y, 4.); vUv = (position.xy + .5 + vec2(mod(t, 2.), floor(t / 2.))) * .5; vB = iB; vG = iC.a; vC = iC.rgb; vI = aerial(vec3(0.), iA.xyz); vT = aerial(vec3(1.), iA.xyz) - vI; vec3 sv = mat3(viewMatrix) * uSunDir; sv.xy = mat2(c, -s, s, c) * sv.xy; vSun = sv; float near = smoothstep(1.5, 9., -mv.z); vB.z *= near; }`,
      fragmentShader: `varying vec2 vUv, vQ; varying vec4 vB; varying vec3 vC, vT, vI, vSun; varying float vG; uniform sampler2D uTex; uniform vec3 uSunCol, uAmbUp, uAmbDown;
      void main(){ if (vG > .5) { float r = length(vQ); float g = pow(max(0., 1. - r), 3.); gl_FragColor = vec4(vC * g * vB.z * vB.w * vT, 0.); return; }
        vec4 t = texture2D(uTex, vUv); float a = t.a * vB.z; if (a < .004) discard; vec3 n = vec3(t.rg * 2. - 1., 0.); n.z = sqrt(max(.05, 1. - dot(n.xy, n.xy))); float l = dot(n, vSun) * .5 + .5; l = l * l * 1.15;
        vec3 c = vC * (uSunCol * .3183 * l + mix(uAmbDown, uAmbUp, .6)); float h = clamp(vB.w * (.35 + 1.3 * t.b) * (.45 + .75 * t.a) - .12, 0., 1.6);
        vec3 fire = vec3(1., .30, .055) * h * 6. + vec3(1., .72, .3) * pow(h, 4.) * 13.; float e = smoothstep(.05, .5, h); c = c * (1. - e * .85) * vT + vI + fire * e; gl_FragColor = vec4(c * a, a * (1. - e * .35)); }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 14;
  }
  add(p: Puff) {
    let i = this.n; if (i >= this.max) i = (Math.random() * this.max) | 0; else this.n++; const d = this.d, o = i * F, c = p.col ?? [0.5, 0.5, 0.5];
    d.set([p.x, p.y, p.z, p.vx ?? 0, p.vy ?? 0, p.vz ?? 0, 0, p.life, p.s0, p.s1, p.a ?? 1, p.heat ?? 0, p.cool ?? 2, p.drag ?? 1, p.buoy ?? 0, ((Math.random() * 4) | 0) + (p.glow ? 8 : 0), Math.random() * 6.28, p.fadeIn ?? 0.08], o); this.col[i * 3] = c[0]; this.col[i * 3 + 1] = c[1]; this.col[i * 3 + 2] = c[2];
  }
  private col = new Float32Array(12000);
  clear() { this.n = 0; this.geo.instanceCount = 0; }
  update(dt: number, cam: THREE.Camera) {
    const d = this.d, K = this.col, e = cam.matrixWorldInverse.elements;
    for (let i = 0; i < this.n; i++) {
      const o = i * F; d[o + 6] += dt;
      if (d[o + 6] >= d[o + 7]) { this.n--; if (i < this.n) { d.copyWithin(o, this.n * F, this.n * F + F); K.copyWithin(i * 3, this.n * 3, this.n * 3 + 3); } i--; continue; }
      const k = Math.exp(-d[o + 13] * dt), age = d[o + 6]; d[o + 3] *= k; d[o + 4] = d[o + 4] * k + d[o + 14] * dt; d[o + 5] *= k; const w = Math.min(1, age * 0.4); d[o] += (d[o + 3] + this.wind[0] * w) * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += (d[o + 5] + this.wind[1] * w) * dt; d[o + 11] *= Math.exp(-d[o + 12] * dt);
      this.key[i] = e[2] * d[o] + e[6] * d[o + 1] + e[10] * d[o + 2]; this.order[i] = i;
    }
    const ord = this.order.subarray(0, this.n).sort((a, b) => this.key[a] - this.key[b]), A = this.A.array, B = this.B.array, C = this.C.array;
    for (let q = 0; q < this.n; q++) { const i = ord[q], o = i * F, t = d[o + 6] / d[o + 7], j = q * 4, gl = d[o + 15] >= 8, g = 1 - (1 - t) ** 2.2; A[j] = d[o]; A[j + 1] = d[o + 1]; A[j + 2] = d[o + 2]; A[j + 3] = d[o + 8] + (d[o + 9] - d[o + 8]) * g; B[j] = d[o + 16] + t * (i & 1 ? 0.5 : -0.5); B[j + 1] = d[o + 15]; B[j + 2] = d[o + 10] * Math.min(1, t / d[o + 17]) * (gl ? 1 - t : (1 - t) ** 1.15); B[j + 3] = d[o + 11]; C[j] = K[i * 3]; C[j + 1] = K[i * 3 + 1]; C[j + 2] = K[i * 3 + 2]; C[j + 3] = gl ? 1 : 0; }
    this.geo.instanceCount = this.n; for (const a of [this.A, this.B, this.C]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * 4); a.needsUpdate = true; }
  }
}

/** Traits lumineux orientés selon la vitesse : traçantes et étincelles */
export class Streaks {
  mesh: THREE.Mesh; list: { p: THREE.Vector3; v: THREE.Vector3; t: number; len: number; w: number; c: [number, number, number]; g: number }[] = []; private P: THREE.InstancedBufferAttribute; private Q: THREE.InstancedBufferAttribute; private C: THREE.InstancedBufferAttribute; private geo = new THREE.InstancedBufferGeometry();
  constructor(private max = 500) {
    const q = new THREE.PlaneGeometry(1, 1), at = () => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); a.setUsage(THREE.DynamicDrawUsage); return a; }; this.geo.index = q.index; this.geo.setAttribute('position', q.attributes.position); this.geo.setAttribute('iP', (this.P = at())); this.geo.setAttribute('iQ', (this.Q = at())); this.geo.setAttribute('iC', (this.C = at()));
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, vertexShader: `attribute vec4 iP, iQ, iC; varying vec2 q; varying vec3 c; void main(){ q = position.xy*2.; c = iC.rgb; vec3 a = iP.xyz, b = iQ.xyz; vec3 w = mix(a, b, position.y + .5); float d = distance(w, cameraPosition); vec3 s = normalize(cross(b - a, w - cameraPosition)); w += s * position.x * max(iP.w, d * .0016); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }`, fragmentShader: `varying vec2 q; varying vec3 c; void main(){ float a = pow(max(0., 1. - abs(q.x)), 1.5) * smoothstep(-1., .7, q.y) * smoothstep(1., .85, q.y); gl_FragColor = vec4(c * a, 0.); }` }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 15;
  }
  add(p: THREE.Vector3, v: THREE.Vector3, t: number, len: number, w: number, c: [number, number, number], g = 0) { const s = { p: p.clone(), v: v.clone(), t, len, w, c, g }; if (this.list.length < this.max) this.list.push(s); return s; }
  update(dt: number) {
    const L = this.list; for (let i = L.length - 1; i >= 0; i--) { const s = L[i]; s.t -= dt; if (s.t <= 0) { L[i] = L[L.length - 1]; L.pop(); continue; } s.v.y -= s.g * dt; s.p.addScaledVector(s.v, dt); }
    L.forEach((s, i) => { const l = s.len / (s.v.length() + 1e-3), k = Math.min(1, s.t * 4); this.P.setXYZW(i, s.p.x - s.v.x * l, s.p.y - s.v.y * l, s.p.z - s.v.z * l, s.w); this.Q.setXYZW(i, s.p.x, s.p.y, s.p.z, 0); this.C.setXYZW(i, s.c[0] * k, s.c[1] * k, s.c[2] * k, 0); });
    this.geo.instanceCount = L.length; this.P.needsUpdate = this.Q.needsUpdate = this.C.needsUpdate = true;
  }
}

const TN = 72;
export interface Trail { id: number; h: number; last: THREE.Vector3; w: number; grow: number; life: number; a: number; gap: number; free: number }
/** Traînées en ruban (fumée de missile, vortex) : un seul draw call, l'âge est évalué dans le shader */
export class Trails {
  mesh: THREE.Mesh; private pool: Trail[] = []; private P: THREE.BufferAttribute; private T: THREE.BufferAttribute; private D: THREE.BufferAttribute;
  constructor(count = 44) {
    const n = count * TN * 2, g = new THREE.BufferGeometry(), at = () => { const a = new THREE.BufferAttribute(new Float32Array(n * 4), 4); a.setUsage(THREE.DynamicDrawUsage); return a; }; g.setAttribute('aP', (this.P = at())); g.setAttribute('aT', (this.T = at())); g.setAttribute('aD', (this.D = at())); const ix: number[] = [];
    for (let t = 0; t < count; t++) { this.pool.push({ id: t, h: 0, last: new THREE.Vector3(), w: 1, grow: 1, life: 1, a: 1, gap: 10, free: 0 }); for (let j = 0; j < TN; j++) { const a = (t * TN + j) * 2, b = (t * TN + ((j + 1) % TN)) * 2; ix.push(a, a + 1, b, b, a + 1, b + 1); } } g.setIndex(ix);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { ...U }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute vec4 aP, aT, aD; uniform float uTime; varying float vA, vS, vL; varying vec3 vW; ${LUT_GLSL} void main(){ float age = max(0., uTime - aP.w), k = clamp(age / max(aD.z, .01), 0., 1.); float w = aD.x + aD.y * sqrt(age); vec3 p = aP.xyz + vec3(2.5, .8, 1.2) * age * .5; vec3 s = normalize(cross(aT.xyz + vec3(1e-4), p - cameraPosition)); vS = aT.w; vW = p; p += s * aT.w * w; vL = aP.w * 7.; vA = aD.w * pow(1. - k, 1.4) * smoothstep(.0, .04, age + .012) * smoothstep(6., 70., distance(p, cameraPosition)); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
      fragmentShader: `varying float vA, vS, vL; varying vec3 vW; uniform sampler2D uNoise; uniform vec3 uSunCol, uAmbUp; ${LUT_GLSL} void main(){ float n = texture2D(uNoise, vec2(vL * .11, vS * .12 + vL * .02)).r; float a = vA * smoothstep(1., .15, abs(vS) + (n - .5) * .9); if (a < .004) discard; vec3 c = vec3(.8) * (uSunCol * .3183 * (.55 + .4 * n) + uAmbUp); gl_FragColor = vec4(aerial(c, vW) * a, a); }` }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 13;
  }
  start(p: THREE.Vector3, w: number, grow: number, life: number, a: number, gap: number): Trail | null {
    const now = U.uTime.value, t = this.pool.find((q) => q.free <= now); if (!t) return null; Object.assign(t, { h: 0, w, grow, life, a, gap, free: Infinity }); t.last.copy(p);
    for (let j = 0; j < TN; j++) this.write(t, j, p, new THREE.Vector3(0, 1, 0), -999, 0); return t;
  }
  private write(t: Trail, j: number, p: THREE.Vector3, d: THREE.Vector3, born: number, a: number) { for (let s = 0; s < 2; s++) { const i = (t.id * TN + j) * 2 + s; this.P.setXYZW(i, p.x, p.y, p.z, born); this.T.setXYZW(i, d.x, d.y, d.z, s ? 1 : -1); this.D.setXYZW(i, t.w, t.grow, t.life, a); } }
  /** alpha module l'intensité du nouveau segment */
  push(t: Trail, p: THREE.Vector3, alpha = 1) {
    const d = p.clone().sub(t.last), l = d.length(); if (l < 0.01) return; d.divideScalar(l); const now = U.uTime.value; this.write(t, t.h, p, d, now, t.a * alpha); this.write(t, (t.h + 1) % TN, p, d, now, 0);
    if (l > t.gap) { t.h = (t.h + 1) % TN; t.last.copy(p); this.write(t, t.h, p, d, now, t.a * alpha); this.write(t, (t.h + 1) % TN, p, d, now, 0); }
  }
  end(t: Trail) { t.free = U.uTime.value + t.life; }
  reset() { for (const t of this.pool) { t.free = 0; for (let j = 0; j < TN; j++) this.write(t, j, t.last, t.last, -999, 0); } this.flush(); }
  flush() { this.P.needsUpdate = this.T.needsUpdate = this.D.needsUpdate = true; }
}

/** Recettes d'effets composés */
export class FX {
  p: Particles; s = new Streaks(); t = new Trails(); emitters: { x: number; y: number; z: number; r: number; t: number; acc: number; fire: number }[] = []; onBoom?: (p: THREE.Vector3, size: number) => void;
  constructor(scene: THREE.Scene, private hq: boolean) { this.p = new Particles(hq ? 3200 : 1500); scene.add(this.p.mesh, this.s.mesh, this.t.mesh); }
  private q(n: number) { return Math.max(1, Math.round(n * (this.hq ? 1 : 0.5))); }
  reset() { this.p.clear(); this.s.list.length = 0; this.emitters.length = 0; this.t.reset(); }
  glow(p: THREE.Vector3, s: number, life: number, k: number, col: [number, number, number] = [1, 0.62, 0.28]) { this.p.add({ x: p.x, y: p.y, z: p.z, life, s0: s, s1: s * 1.3, a: k, heat: 1, cool: 0, col, glow: true, fadeIn: 0.01 }); }
  /** size ≈ rayon de la boule de feu en mètres */
  explosion(p: THREE.Vector3, size: number, ground: boolean) {
    this.glow(p, size * 9, 0.28, 22); this.glow(p, size * 4, 0.9, 7, [1, 0.42, 0.14]);
    for (let i = this.q(22); i--; ) { const a = rand(6.28), e = ground ? rand(0.05, 1.3) : rand(-1.5, 1.5), v = size * rand(0.8, 3.4), c = Math.cos(e), k = rand(0.03, 0.09); this.p.add({ x: p.x + Math.cos(a) * c * size * 0.25, y: p.y + Math.sin(e) * size * 0.25, z: p.z + Math.sin(a) * c * size * 0.25, vx: Math.cos(a) * c * v, vy: Math.sin(e) * v, vz: Math.sin(a) * c * v, life: rand(1.8, 4.4) * Math.min(2, 0.6 + size / 20), s0: size * 0.55, s1: size * rand(1.6, 2.9), a: 0.92, heat: rand(1, 1.7), cool: rand(1.1, 2.3) * Math.max(0.36, Math.min(1.2, 12 / size)), col: [k, k * 0.95, k * 0.9], drag: 2.4, buoy: size * 0.35, fadeIn: 0.02 }); }
    for (let i = this.q(18); i--; ) { const v = new THREE.Vector3(rand(-1, 1), ground ? rand(0.2, 1.2) : rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(size * rand(4, 12)); this.s.add(p, v, rand(0.4, 1.3), size * 0.35, size * 0.018, [22, 10, 3], 12); }
    if (ground) for (let i = this.q(14); i--; ) { const a = rand(6.28), v = size * rand(2.2, 4.4); this.p.add({ x: p.x, y: p.y + size * 0.15, z: p.z, vx: Math.cos(a) * v, vy: size * rand(0.05, 0.5), vz: Math.sin(a) * v, life: rand(2.5, 5), s0: size * 0.5, s1: size * rand(1.6, 2.6), a: 0.6, col: [0.3, 0.26, 0.2], drag: 2.2, buoy: 0.4 }); }
    this.onBoom?.(p, size);
  }
  dust(p: THREE.Vector3, r: number, n: number, up = 0.4) { for (let i = this.q(n); i--; ) { const a = rand(6.28), v = r * rand(0.35, 1.1), k = rand(0.3, 0.42); this.p.add({ x: p.x + Math.cos(a) * r * rand(0.6), y: p.y + rand(r * 0.2), z: p.z + Math.sin(a) * r * rand(0.6), vx: Math.cos(a) * v, vy: r * rand(0.05, up), vz: Math.sin(a) * v, life: rand(4, 10), s0: r * 0.35, s1: r * rand(0.9, 1.8), a: 0.72, col: [k, k * 0.93, k * 0.83], drag: 0.95, buoy: 0.5 }); } }
  hit(p: THREE.Vector3, size = 1.6) { this.glow(p, size * 3, 0.1, 8); for (let i = 0; i < 2; i++) this.p.add({ x: p.x, y: p.y, z: p.z, vx: rand(-4, 4), vy: rand(3, 10), vz: rand(-4, 4), life: rand(0.6, 1.4), s0: size * 0.7, s1: size * 3.4, a: 0.65, col: [0.34, 0.3, 0.24], drag: 1.8 }); for (let i = 0; i < 3; i++) this.s.add(p, new THREE.Vector3(rand(-1, 1), rand(0.2, 1.4), rand(-1, 1)).multiplyScalar(26), rand(0.15, 0.4), 1, 0.05, [16, 9, 3], 15); }
  burn(x: number, y: number, z: number, r: number, t: number, fire = 1) { if (this.emitters.length < 26) this.emitters.push({ x, y, z, r, t, acc: 0, fire }); }
  splash(p: THREE.Vector3, r: number) { for (let i = this.q(16); i--; ) { const a = rand(6.28); this.p.add({ x: p.x + rand(-r, r) * 0.3, y: 1, z: p.z + rand(-r, r) * 0.3, vx: Math.cos(a) * r * 0.5, vy: r * rand(1, 3.4), vz: Math.sin(a) * r * 0.5, life: rand(1.4, 3), s0: r * 0.3, s1: r * 1.3, a: 0.75, col: [0.8, 0.84, 0.88], drag: 0.9, buoy: -9 }); } }
  update(dt: number, cam: THREE.Camera) {
    for (let i = this.emitters.length - 1; i >= 0; i--) {
      const e = this.emitters[i]; e.t -= dt; if (e.t <= 0) { this.emitters.splice(i, 1); continue; } const far = cam.position.distanceTo(new THREE.Vector3(e.x, e.y, e.z)); e.acc += dt * (far > 5000 ? 2.2 : 4) * (this.hq ? 1 : 0.6);
      while (e.acc > 1) { e.acc--; const k = rand(0.035, 0.1), r = e.r; if (e.fire && Math.random() < 0.75) this.p.add({ x: e.x + rand(-r, r) * 0.6, y: e.y + rand(r * 0.3), z: e.z + rand(-r, r) * 0.6, vy: r * rand(0.5, 1), life: rand(0.8, 1.5), s0: r * rand(0.6, 1), s1: r * rand(0.5, 0.9), a: 0.85, heat: rand(0.9, 1.4), cool: 1.2, col: [0.04, 0.04, 0.04], drag: 0.3, buoy: 3 }); this.p.add({ x: e.x + rand(-r, r) * 0.4, y: e.y + r * 0.8, z: e.z + rand(-r, r) * 0.4, vx: rand(-1, 1), vy: rand(7, 12), vz: rand(-1, 1), life: rand(9, 15), s0: r * 0.8, s1: r * rand(4, 7), a: 0.62, heat: 0.25 * e.fire, cool: 2, col: [k, k, k], drag: 0.09, buoy: 0.35 }); }
    }
    this.p.update(dt, cam); this.s.update(dt); this.t.flush();
  }
}
