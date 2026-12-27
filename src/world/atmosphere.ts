import * as THREE from 'three';

// Diffusion atmosphérique (Rayleigh + Mie + ozone) précalculée dans une LUT équirectangulaire.
// La même LUT sert au ciel, à la perspective aérienne, aux reflets de l'eau et à l'éclairage ambiant.
export const SUN_E = 20;
/** Éclairement lunaire rapporté au soleil (compensé par l'exposition) */
const MOON = 0.075;
const BR = [5.8e-6, 13.5e-6, 33.1e-6], BO = [0.65e-6 * 2.1, 1.88e-6 * 2.1, 0.085e-6 * 2.1];

export interface SkyPreset { elevation: number; azimuth: number; haze: number; exposure: number; cirrus: number; clouds: number; night?: boolean }

/** Uniforms partagés par tous les matériaux */
export const U = {
  uSkyLut: { value: null as THREE.Texture | null },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Color() },
  uAmbUp: { value: new THREE.Color() },
  uAmbDown: { value: new THREE.Color() },
  uHaze: { value: 1 },
  uTime: { value: 0 },
  uNight: { value: 0 },
  uNoise: { value: null as THREE.Texture | null },
};

export const LUT_GLSL = /* glsl */ `
uniform sampler2D uSkyLut; uniform vec3 uSunDir; uniform float uHaze;
vec3 skyLut(vec3 d, float lod){
  float el = clamp(asin(clamp(d.y,-1.,1.)) / 1.5707963, 0.0, 1.0);
  return textureLod(uSkyLut, vec2(atan(d.z, d.x) * 0.15915494 + 0.5, sqrt(el) * 0.98 + 0.01), lod).rgb;
}
// Transmittance + lumière diffusée entre la caméra et un point du monde
vec3 aerial(vec3 col, vec3 wp){
  vec3 v = wp - cameraPosition; float d = length(v); vec3 dir = v / max(d, 1e-3);
  float y0 = max(cameraPosition.y, 0.0), y1 = max(wp.y, 0.0), dy = y1 - y0;
  float hr = abs(dy) > 1.0 ? (exp(-y0/8000.) - exp(-y1/8000.)) * 8000. / dy : exp(-y0/8000.);
  float hm = abs(dy) > 1.0 ? (exp(-y0/1300.) - exp(-y1/1300.)) * 1300. / dy : exp(-y0/1300.);
  vec3 tau = d * (vec3(5.8e-6,13.5e-6,33.1e-6) * 1.15 * hr + 2.4e-5 * uHaze * hm);
  vec3 T = exp(-tau);
  dir.y = max(dir.y, 0.0) + 0.004;
  return col * T + skyLut(normalize(dir), 0.0) * (1.0 - T);
}`;

