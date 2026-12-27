import * as THREE from 'three';
import { U, LUT_GLSL } from './atmosphere';
import { clamp, smooth } from '../util';

export const WORLD = 40960;
const N = 1024, GRID = 32, LEAF = 640, LEVELS = 7, K = 2.5;

export interface Site { x: number; z: number; y: number; rot: number; flat: number }
export type WorldName = 'island' | 'desert';
export interface WorldData { sites: Record<string, Site>; houses: [number, number, number, number][]; paths: Record<string, [number, number][]> }

/** Zone de détail haute résolution (sol dessiné + ombres portées + brûlures) */
export const SITE_U = {
  uSiteTex: { value: null as THREE.Texture | null }, uSiteDyn: { value: null as THREE.Texture | null },
  uSite: { value: new THREE.Vector4(0, 0, 1, 0) }, uSiteHalf: { value: 0.001 }, uSiteY: { value: 0 },
  uJet: { value: new THREE.Vector4(0, -9999, 0, 0) }, // ombre du joueur : xz au sol, altitude, cap
};

const HEIGHT_GLSL = /* glsl */ `
uniform highp sampler2D uH;
float hT(ivec2 p){ return texelFetch(uH, clamp(p, ivec2(0), ivec2(${N - 1})), 0).r; }
float terrainH(vec2 p){ vec2 t = (p / ${WORLD.toFixed(1)} + .5) * ${N}.; ivec2 i = ivec2(floor(t)); vec2 f = t - floor(t), g = 1. - f;
  vec4 wx = vec4(g.x*g.x*g.x, 3.*f.x*f.x*f.x - 6.*f.x*f.x + 4., 3.*g.x*g.x*g.x - 6.*g.x*g.x + 4., f.x*f.x*f.x) / 6.;
  vec4 wy = vec4(g.y*g.y*g.y, 3.*f.y*f.y*f.y - 6.*f.y*f.y + 4., 3.*g.y*g.y*g.y - 6.*g.y*g.y + 4., f.y*f.y*f.y) / 6.; float s = 0.;
  for (int y = 0; y < 4; y++) s += wy[y] * dot(wx, vec4(hT(i+ivec2(-1,y-1)), hT(i+ivec2(0,y-1)), hT(i+ivec2(1,y-1)), hT(i+ivec2(2,y-1)))); return s; }`;

