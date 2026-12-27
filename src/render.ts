import * as THREE from 'three';
import { U } from './world/atmosphere';
import { clamp, isTouch } from './util';

/** Rendu HDR : scène MSAA -> chaîne de bloom -> étalonnage ACES */
export class Pipeline {
  renderer: THREE.WebGLRenderer; scale = 1; fx = { white: 0, hurt: 0, black: 0, speed: 0, flash: 0, sunVis: 1 };
  private rt: THREE.WebGLRenderTarget; private mips: THREE.WebGLRenderTarget[] = []; private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); private cam = new THREE.Camera();
  private down: THREE.ShaderMaterial; private up: THREE.ShaderMaterial; private comp: THREE.ShaderMaterial; private maxDpr: number;

  constructor(canvas: HTMLCanvasElement, public hq: boolean) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: false });
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFShadowMap; this.renderer.info.autoReset = false;
    this.maxDpr = Math.min(devicePixelRatio, hq && isTouch ? 2.25 : 1.5);
    const o = { type: THREE.HalfFloatType, depthBuffer: false }; this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: hq ? 4 : 2 });
    for (let i = 0; i < 6; i++) this.mips.push(new THREE.WebGLRenderTarget(4, 4, o));
    const vs = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }', mk = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string) => new THREE.ShaderMaterial({ uniforms, vertexShader: vs, fragmentShader, depthTest: false, depthWrite: false });
    this.down = mk({ t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } }, `varying vec2 vUv; uniform sampler2D t; uniform vec2 px; uniform float first; vec3 s(vec2 o){ vec3 c = min(texture2D(t, vUv + o*px).rgb, vec3(60.)); if (first > .5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(1.6, 6., l) / (1. + l*.05); } return c; }
      void main(){ gl_FragColor = vec4(s(vec2(0.))*.25 + (s(vec2(-1.,-1.))+s(vec2(1.,-1.))+s(vec2(-1.,1.))+s(vec2(1.,1.)))*.125 + (s(vec2(-2.,0.))+s(vec2(2.,0.))+s(vec2(0.,2.))+s(vec2(0.,-2.)))*.0625, 1.); }`);
    this.up = mk({ t: { value: null }, px: { value: new THREE.Vector2() } }, `varying vec2 vUv; uniform sampler2D t; uniform vec2 px; void main(){ vec3 c = texture2D(t, vUv).rgb*.25; for (int i = 0; i < 8; i++) { float a = float(i)*.7853982; c += texture2D(t, vUv + vec2(cos(a), sin(a))*px*1.3).rgb*.09375; } gl_FragColor = vec4(c*.85, 1.); }`);
    this.up.blending = THREE.AdditiveBlending; this.up.transparent = true;
    this.comp = mk({ t: { value: null }, b: { value: null }, exposure: { value: 0.4 }, uSun: { value: new THREE.Vector3() }, asp: { value: 1 }, white: { value: 0 }, hurt: { value: 0 }, black: { value: 0 }, speed: { value: 0 }, flash: { value: 0 }, uTime: U.uTime, uSunCol: U.uSunCol, uAmbUp: U.uAmbUp }, /* glsl */ `
      varying vec2 vUv; uniform sampler2D t, b; uniform float exposure, asp, white, hurt, black, speed, flash, uTime; uniform vec3 uSun, uSunCol, uAmbUp;
      vec3 aces(vec3 v){ mat3 A = mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777), B = mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); v = A*v; v = (v*(v+.0245786)-.000090537)/(v*(.983729*v+.4329510)+.238081); return clamp(B*v, 0., 1.); }
      float ghost(vec2 p, vec2 c, float r){ return smoothstep(r, r*.55, length((p-c)*vec2(asp,1.))); }
      void main(){ vec2 d = vUv - .5; vec3 c = texture2D(t, vUv).rgb;
        if (speed > .01) { float k = speed * smoothstep(.18, .75, length(d)) * .035; for (int i = 1; i < 5; i++) c += texture2D(t, vUv - d*k*float(i)).rgb; c /= 5.; }
        c += texture2D(b, vUv).rgb * .11;
        if (uSun.z > .0) { vec2 s = uSun.xy, q = vUv; float f = uSun.z; vec3 sc = uSunCol * .02 * f; vec2 a = (vUv - s) * vec2(asp, 1.); float r = length(a);
          c += sc * (.55*exp(-r*5.) + .5*exp(-r*18.) + .10*pow(max(0., 1.-abs(a.y)*26.), 3.)*exp(-abs(a.x)*2.4));
          c += sc * (vec3(.10,.22,.16)*ghost(q, .5-(s-.5)*.42, .05) + vec3(.22,.12,.06)*ghost(q, .5-(s-.5)*.75, .10) + vec3(.07,.10,.22)*ghost(q, .5+(s-.5)*.45, .032)) * .35; }
        c = mix(c, uAmbUp*1.9 + uSunCol*.08, white); c += flash * vec3(3.2,2.4,1.5);
        c = aces(c * exposure * 1.25);
        float l = dot(c, vec3(.2126,.7152,.0722)); c = mix(vec3(l), c, 1.09); c = mix(c, c*c*(3.-2.*c), .22); c *= mix(vec3(.985,1.,1.03), vec3(1.02,1.,.97), l);
        float v = length(d * vec2(1., .85)); c *= 1. - .55*smoothstep(.42, .95, v); c = mix(c, c*vec3(.0), smoothstep(1.25 - black*1.35, 1.35 - black*.8, v + .35)*step(.01, black)); c = mix(c, vec3(.5,.02,.0), hurt * smoothstep(.25,.8,v));
        c += (fract(sin(dot(gl_FragCoord.xy + fract(uTime)*91., vec2(12.9898,78.233)))*43758.5453) - .5) * .007;
        gl_FragColor = vec4(c, 1.); #include <colorspace_fragment>
      }`.replace('; #include', ';\n#include'));
    this.resize();
  }
  resize() {
    const w = innerWidth, h = innerHeight, d = this.maxDpr * this.scale; this.renderer.setPixelRatio(d); this.renderer.setSize(w, h, false);
    let x = Math.round(w * d), y = Math.round(h * d); this.rt.setSize(x, y); for (const m of this.mips) { x = Math.max(2, x >> 1); y = Math.max(2, y >> 1); m.setSize(x, y); }
  }
  /** Compile les shaders à l'avance pour éviter les saccades en vol */
  warm(scene: THREE.Scene, cam: THREE.Camera) { this.renderer.setRenderTarget(this.rt); this.renderer.compile(scene, cam); this.renderer.setRenderTarget(null); }
  /** Incrustation infrarouge (caméra de désignation) */
  renderPip(scene: THREE.Scene, cam: THREE.PerspectiveCamera, r: { x: number; y: number; w: number; h: number }, exposure: number) {
    this.flir.uniforms.k.value = exposure * 2.6;
    const R = this.renderer, d = R.getPixelRatio(), t = (this.pipRt ??= new THREE.WebGLRenderTarget(360, 204, { type: THREE.HalfFloatType })); R.shadowMap.autoUpdate = false; R.setRenderTarget(t); R.render(scene, cam); R.shadowMap.autoUpdate = true;
    this.flir.uniforms.t.value = t.texture; this.quad.material = this.flir; R.setRenderTarget(null); R.setViewport(r.x, innerHeight - r.y - r.h, r.w, r.h); R.autoClear = false; R.render(this.quad, this.cam); R.autoClear = true; R.setViewport(0, 0, R.domElement.width / d, R.domElement.height / d);
  }
  private pipRt?: THREE.WebGLRenderTarget; private flir = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, k: { value: 1 }, uTime: U.uTime }, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: `varying vec2 vUv; uniform sampler2D t; uniform float uTime, k; void main(){ vec3 c = texture2D(t, vUv).rgb * k; float heat = clamp((c.r - c.b * 1.1) * .35, 0., 1.), l = dot(c, vec3(.25,.4,.35)); l = 1. - exp(-l * 1.25); l = mix(.05 + l * .72, 1., smoothstep(.45, 1., heat)); l += (fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 77., vec2(12.99,78.23))) * 43758.5) - .5) * .07; l *= .94 + .06 * sin(vUv.y * 420.); gl_FragColor = vec4(vec3(l) * vec3(.93,1.,.96), 1.); }` });
  private pass(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) { this.quad.material = m; this.renderer.setRenderTarget(to); this.renderer.render(this.quad, this.cam); }
  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera, exposure: number) {
    const r = this.renderer; r.info.reset(); r.autoClear = true; r.setRenderTarget(this.rt); r.render(scene, cam); r.autoClear = false; r.shadowMap.needsUpdate = true;
    let src = this.rt; this.mips.forEach((m, i) => { this.down.uniforms.t.value = src.texture; this.down.uniforms.px.value.set(1 / src.width, 1 / src.height); this.down.uniforms.first.value = i ? 0 : 1; this.pass(this.down, m); src = m; });
    for (let i = this.mips.length - 1; i > 0; i--) { const s = this.mips[i]; this.up.uniforms.t.value = s.texture; this.up.uniforms.px.value.set(1 / s.width, 1 / s.height); this.pass(this.up, this.mips[i - 1]); }
    const u = this.comp.uniforms, s = U.uSunDir.value, p = new THREE.Vector3().copy(cam.position).addScaledVector(s, 1000).project(cam), front = s.dot(cam.getWorldDirection(new THREE.Vector3())) > 0;
    const edge = clamp(1.25 - Math.max(Math.abs(p.x), Math.abs(p.y))) / 0.25; u.uSun.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, front ? clamp(edge) * this.fx.sunVis * (1 - this.fx.white) : 0);
    u.t.value = this.rt.texture; u.b.value = this.mips[0].texture; u.exposure.value = exposure; u.asp.value = cam.aspect; u.white.value = this.fx.white; u.hurt.value = this.fx.hurt; u.black.value = this.fx.black; u.speed.value = this.fx.speed; u.flash.value = this.fx.flash;
    this.pass(this.comp, null); r.autoClear = true;
  }
}