const BAKE_FRAG = /* glsl */ `
precision highp float; varying vec2 vUv; uniform vec3 uSunDir; uniform float uHaze, uNight;
const float Rg = 6360e3, Rt = 6420e3; const vec3 bR = vec3(${BR.map((v) => v.toExponential()).join(',')}); const vec3 bO = vec3(${BO.map((v) => v.toExponential()).join(',')});
float sph(vec3 o, vec3 d, float r){ float b = dot(o,d), c = dot(o,o)-r*r, h = b*b-c; return h < 0. ? -1. : -b + sqrt(h); }
void main(){
  float az = (vUv.x - .5) * 6.2831853, el = pow(clamp((vUv.y - .01) / .98, 0., 1.), 2.) * 1.5707963;
  vec3 d = vec3(cos(el)*cos(az), sin(el), cos(el)*sin(az)), o = vec3(0., Rg + 300., 0.);
  float bM = 7e-6 * uHaze, L = sph(o, d, Rt), mu = dot(d, uSunDir), g = .78;
  float pR = .0596831*(1.+mu*mu), pM = .1193662*((1.-g*g)*(1.+mu*mu))/((2.+g*g)*pow(1.+g*g-2.*g*mu,1.5));
  vec3 sR = vec3(0.), sM = vec3(0.), sA = vec3(0.); float dR = 0., dM = 0., dO = 0., t0 = 0.;
  for (int i = 0; i < 32; i++) {
    float t1 = L * pow(float(i+1)/32., 2.), dt = t1 - t0; vec3 p = o + d*(t0+dt*.5); t0 = t1;
    float h = length(p) - Rg, hr = exp(-h/8000.)*dt, hm = exp(-h/1200.)*dt, ho = max(0., 1.-abs(h-25e3)/15e3)*dt;
    dR += hr; dM += hm; dO += ho;
    float l = sph(p, uSunDir, Rt), ds = l/8., lR = 0., lM = 0., lO = 0.; float vis = 1.;
    for (int j = 0; j < 8; j++) { vec3 q = p + uSunDir*(float(j)+.5)*ds; float hh = length(q)-Rg; if (hh < 0.) vis = 0.; lR += exp(-hh/8000.)*ds; lM += exp(-hh/1200.)*ds; lO += max(0.,1.-abs(hh-25e3)/15e3)*ds; }
    vec3 T = exp(-(bR*(dR+lR) + bM*1.1*(dM+lM) + bO*(dO+lO))) * vis;
    vec3 Tv = exp(-(bR*dR + bM*1.1*dM));
    sR += T*hr; sM += T*hm; sA += Tv*(bR*hr + bM*hm);
  }
  float up = smoothstep(-.12, .35, uSunDir.y);
  vec3 ms = sA * mix(vec3(.018,.022,.04), vec3(.05,.058,.07), up); // diffusion multiple approchée
  vec3 c = ${SUN_E.toFixed(1)} * (sR*bR*pR + sM*bM*pM*.85 + ms); if (uNight > .5) c = mix(vec3(dot(c, vec3(.3,.6,.1))), c, .4) * vec3(.62,.82,1.2) * ${MOON}; // clair de lune
  gl_FragColor = vec4(c, 1.);
}`;

function sunTransmittance(dir: THREE.Vector3, haze: number) {
  const Rg = 6360e3, Rt = 6420e3, oy = Rg + 300, b = oy * dir.y, L = -b + Math.sqrt(b * b - oy * oy + Rt * Rt);
  let r = 0, m = 0, o = 0; const n = 200, ds = L / n;
  for (let i = 0; i < n; i++) { const t = (i + 0.5) * ds, h = Math.hypot(oy + dir.y * t, Math.sqrt(1 - dir.y ** 2) * t) - Rg; r += Math.exp(-h / 8000) * ds; m += Math.exp(-h / 1200) * ds; o += Math.max(0, 1 - Math.abs(h - 25e3) / 15e3) * ds; }
  return BR.map((bR, i) => Math.exp(-(bR * r + 7e-6 * 1.1 * haze * m + BO[i] * o)));
}

/** Bruit fbm tuilable 256² (R = basses fréquences, G = détails, BA = normale de vagues) */
function makeNoise() {
  const S = 256, d = new Uint8Array(S * S * 4), layers = (per: number, oct: number, seed: number) => {
    const out = new Float32Array(S * S); let amp = 1, tot = 0;
    for (let o = 0, p = per; o < oct; o++, p *= 2, amp *= 0.55) {
      const g = new Float32Array(p * p); let s = seed + o * 101; for (let i = 0; i < g.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) | 0; g[i] = (s >>> 8) / 0xffffff; }
      tot += amp;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const fx = (x / S) * p, fy = (y / S) * p, xi = fx | 0, yi = fy | 0; let u = fx - xi, v = fy - yi; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const a = g[yi * p + xi], b = g[yi * p + ((xi + 1) % p)], c = g[((yi + 1) % p) * p + xi], e = g[((yi + 1) % p) * p + ((xi + 1) % p)]; out[y * S + x] += amp * (a + (b - a) * u + (c - a) * v + (a - b - c + e) * u * v); }
    }
    for (let i = 0; i < out.length; i++) out[i] /= tot; return out;
  };
  const a = layers(4, 6, 7), b = layers(16, 4, 99), w = layers(8, 5, 1234);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, nx = w[y * S + ((x + 1) % S)] - w[y * S + ((x + S - 1) % S)], ny = w[((y + 1) % S) * S + x] - w[((y + S - 1) % S) * S + x];
    d[i * 4] = a[i] * 255; d[i * 4 + 1] = b[i] * 255; d[i * 4 + 2] = Math.max(0, Math.min(255, 128 - nx * 900)); d[i * 4 + 3] = Math.max(0, Math.min(255, 128 - ny * 900));
  }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}