async function loadHeights(w: WorldName) {
  const r = await fetch(`world/${w}/height.bin`); const b = new Uint8Array(await new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const S = 2048, q = new Uint16Array(S * S), out = new Float32Array(S * S);
  for (let j = 0, o = 0; j < S; j++) for (let i = 0; i < S; i++, o++) { const z = b[o] | (b[S * S + o] << 8), d = z & 1 ? -(z + 1) / 2 : z / 2; q[o] = d + (i ? q[o - 1] : 0) + (j ? q[o - S] : 0) - (i && j ? q[o - S - 1] : 0); out[o] = q[o] / 8 - 100; }
  return out;
}
export const loadTex = (url: string, srgb = false) => new Promise<THREE.Texture>((ok, ko) => new THREE.TextureLoader().load(url, (t) => { t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.flipY = false; t.anisotropy = 8; ok(t); }, undefined, ko));

export class Terrain {
  mesh!: THREE.Mesh; data!: WorldData; name?: WorldName;
  private h = new Float32Array(N * N); private forest!: Uint8ClampedArray; private light = new Uint8Array(N * N * 4); private lightTex!: THREE.DataTexture;
  private inst!: THREE.InstancedBufferAttribute; private minmax: Float32Array[] = []; private geo!: THREE.InstancedBufferGeometry;
  private uCam = { value: new THREE.Vector3() }; private frustum = new THREE.Frustum(); private box = new THREE.Box3();
  uniforms: Record<string, THREE.IUniform> = {};

  /** Charge un théâtre d'opérations (remplace le précédent) */
  async load(name: WorldName, hq: boolean) {
    if (this.name === name) return; const u = `world/${name}/`;
    const [full, alb, msk, det, world] = await Promise.all([loadHeights(name), loadTex(u + (hq ? 'albedo.webp' : 'albedo-2k.webp'), true), loadTex(u + 'masks.webp'), new THREE.ImageLoader().loadAsync(u + 'detail.webp'), fetch(u + 'world.json').then((r) => r.json())]);
    this.data = world; const S = 2048, h = this.h;
    // Grille géométrique 1024² (filtre 1-2-1) et normales 2048²
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let s = 0; for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) s += full[clamp(j * 2 + y, 0, S - 1) * S + clamp(i * 2 + x, 0, S - 1)] * (x ? 1 : 2) * (y ? 1 : 2); h[j * N + i] = s / 16; }
    const nrm = new Uint8Array(S * S * 2);
    for (let j = 1; j < S - 1; j++) for (let i = 1; i < S - 1; i++) { const o = j * S + i, x = (full[o - 1] - full[o + 1]) / 40, z = (full[o - S] - full[o + S]) / 40, l = 1 / Math.sqrt(x * x + z * z + 1); nrm[o * 2] = 128 + x * l * 127; nrm[o * 2 + 1] = 128 + z * l * 127; }
    const nt = new THREE.DataTexture(nrm, S, S, THREE.RGFormat); nt.generateMipmaps = true; nt.minFilter = THREE.LinearMipmapLinearFilter; nt.magFilter = THREE.LinearFilter; nt.anisotropy = 4; nt.unpackAlignment = 2; nt.needsUpdate = true;
    const ht = new THREE.DataTexture(h, N, N, THREE.RedFormat, THREE.FloatType); ht.needsUpdate = true;
    // Couches de détail
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 2048; const g = cv.getContext('2d', { willReadFrequently: true })!; g.drawImage(det, 0, 0);
    const dt = new THREE.DataArrayTexture(new Uint8Array(g.getImageData(0, 0, 512, 2048).data.buffer), 512, 512, 4); dt.wrapS = dt.wrapT = THREE.RepeatWrapping; dt.generateMipmaps = true; dt.minFilter = THREE.LinearMipmapLinearFilter; dt.magFilter = THREE.LinearFilter; dt.anisotropy = 8; dt.needsUpdate = true;
    // Masque forêt relu côté CPU pour placer les arbres
    const c2 = document.createElement('canvas'); c2.width = c2.height = N; const g2 = c2.getContext('2d', { willReadFrequently: true })!; g2.drawImage(msk.image as CanvasImageSource, 0, 0, N, N); this.forest = g2.getImageData(0, 0, N, N).data;
    this.lightTex = new THREE.DataTexture(this.light, N, N, THREE.RGBAFormat); this.lightTex.magFilter = this.lightTex.minFilter = THREE.LinearFilter;
    this.buildMinMax(); const tx: Record<string, unknown> = { uH: ht, uAlb: alb, uMsk: msk, uNrm: nt, uDet: dt, uLight: this.lightTex, uDry: name === 'desert' ? 1 : 0 };
    if (this.name) for (const [k, v] of Object.entries(tx)) { (this.uniforms[k].value as THREE.Texture).dispose?.(); this.uniforms[k].value = v; }
    else { this.uniforms = { ...U, ...SITE_U, ...Object.fromEntries(Object.entries(tx).map(([k, value]) => [k, { value }])), uCam: this.uCam }; this.buildMesh(); }
    this.name = name;
  }

  private buildMinMax() {
    let n = WORLD / LEAF; const step = N / n, l0 = new Float32Array(n * n * 2);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let a = 1e9, b = -1e9; for (let y = -1; y <= step + 1; y++) for (let x = -1; x <= step + 1; x++) { const v = this.h[clamp(j * step + y, 0, N - 1) * N + clamp(i * step + x, 0, N - 1)]; a = Math.min(a, v); b = Math.max(b, v); } l0[(j * n + i) * 2] = a; l0[(j * n + i) * 2 + 1] = b; }
    this.minmax = [l0];
    for (let l = 1; l < LEVELS; l++) { const p = this.minmax[l - 1], m = n / 2, c = new Float32Array(m * m * 2); for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { let a = 1e9, b = -1e9; for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const o = ((j * 2 + y) * n + i * 2 + x) * 2; a = Math.min(a, p[o]); b = Math.max(b, p[o + 1]); } c[(j * m + i) * 2] = a; c[(j * m + i) * 2 + 1] = b; } this.minmax.push(c); n = m; }
  }

  private buildMesh() {
    const g = (this.geo = new THREE.InstancedBufferGeometry()), p: number[] = [], ix: number[] = [], M = GRID + 1;
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) p.push(i / GRID, 0, j / GRID);
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) { const a = j * M + i; ix.push(a, a + M, a + 1, a + 1, a + M, a + M + 1); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix);
    this.inst = new THREE.InstancedBufferAttribute(new Float32Array(600 * 3), 3); this.inst.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iNode', this.inst);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `attribute vec3 iNode; uniform vec3 uCam; varying vec3 vW; ${HEIGHT_GLSL}
      void main(){ vec2 g = position.xz; vec2 w = iNode.xy + g * iNode.z; float d = length(vec3(w - uCam.xz, uCam.y));
        float m = clamp((d / (iNode.z * ${(K * 2).toFixed(1)}) - .8) / .2, 0., 1.); g -= fract(g * ${GRID / 2}.) * ${(2 / GRID).toFixed(6)} * m; w = iNode.xy + g * iNode.z;
        vW = vec3(w.x, terrainH(w), w.y); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }`,
      fragmentShader: /* glsl */ `precision highp sampler2DArray; varying vec3 vW; ${LUT_GLSL}
      uniform sampler2D uAlb, uMsk, uNrm, uLight, uNoise, uSiteTex, uSiteDyn; uniform sampler2DArray uDet; uniform vec3 uSunCol, uAmbUp, uAmbDown; uniform vec4 uSite, uJet; uniform float uSiteHalf, uSiteY, uDry, uNight;
      vec3 det(vec2 p, float l){ vec3 t = texture(uDet, vec3(p, l)).rgb; return vec3(t.rg * 2. - 1., t.b * 2.); }
      void main(){
        vec2 uv = vW.xz / ${WORLD.toFixed(1)} + .5, h1 = uv + .5/${N}.; float dist = distance(vW, cameraPosition);
        vec3 dG = det(vW.xz / 34., 1.) * .5 + det(vW.zx / 310., 1.) * .5; if (uDry > .5) { float rp = sin(dot(vW.xz, vec2(.86, .5)) * 1.9 + texture2D(uNoise, vW.xz / 140.).r * 26.) * smoothstep(900., 120., dist); dG.xy += vec2(.86, .5) * rp * .10; } vec2 wob = (dG.xy * 9. + (texture2D(uNoise, vW.xz / 95.).ba - .5) * 9.) * smoothstep(2500., 500., dist);
        vec3 alb = texture2D(uAlb, uv + wob / ${WORLD.toFixed(1)}).rgb, msk = texture2D(uMsk, uv).rgb, n; n.xz = texture2D(uNrm, uv + .25/${N}.).rg * 2.0078 - 1.; n.y = sqrt(max(.02, 1. - dot(n.xz, n.xz)));
        vec4 li = texture2D(uLight, h1); float fo = smoothstep(.25, .6, msk.r), ro = msk.g, ao = msk.b;
        // micro-relief : canopée, herbe, roche (projection latérale sur les falaises)
        vec3 dF = det(vW.xz / 190., 0.), dS = det(vW.xz / 23., 3.);
        float wx = n.x*n.x / (n.x*n.x + n.z*n.z + 1e-4); vec3 dR = mix(det(vW.xy / 170., 2.), det(vW.zy / 170., 2.), wx) * .6 + det(vW.xz / 41., 2.) * .4;
        float nearK = smoothstep(1800., 200., dist);
        vec3 dd = mix(mix(dG, dS, .35 * nearK), dF * vec3(1.5,1.5,1.) , fo); dd = mix(dd, dR * vec3(1.6,1.6,1.), ro);
        alb *= mix(1., dd.z, mix(.55, .8, max(fo, ro))); alb *= .82 + .36 * texture2D(uNoise, vW.xz / 1900.).r;
        n = normalize(n + vec3(dd.x, 0., dd.y) * mix(.55, 1., max(fo, ro)));
        // zone de mission
        vec2 q = vW.xz - uSite.xy; q = vec2(q.x*uSite.z + q.y*uSite.w, -q.x*uSite.w + q.y*uSite.z) / (2. * uSiteHalf) + .5; float sh = li.r * li.g, lamp = 0.;
        if (q.x > 0. && q.x < 1. && q.y > 0. && q.y < 1.) { vec4 s = texture2D(uSiteTex, q); vec4 dy = texture2D(uSiteDyn, q) * smoothstep(70., 25., vW.y - uSiteY); vec3 sa = s.rgb * (.75 + .25 * dS.z) * (.8 + .4 * texture2D(uNoise, vW.xz / 160.).g);
          alb = mix(alb, sa, s.a); n = normalize(mix(n, vec3(dS.x * .3, 1., dS.y * .3), s.a)); ao = mix(ao, 1., s.a);
          lamp = dy.b * uNight; sh *= 1. - dy.r; alb *= 1. - .85 * dy.g; ao *= 1. - dy.r * .25; }
        // ombre de l'avion
        vec2 j = vW.xz - uJet.xy; float ca = cos(uJet.w), sa = sin(uJet.w); j = vec2(j.x*ca - j.y*sa, j.x*sa + j.y*ca); float bl = .6 + uJet.z * .012, wg = 5. * clamp((j.y + 3.) / 6., .12, 1.);
        sh *= 1. - smoothstep(bl, -bl, max(abs(j.x) - wg, abs(j.y) - 6.5)) / (1. + uJet.z * .004);
        float nl = max(dot(n, uSunDir), 0.); nl = mix(nl, max(0., nl * .8 + .06), fo * (1. - uDry * .6));
        vec3 c = alb * (uSunCol * .3183 * nl * sh + mix(uAmbDown, uAmbUp, n.y * .5 + .5) * ao + vec3(1., .62, .30) * lamp * 1.1);
        gl_FragColor = vec4(aerial(c, vW), 1.); }`,
    });
    this.mesh = new THREE.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
  }

  /** Sélection CDLOD des nœuds visibles */
  update(cam: THREE.PerspectiveCamera) {
    const c = this.uCam.value.set(cam.position.x, Math.max(0, cam.position.y - 900) * 0.8, cam.position.z);
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), cam.coordinateSystem, cam.reversedDepth); const a = this.inst.array as Float32Array; let n = 0;
    const visit = (l: number, i: number, j: number) => {
      const s = LEAF * 2 ** l, m = this.minmax[l], w = WORLD / s, o = (j * w + i) * 2, x = i * s - WORLD / 2, z = j * s - WORLD / 2; if (m[o + 1] < -3) return;
      this.box.min.set(x, m[o], z); this.box.max.set(x + s, m[o + 1], z + s); if (!this.frustum.intersectsBox(this.box)) return;
      const dx = Math.max(x - c.x, 0, c.x - x - s), dz = Math.max(z - c.z, 0, c.z - z - s);
      if (l > 0 && Math.hypot(dx, dz, c.y) < K * s) { for (let q = 0; q < 4; q++) visit(l - 1, i * 2 + (q & 1), j * 2 + (q >> 1)); return; }
      if (n < 600) { a[n * 3] = x; a[n * 3 + 1] = z; a[n * 3 + 2] = s; n++; }
    };
    visit(LEVELS - 1, 0, 0); this.geo.instanceCount = n; this.inst.clearUpdateRanges(); this.inst.addUpdateRange(0, n * 3); this.inst.needsUpdate = true;
  }

  /** Altitude du sol (même B-spline que le GPU) */
  height(x: number, z: number) {
    const tx = (x / WORLD + 0.5) * N, tz = (z / WORLD + 0.5) * N, i = Math.floor(tx), j = Math.floor(tz), f = tx - i, g = 1 - f, e = tz - j, k = 1 - e; let s = 0;
    const wx = [g * g * g, 3 * f * f * f - 6 * f * f + 4, 3 * g * g * g - 6 * g * g + 4, f * f * f], wz = [k * k * k, 3 * e * e * e - 6 * e * e + 4, 3 * k * k * k - 6 * k * k + 4, e * e * e];
    for (let y = 0; y < 4; y++) for (let q = 0; q < 4; q++) s += wx[q] * wz[y] * this.h[clamp(j + y - 1, 0, N - 1) * N + clamp(i + q - 1, 0, N - 1)]; return s / 36;
  }
  ground(x: number, z: number) { return Math.max(0, this.height(x, z)); }
  forestAt(x: number, z: number) { const i = clamp(((x / WORLD + 0.5) * N) | 0, 0, N - 1), j = clamp(((z / WORLD + 0.5) * N) | 0, 0, N - 1); return this.forest[(j * N + i) * 4] / 255; }

  /** Ombres portées du relief (balayage dans la direction du soleil) + ombres des nuages */
  bakeLight(clouds: { x: number; z: number; y: number; r: number }[]) {
    const d = U.uSunDir.value, h = this.h, L = this.light, sh = new Float32Array(N * N), cell = WORLD / N, ax = Math.abs(d.x) > Math.abs(d.z);
    const major = ax ? d.x : d.z, minor = (ax ? d.z : d.x) / Math.abs(major), drop = (d.y / Math.abs(major)) * cell, st = major > 0 ? -1 : 1, soft = drop * 0.6 + 6;
    for (let a = 0; a < N; a++) { const m = st < 0 ? N - 1 - a : a; for (let b = 0; b < N; b++) { const o = ax ? b * N + m : m * N + b, pm = m - st, pb = b + minor; let v = -1e3; if (a > 0 && pb >= 0 && pb < N - 1) { const q = pb | 0, f = pb - q, o1 = ax ? q * N + pm : pm * N + q, o2 = ax ? (q + 1) * N + pm : pm * N + q + 1; v = sh[o1] * (1 - f) + sh[o2] * f - drop; } const lit = 1 - smooth(-soft * 0.2, soft, v - h[o]); L[o * 4] = lit * 255; L[o * 4 + 1] = 255; L[o * 4 + 3] = clamp(-h[o] / 40) * 255; sh[o] = Math.max(v, h[o]); } }
    for (const c of clouds) { const t = c.y / Math.max(d.y, 0.1), cx = ((c.x - d.x * t) / WORLD + 0.5) * N, cz = ((c.z - d.z * t) / WORLD + 0.5) * N, r = (c.r / cell) * 0.9; for (let j = Math.max(0, (cz - r) | 0); j < Math.min(N, cz + r); j++) for (let i = Math.max(0, (cx - r) | 0); i < Math.min(N, cx + r); i++) { const g = Math.atan2(j - cz, i - cx), q = (Math.hypot(i - cx, j - cz) / r) * (1.05 + 0.15 * Math.sin(g * 3 + c.x) + 0.08 * Math.sin(g * 7 + c.z) + 0.05 * Math.sin(g * 13 + c.r)); const o = (j * N + i) * 4 + 1; L[o] = Math.min(L[o], 255 * (0.3 + 0.7 * smooth(0.4, 1, q))); } }
    this.lightTex.needsUpdate = true;
  }
}

/** Océan : grille polaire suivant la caméra, reflets depuis la LUT du ciel */
export function makeWater(terrain: Terrain) {
  const p: number[] = [0, 0, 0], ix: number[] = [], A = 64, R = 26;
  for (let r = 0; r < R; r++) { const d = 40 * Math.pow(1.36, r); for (let a = 0; a < A; a++) p.push(Math.cos((a / A) * 6.28318) * d, 0, Math.sin((a / A) * 6.28318) * d); }
  for (let a = 0; a < A; a++) { const b = (a + 1) % A; ix.push(0, 1 + b, 1 + a); for (let r = 0; r < R - 1; r++) { const q = 1 + r * A; ix.push(q + a, q + b, q + A + a, q + b, q + A + b, q + A + a); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: terrain.uniforms, side: THREE.DoubleSide,
    vertexShader: `varying vec3 vW; void main(){ vW = position + vec3(cameraPosition.x, 0., cameraPosition.z); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }`,
    fragmentShader: /* glsl */ `varying vec3 vW; ${LUT_GLSL} uniform sampler2D uNoise, uLight; uniform vec3 uSunCol, uAmbUp; uniform float uTime, uDry;
    vec2 wn(vec2 p){ return texture2D(uNoise, p).ba * 2. - 1.; }
    void main(){ vec3 v = cameraPosition - vW; float d = length(v); v /= d; vec2 p = vW.xz; float t = uTime;
      vec2 w = wn(p/38. + t*vec2(.030,.018)) * smoothstep(2500.,100.,d) + wn(p/170. - t*vec2(.011,.008)) * 1.0 * smoothstep(14000.,600.,d) + wn(p.yx/760. + t*.0035) * .8 + wn(p/3700.) * .35;
      float rough = mix(.06, .20, smoothstep(200., 9000., d)); vec3 n = normalize(vec3(w.x * .17, 1., w.y * .17));
      vec2 uv = p / ${WORLD.toFixed(1)} + .5; vec4 li = vec4(1.,1.,0.,1.);
      if (uDry > .5 && (uv.x < .002 || uv.x > .998 || uv.y < .002 || uv.y > .998)) { vec3 a = vec3(.434, .287, .144) * (.72 + .5 * texture2D(uNoise, p/5200.).r + .12 * texture2D(uNoise, p/640.).g); gl_FragColor = vec4(aerial(a * (uSunCol * .3183 * max(uSunDir.y, 0.) + uAmbUp), vW), 1.); return; } if (uv.x > 0. && uv.x < 1. && uv.y > 0. && uv.y < 1.) li = texture2D(uLight, uv + .5/${N}.); float dep = li.a * 40., sh = li.r * li.g;
      float nv = max(dot(n, v), .02), F = .02 + .98 * pow(1. - nv, 5.) * (1. - .45 * smoothstep(400., 6000., d));
      vec3 r = reflect(-v, n); r.y = abs(r.y) * .92 + .05; vec3 sky = skyLut(normalize(r), 1.);
      vec3 deep = mix(vec3(.0035,.016,.027), vec3(.018,.034,.024), uDry), shal = mix(vec3(.03,.135,.125), vec3(.09,.10,.055), uDry); w *= 1. - uDry * .72; vec3 body = mix(shal, deep, 1. - exp(-dep / 7.));
      vec3 c = body * (uSunCol * .3183 * max(uSunDir.y, 0.) * sh * 1.4 + uAmbUp * 1.6);
      c = mix(c, sky, F);
      vec3 h = normalize(v + uSunDir); float nh = max(dot(n, h), 0.), a2 = rough*rough*rough*rough + 1e-5, dn = nh*nh*(a2-1.)+1.; float D = a2 / (3.14159*dn*dn);
      c += uSunCol * min(D, 90.) * (.02 + .98*pow(1. - max(dot(h,v),0.), 5.)) * .25 * sh * smoothstep(0., .05, uSunDir.y);
      float fn = texture2D(uNoise, p/26. + w*.02 + t*.012).g * texture2D(uNoise, p/140. - t*.006).r; float foam = smoothstep(3.2, .2, dep + (fn-.25)*5.) * step(li.a, .3) * smoothstep(.1,.3,fn);
      foam += smoothstep(.47, .60, texture2D(uNoise, p/31. + t*vec2(.02,.012)).g * texture2D(uNoise, p/67. - t*.009).g + .16*texture2D(uNoise, p/900.).r) * .5 * smoothstep(5000., 300., d);
      foam *= 1. - uDry * .85; c = mix(c, vec3(.75) * (uSunCol*.3183*max(uSunDir.y,.1)*sh + uAmbUp), clamp(foam, 0., .85));
      gl_FragColor = vec4(aerial(c, vW), 1.); }`,
  }));
  m.frustumCulled = false; m.renderOrder = 2; return m;
}
