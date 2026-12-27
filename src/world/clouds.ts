import * as THREE from 'three';
import { U, LUT_GLSL } from './atmosphere';
import { rng } from '../util';

// Cumulus : volumes ray-marchés une seule fois au chargement (8 azimuts × 4 formes) dans un atlas, puis affichés en imposteurs.
const COLS = 8, ROWS = 4;
export class Clouds {
  mesh: THREE.Mesh; list: { x: number; y: number; z: number; r: number; k: number; h: number }[] = [];
  private rt: THREE.WebGLRenderTarget; private geo = new THREE.InstancedBufferGeometry(); private a = new THREE.InstancedBufferAttribute(new Float32Array(400 * 4), 4); private b = new THREE.InstancedBufferAttribute(new Float32Array(400 * 2), 2);
  private noise!: THREE.Data3DTexture; private sortT = 0; private order: number[] = [];
  constructor(private renderer: THREE.WebGLRenderer, private tile: number) {
    this.rt = new THREE.WebGLRenderTarget(COLS * tile, ROWS * tile, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const q = new THREE.PlaneGeometry(1, 1); this.geo.index = q.index; this.geo.setAttribute('position', q.attributes.position); this.geo.setAttribute('uv', q.attributes.uv); this.geo.setAttribute('iA', this.a); this.geo.setAttribute('iB', this.b); this.geo.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { ...U, uAtlas: { value: this.rt.texture } },
      vertexShader: `attribute vec4 iA; attribute vec2 iB; varying vec2 vUv; varying vec3 vW; varying vec2 vT; varying float vF, vK;
      void main(){ vec3 d = iA.xyz - cameraPosition; float l = length(d); vec3 f = d / l; vec3 r = normalize(vec3(-f.z, 0., f.x)); vec3 u = cross(r, f);
        vec2 q = position.xy; vW = iA.xyz + (r * q.x + u * q.y * iB.y) * iA.w; vUv = uv; float az = atan(f.z, f.x) / 6.2831853 + .5; vT = vec2(az * 8., iB.x); vF = smoothstep(.12, .55, l / iA.w); vK = d.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }`,
      fragmentShader: `varying vec2 vUv; varying vec3 vW; varying vec2 vT; varying float vF, vK; uniform sampler2D uAtlas; uniform vec3 uSunCol, uAmbUp, uAmbDown; ${LUT_GLSL}
      vec4 tl(float c){ return texture2D(uAtlas, (vec2(mod(c, 8.), vT.y) + clamp(vUv, .01, .99)) / vec2(8., 4.)); }
      void main(){ float c = vT.x - .5, i = floor(c); vec4 s = mix(tl(i), tl(i + 1.), smoothstep(.25,.75,c - i)); float al = s.a * vF; if (al < .004) discard;
        vec3 col = uSunCol * s.r * .42 + (mix(uAmbDown, uAmbUp, .35 + .65 * s.g) * 1.05) * s.a * (.55 + .45 * s.g / max(s.a, .01)); col *= vF;
        vec3 un = col / max(al, .01); gl_FragColor = vec4(aerial(un, vW) * al, al); }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 10;
  }
  async load() {
    const b = new Uint8Array(await (await fetch('world/clouds.bin')).arrayBuffer()), t = (this.noise = new THREE.Data3DTexture(b, 64, 64, 64));
    t.format = THREE.RGFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 2; t.needsUpdate = true;
  }
  bake() {
    const u = { uN: { value: this.noise }, uSun: { value: new THREE.Vector3() }, uSeed: { value: 0 } };
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: u, depthTest: false, vertexShader: 'varying vec2 vQ; void main(){ vQ = position.xy; gl_Position = vec4(position.xy, 0., 1.); }',
      fragmentShader: /* glsl */ `precision highp float; precision highp sampler3D; varying vec2 vQ; uniform sampler3D uN; uniform vec3 uSun; uniform float uSeed;
      float shape(vec3 p){ // amas de sphères aplaties à la base
        float d = 1e3; for (int i = 0; i < 14; i++) { float f = float(i) + uSeed * 17.; vec3 h = fract(sin(vec3(f*12.98, f*78.23, f*37.7)) * 43758.5); float r = mix(.13, .36, h.z*h.z) * (1. - .03*float(i)); vec3 c = vec3((h.x-.5)*1.05, -.42 + r*.45 + h.y*.36*(1.-abs(h.x-.5)*1.7), (h.z-.5)*.8); d = min(d, (length((p-c)*vec3(1.,1.12,1.)) - r)); }
        return max(d, -.44 - p.y + .05); }
      float dens(vec3 p, bool hi){ float s = shape(p); if (s > .2) return 0.; vec3 q = p*.7 + uSeed*.37; float n = texture(uN, q).r; float e = .5*(n-.42); if (hi) e += .17*(texture(uN, q*2.3).g - .42) + .07*(texture(uN, q*5.7).g - .42); float d = -s + e + .015; float base = smoothstep(-.47, -.36, p.y); return clamp(d*9., 0., 1.) * base; }
      void main(){ vec3 o = vec3(vQ, 1.2), rd = vec3(0.,0.,-1.); float T = 1., S = 0., Am = 0.; const float ST = 2.2/56.; float mu = dot(rd, uSun), g = .62; float ph = mix((1.-g*g)/pow(1.+g*g-2.*g*mu,1.5), .75, .5);
        float jit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233)))*43758.5);
        for (int i = 0; i < 56; i++) { vec3 p = o + rd*(float(i)+jit)*ST; float d = dens(p, true); if (d < .005) continue;
          float l = 0.; for (int j = 0; j < 6; j++) { float s = .035*pow(1.55, float(j)); l += dens(p + uSun*s*2., j < 3) * s; }
          float od = d*ST*24.; float tr = exp(-od); float sun = (exp(-l*17.) + .32*exp(-l*4.2) + .10*exp(-l*1.3)) * (1.-.55*exp(-d*9.)); float am = clamp(.5 + p.y*1.05, .08, 1.);
          S += T*(1.-tr)*sun*ph; Am += T*(1.-tr)*am; T *= tr; if (T < .01) break; }
        float a = 1.-T; float ed = smoothstep(1., .9, max(abs(vQ.x), abs(vQ.y))); gl_FragColor = vec4(min(S*.62, 1.), Am, 0., a) * ed; }`,
    }));
    const cam = new THREE.Camera(), r = this.renderer, s = U.uSunDir.value, T = this.tile; this.rt.scissorTest = true;
    for (let c = 0; c < COLS; c++) { const az = (c / COLS - 0.5) * Math.PI * 2, f = new THREE.Vector3(Math.cos(az), 0, Math.sin(az)), rt = new THREE.Vector3(-f.z, 0, f.x); u.uSun.value.set(s.dot(rt), s.y, -s.dot(f));
      for (let q = 0; q < ROWS; q++) { u.uSeed.value = q + 1; this.rt.viewport.set(c * T, q * T, T, T); this.rt.scissor.copy(this.rt.viewport); r.setRenderTarget(this.rt); r.render(quad, cam); } }
    this.rt.scissorTest = false; r.setRenderTarget(null); quad.geometry.dispose(); (quad.material as THREE.Material).dispose();
  }
  /** Répartit les nuages en évitant les sommets */
  scatter(n: number, seed: number, ground: (x: number, z: number) => number) {
    const R = rng(seed); this.list = [];
    for (let i = 0; i < n * 4 && this.list.length < n; i++) { const x = (R() - 0.5) * 62000, z = (R() - 0.5) * 62000, big = R(), s = 1100 + 2600 * big * big, y = 1750 + R() * 700 + s * 0.12; if (ground(x, z) > y - s * 0.42 || this.list.length > 390) continue; const m = 1 + ((R() * 3) | 0); for (let k = 0; k < m; k++) this.list.push({ x: x + (R() - 0.5) * s * 1.3, y: y + R() * 60, z: z + (R() - 0.5) * s * 1.3, r: s * (k ? 0.6 : 1), k: (R() * ROWS) | 0, h: 0.62 + R() * 0.3 }); }
    this.order = this.list.map((_, i) => i); this.sortT = 0;
  }
  /** Renvoie la densité de nuage à la position de la caméra (0..1) */
  update(p: THREE.Vector3, dt: number) {
    let inside = 0; const L = this.list; for (const c of L) { const d = Math.hypot((p.x - c.x) / c.r, (p.y - c.y + c.r * 0.08) / (c.r * c.h * 0.62), (p.z - c.z) / c.r); inside = Math.max(inside, 1 - d / 0.36); }
    if ((this.sortT -= dt) <= 0) { this.sortT = 0.25; const D = L.map((c) => (c.x - p.x) ** 2 + (c.y - p.y) ** 2 + (c.z - p.z) ** 2); this.order.sort((i, j) => D[j] - D[i]); this.order.forEach((k, i) => { const c = L[k]; this.a.setXYZW(i, c.x, c.y, c.z, c.r * 1.5); this.b.setXY(i, c.k, c.h); }); this.a.needsUpdate = this.b.needsUpdate = true; this.geo.instanceCount = L.length; }
    return Math.max(0, Math.min(1, inside * 1.6));
  }
}