export class Atmosphere {
  sky: THREE.Mesh; sun = new THREE.DirectionalLight(0xffffff, 1); preset!: SkyPreset;
  private rt = new THREE.WebGLRenderTarget(512, 256, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping });
  private uCirrus = { value: 0.5 }; private env?: THREE.WebGLRenderTarget;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene) {
    U.uNoise.value = makeNoise(); U.uSkyLut.value = this.rt.texture;
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { ...U, uCirrus: this.uCirrus, uDisc: { value: 1 } },
      vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position = p.xyww; }`,
      fragmentShader: `varying vec3 vD; ${LUT_GLSL} uniform sampler2D uNoise; uniform vec3 uSunCol; uniform float uTime, uCirrus, uDisc, uNight;
      void main(){ vec3 d = normalize(vD); vec3 q = d; q.y = max(d.y, 0.0) + .004; q = normalize(q); vec3 c = skyLut(q, 0.);
        if (d.y > .02) { vec2 p = d.xz / (d.y + .12) * .16; float n = texture2D(uNoise, p * vec2(1.,2.2) + uTime*.00025).r, m = texture2D(uNoise, p * vec2(3.1,6.3) + n*.35).g, k = texture2D(uNoise, p*.31).r;
          float a = smoothstep(.42,.78, n*.6 + m*.4 + (k-.5)*.7) * uCirrus * smoothstep(.02,.22,d.y); float mu = max(dot(d,uSunDir),0.);
          c = mix(c, c*.55 + uSunCol*(.055 + .22*pow(mu,12.)), a*.62); }
        float mu = dot(d, uSunDir); if (uNight > .5) { vec3 p = d * 230., id = floor(p), f = fract(p) - .5; float h = fract(sin(dot(id, vec3(12.9898,78.233,37.719))) * 43758.5453), k = fract(h * 917.3);
          c += step(.982, h) * smoothstep(.4, 0., length(f)) * (.12 + k*k*k*1.3) * mix(vec3(1.,.82,.62), vec3(.72,.86,1.2), fract(h * 71.)) * smoothstep(.0,.3,d.y) * uDisc; float mo = smoothstep(.99986,.9999,mu); c += uDisc * uSunCol * (mo * (4. + 3. * texture2D(uNoise, d.xz * 22.).r) + .05*pow(max(mu,0.),700.)); }
        else c += uSunCol * uDisc * (smoothstep(.99994,.99998,mu)*60. + .35*pow(max(mu,0.),900.));
        gl_FragColor = vec4(c, 1.); }`,
    }));
    this.sky.frustumCulled = false; this.sky.renderOrder = 5; scene.add(this.sky);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(1024, 1024); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    const c = this.sun.shadow.camera; c.left = c.bottom = -10; c.right = c.top = 10; c.near = 1; c.far = 80; scene.add(this.sun, this.sun.target);
  }

  setPreset(p: SkyPreset) {
    this.preset = p; const el = (p.elevation * Math.PI) / 180, az = (p.azimuth * Math.PI) / 180;
    U.uSunDir.value.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)); U.uHaze.value = p.haze; U.uNight.value = p.night ? 1 : 0; this.uCirrus.value = p.cirrus;
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: { uSunDir: U.uSunDir, uHaze: U.uHaze, uNight: U.uNight }, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.,1.); }', fragmentShader: BAKE_FRAG, depthTest: false }));
    const r = this.renderer; r.setRenderTarget(this.rt); r.render(quad, new THREE.Camera()); quad.geometry.dispose(); (quad.material as THREE.Material).dispose();
    // Ambiante : moyenne de la LUT relue sur CPU
    const W = 512, Hh = 256, px = new Uint16Array(W * Hh * 4); r.readRenderTargetPixels(this.rt, 0, 0, W, Hh, px); r.setRenderTarget(null);
    const s = [0, 0, 0], hz = [0, 0, 0]; let ws = 0, wh = 0;
    for (let y = 4; y < Hh; y += 6) { const e = ((y / Hh) ** 2 * Math.PI) / 2, w = Math.cos(e) * Math.sin(e) * (y / Hh); for (let x = 0; x < W; x += 8) { const i = (y * W + x) * 4; for (let k = 0; k < 3; k++) { const v = THREE.DataUtils.fromHalfFloat(px[i + k]); s[k] += v * w; if (y < 60) hz[k] += v; } ws += w; if (y < 60) wh++; } }
    if (!(s[1] > 0)) { ws = wh = 1; [0.9, 1.15, 1.7].forEach((v, k) => { s[k] = v * Math.max(0.25, Math.sin(el)); hz[k] = s[k] * 1.6; }); } // lecture GPU indisponible : valeurs moyennes
    { const c = s.map((v) => v / ws), l = (c[0] + c[1] + c[2]) / 3; U.uAmbUp.value.setRGB(c[0] * 0.65 + l * 0.35, c[1] * 0.65 + l * 0.35, c[2] * 0.65 + l * 0.35); }
    const T = sunTransmittance(U.uSunDir.value, p.haze); if (p.night) { const l = T[0] * 0.3 + T[1] * 0.6 + T[2] * 0.1; [0.62, 0.82, 1.2].forEach((v, i) => (T[i] = (l * 0.6 + T[i] * 0.4) * v * MOON)); } U.uSunCol.value.setRGB(T[0] * SUN_E, T[1] * SUN_E, T[2] * SUN_E);
    const bounce = (Math.max(0.05, Math.sin(el)) * 0.13) / Math.PI;
    U.uAmbDown.value.setRGB((hz[0] / wh) * 0.12 + U.uSunCol.value.r * bounce, (hz[1] / wh) * 0.12 + U.uSunCol.value.g * bounce, (hz[2] / wh) * 0.12 + U.uSunCol.value.b * bounce * 0.8);
    this.sun.color.copy(U.uSunCol.value).multiplyScalar(1 / SUN_E); this.sun.intensity = SUN_E;
    // Carte d'environnement PBR
    const es = new THREE.Scene(), m = this.sky.material as THREE.ShaderMaterial; m.uniforms.uDisc.value = 0; es.add(this.sky);
    const g = new THREE.Mesh(new THREE.SphereGeometry(0.9, 32, 16, 0, Math.PI * 2, Math.PI * 0.503, Math.PI / 2), new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { ...U }, vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }', fragmentShader: `varying vec3 vP; ${LUT_GLSL} uniform vec3 uAmbDown; void main(){ vec3 d = normalize(vP); float k = smoothstep(0., -.25, d.y); d.y = .01; gl_FragColor = vec4(mix(skyLut(normalize(d),0.)*.8, uAmbDown*1.6, k), 1.); }` }));
    g.renderOrder = 6; es.add(g);
    const pm = new THREE.PMREMGenerator(r); this.env?.dispose(); this.env = pm.fromScene(es, 0, 0.1, 10); pm.dispose(); m.uniforms.uDisc.value = 1; this.scene.add(this.sky);
    this.scene.environment = this.env.texture;
  }
  /** Centre le frustum d'ombre sur le joueur */
  follow(p: THREE.Vector3) { this.sun.target.position.copy(p); this.sun.position.copy(p).addScaledVector(U.uSunDir.value, 40); }
}

/** Ajoute la perspective aérienne à un matériau three standard. `extra` permet d'autres modifications du shader. */
export function applyAerial<T extends THREE.Material>(mat: T, extra?: (s: THREE.WebGLProgramParametersWithUniforms) => void, key = ''): T {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAer;').replace('#include <project_vertex>', '#include <project_vertex>\nvAer = cameraPosition + transpose(mat3(viewMatrix)) * mvPosition.xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vAer; ${LUT_GLSL}`).replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb = aerial(gl_FragColor.rgb, vAer);');
    extra?.(s);
  };
  mat.customProgramCacheKey = () => 'aer' + key; return mat;
}
