import * as THREE from 'three';
import { applyAerial } from './atmosphere';
import { rng } from '../util';

// Façades procédurales : 1 tuile = 12 m × 12 m (4 travées × 4 étages)
export const STYLE = { apartment: 0, office: 1, metal: 2, bunker: 3, roof: 4, inside: 5 } as const;
const S = 512, B = S / 4;

function draw(layer: number) {
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c.getContext('2d', { willReadFrequently: true })!; }, a = mk(), h = mk(), R = rng(layer * 77 + 5); // h : R = rugosité, G = métal/verre, B = relief
  const fill = (x: number, y: number, w: number, hh: number, c: string, m?: string) => { a.fillStyle = c; a.fillRect(x, y, w, hh); if (m) { h.fillStyle = m; h.fillRect(x, y, w, hh); } };
  const noise = (n: number, al: number, s: number) => { for (let i = 0; i < n; i++) { a.fillStyle = R() > 0.5 ? `rgba(255,250,240,${R() * al})` : `rgba(20,18,15,${R() * al})`; a.fillRect(R() * S, R() * S, R() * s, R() * s); } };
  const streaks = (n: number, al: number) => { for (let i = 0; i < n; i++) { const x = R() * S, y = R() * S, L = 20 + R() * 120, g = a.createLinearGradient(0, y, 0, y + L); g.addColorStop(0, `rgba(38,32,24,${R() * al})`); g.addColorStop(1, 'rgba(38,32,24,0)'); a.fillStyle = g; a.fillRect(x, y, 1 + R() * 5, L); } };
  if (layer === 0) {
    fill(0, 0, S, S, '#bcb4a4', 'rgb(225,0,150)'); noise(1500, 0.07, 26);
    for (let y = 0; y < 4; y++) { fill(0, y * B, S, 5, '#948d7f', 'rgb(225,0,90)'); for (let x = 0; x < 4; x++) { const X = x * B + 28, Y = y * B + 30; fill(X - 5, Y - 5, 82, 78, '#a49d8f', 'rgb(200,0,185)'); fill(X, Y, 72, 68, '#23282c', 'rgb(28,255,60)'); if (R() > 0.55) fill(X + 2, Y + 2, 68, 12 + R() * 48, '#b9b2a2', 'rgb(160,0,80)'); fill(X + 34, Y, 4, 68, '#c9c6bd', 'rgb(130,0,110)'); if (R() > 0.7) { fill(X + 6, Y + 74, 40, 20, '#c4c2ba', 'rgb(140,0,235)'); fill(X + 11, Y + 78, 18, 12, '#4b4b48'); } } }
    for (let y = 0; y < 4; y++) fill(3 * B + 4, y * B + 84, B - 10, 34, '#8d877a', 'rgb(210,0,245)'); streaks(240, 0.3);
  } else if (layer === 1) {
    fill(0, 0, S, S, '#1d2930', 'rgb(16,255,120)'); for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) { const q = R(); fill(x * 64, y * B, 64, B, q > 0.8 ? '#33434a' : q > 0.4 ? '#22313a' : '#1a262e', `rgb(${14 + R() * 16},255,${116 + R() * 8})`); if (R() > 0.75) fill(x * 64 + 3, y * B + 4, 58, 20 + R() * 60, '#5d6a6c', 'rgb(40,190,120)'); }
    for (let y = 0; y < 4; y++) { fill(0, y * B + 100, S, 28, '#5d6b72', 'rgb(70,120,150)'); fill(0, y * B, S, 4, '#8f989c', 'rgb(90,120,210)'); } for (let x = 0; x < 8; x++) fill(x * 64, 0, 5, S, '#8f989c', 'rgb(90,120,220)'); streaks(60, 0.12);
  } else if (layer === 2) {
    fill(0, 0, S, S, '#a2aaae', 'rgb(120,130,128)'); for (let x = 0; x < S; x += 16) { fill(x, 0, 6, S, 'rgba(40,46,50,.4)'); h.fillStyle = 'rgb(125,130,40)'; h.fillRect(x, 0, 6, S); } fill(0, 0, S, 7, '#63696c', 'rgb(110,150,230)'); fill(0, S / 2, S, 4, '#6d7376'); noise(500, 0.08, 40); for (let i = 0; i < 90; i++) { const x = R() * S, y = R() * S, L = 20 + R() * 130, g = a.createLinearGradient(0, y, 0, y + L); g.addColorStop(0, `rgba(110,62,32,${0.15 + R() * 0.5})`); g.addColorStop(1, 'rgba(110,62,32,0)'); a.fillStyle = g; a.fillRect(x, y, 1 + R() * 7, L); }
    for (let x = 0; x < 4; x++) if (x !== 2) fill(x * B + 14, 40, 100, 30, '#39454a', 'rgb(40,230,90)');
  } else if (layer === 3) {
    fill(0, 0, S, S, '#9d9a88', 'rgb(235,0,150)'); noise(2600, 0.1, 30); for (let y = 0; y < S; y += 64) { fill(0, y, S, 2, 'rgba(40,38,30,.5)'); h.fillStyle = 'rgb(235,0,90)'; h.fillRect(0, y, S, 3); } for (let x = 0; x < S; x += 128) { h.fillStyle = 'rgb(235,0,100)'; h.fillRect(x, 0, 3, S); fill(x, 0, 2, S, 'rgba(40,38,30,.4)'); }
    for (let y = 0; y < 4; y += 2) for (let x = 0; x < 4; x++) fill(x * B + 40, y * B + 44, 50, 24, '#15181a', 'rgb(60,160,20)'); streaks(320, 0.42);
  } else if (layer === 4) { fill(0, 0, S, S, '#85817a', 'rgb(240,0,128)'); noise(7000, 0.16, 7); noise(90, 0.12, 120); for (let y = 0; y < S; y += 128) fill(0, y, S, 2, 'rgba(25,24,22,.45)', undefined); streaks(40, 0.2); }
  else {
    fill(0, 0, S, S, '#1b1917', 'rgb(250,0,20)'); for (let y = 0; y < 4; y++) { const g = a.createLinearGradient(0, y * B, 0, y * B + B); g.addColorStop(0, '#0e0d0c'); g.addColorStop(1, '#3d3832'); a.fillStyle = g; a.fillRect(0, y * B, S, B); }
    for (let y = 0; y < 4; y++) { fill(0, y * B - 2, S, 18, '#8d867a', 'rgb(240,0,220)'); for (let i = 0; i < 26; i++) fill(R() * S, y * B + 10, 2 + R() * 10, 4 + R() * 16, '#6f695e', 'rgb(240,0,200)'); for (let i = 0; i < 9; i++) { const w = 8 + R() * 40, q = 10 + R() * 34; fill(R() * S, y * B + B - q, w, q, `rgb(${70 + R() * 60},${62 + R() * 50},${52 + R() * 40})`, 'rgb(240,0,150)'); } for (let i = 0; i < 12; i++) { a.strokeStyle = '#4a2f1e'; a.lineWidth = 1.5; a.beginPath(); const x = R() * S; a.moveTo(x, y * B + 14); a.lineTo(x + R() * 16 - 8, y * B + 22 + R() * 22); a.stroke(); } } for (let x = 0; x < 4; x++) fill(x * B, 0, 16, S, '#7a746a', 'rgb(240,0,190)'); noise(1600, 0.16, 16);
  }
  return [a, h].map((c) => new Uint8Array(c.getImageData(0, 0, S, S).data.buffer));
}
function arrays() {
  const c = new Uint8Array(S * S * 4 * 6), h = new Uint8Array(S * S * 4 * 6); for (let l = 0; l < 6; l++) { const [a, b] = draw(l); c.set(a, l * S * S * 4); h.set(b, l * S * S * 4); }
  return [c, h].map((d, i) => { const t = new THREE.DataArrayTexture(d, S, S, 6); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; if (!i) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; });
}

let mat: THREE.Material | undefined;
/** Matériau commun aux bâtiments intacts, cellules fracturées et conteneurs. Attributs par instance : iCell, iSize, iDim, iSty(style, teinte, suie, lumière) */
export function facadeMaterial() {
  if (mat) return mat; const [c, h] = arrays();
  mat = applyAerial(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), (s) => {
    s.uniforms.uFa = { value: c }; s.uniforms.uFh = { value: h };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 iCell, iSize, iDim; attribute vec4 iSty; varying vec3 vL, vLn, vDim; varying vec4 vSty;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = iCell + position * iSize; vLn = normal; vDim = iDim; vSty = iSty;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nprecision highp sampler2DArray; uniform sampler2DArray uFa, uFh; varying vec3 vL, vLn, vDim; varying vec4 vSty; vec4 fH; float fWin;
      vec3 fN(vec3 N, vec3 P, float hh, float k){ vec3 sx = dFdx(P), sy = dFdy(P), r1 = cross(sy, N), r2 = cross(N, sx); float d = dot(sx, r1); vec3 g = sign(d) * (dFdx(hh) * r1 + dFdy(hh) * r2); return normalize(abs(d) * N - k * g); }`)
      .replace('#include <map_fragment>', `vec3 an = abs(vLn), hd = vDim * .5; bool top = an.y > .5; vec2 fu = top ? vL.xz : an.x > .5 ? vL.zy : vL.xy; vec2 off = top ? hd.xz : an.x > .5 ? hd.zy : hd.xy; float od = top ? hd.y - vL.y : an.x > .5 ? hd.x - abs(vL.x) : hd.z - abs(vL.z);
        bool outer = od < .06; float lay = outer ? (top ? 4. : vSty.x) : 5.; fu = (fu + off) / 12.; if (vSty.x > 2.5 && vSty.x < 3.5) fu *= 1.; vec2 fq = vec2(fu.x, -fu.y); vec4 fc = texture(uFa, vec3(fq, lay)); fH = texture(uFh, vec3(fq, lay));
        vec3 tint = vSty.y > 9.5 ? (vSty.y < 10.5 ? vec3(.62,.16,.09) : vSty.y < 11.5 ? vec3(.09,.22,.42) : vSty.y < 12.5 ? vec3(.12,.32,.2) : vSty.y < 13.5 ? vec3(.75,.48,.1) : vec3(.62)) * 1.6 : mix(vec3(1.12,1.05,.94), vec3(.86,.93,1.0), vSty.y); vec3 alb = fc.rgb * (outer && !top || vSty.y > 9.5 ? tint : vec3(1.));
        float gy = (vL.y + hd.y) ; alb *= mix(.55, 1., smoothstep(0., 7., gy)); alb = mix(alb, vec3(.012), vSty.z * (.65 + .35 * fc.r)); diffuseColor.rgb = alb;
        vec2 wid = floor(fu * 4.); float rnd = fract(sin(dot(wid + vDim.xz * 3.1 + an.xz * 17., vec2(12.98, 78.23))) * 43758.5); fWin = (outer && !top && vSty.x < 1.5) ? fH.g * step(1. - vSty.w, rnd) * (1. - vSty.z) : 0.;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = max(.05, fH.r) + vSty.z * .5;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = fH.g * (lay < .5 || lay == 1. || lay == 3. ? .55 : .5) * (1. - vSty.z);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = fN(normal, -vViewPosition, fH.b, .045);').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.,.66,.32) * fWin * (.7 + fract(rnd * 37.)) * 1.6;');
  }, 'facade');
  return mat;
}
