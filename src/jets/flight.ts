import * as THREE from 'three';
import { JetModel, type JetType } from './model';
import type { Target } from '../world/site';
import type { Trail, Trails } from '../fx/particles';
import { U } from '../world/atmosphere';
import { V, clamp, damp, smooth } from '../util';

const E = new THREE.Euler(0, 0, 0, 'YXZ'), Q = new THREE.Quaternion();
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Dynamique de vol : énergie (poussée/traînée/gravité), facteur de charge, inertie de la trajectoire */
export class Jet implements Target {
  pos = V(); vel = V(); q = new THREE.Quaternion(); yaw = 0; pitch = 0; bank = 0; speed = 250; thr = 0.75; ab = 0; g = 1; kind = 'air' as const; name: string; alive = true; objective = false; hp = 100; maxHp = 100; radius = 9;
  model: JetModel; expert = false; turn = 0.4; power = 1; dying = 0; fwd = V(0, 0, -1); up = V(0, 1, 0); private pr = 0; private br = 0; private tips: (Trail | null)[] = [];
  constructor(type: JetType, name: string, shadows = false) { this.model = new JetModel(type, U.uTime, shadows); this.name = name; }
  place(p: THREE.Vector3, yaw: number, speed: number) { this.pos.copy(p); this.yaw = yaw; this.pitch = this.bank = this.pr = this.br = 0; this.speed = speed; this.orient(); this.vel.copy(this.fwd).multiplyScalar(speed); this.sync(); }
  setType(t: JetType) { if (t === this.model.type) return; const o = this.model.root, p = o.parent; this.model = new JetModel(t, U.uTime, true); o.removeFromParent(); p?.add(this.model.root); this.sync(); }
  orient() { this.q.setFromEuler(E.set(this.pitch, this.yaw, -this.bank)); this.axes(); }
  private axes() { this.fwd.set(0, 0, -1).applyQuaternion(this.q); this.up.set(0, 1, 0).applyQuaternion(this.q); }
  sync() { this.model.root.position.copy(this.pos); this.model.root.quaternion.copy(this.q); }

  /** ix : +droite ; iy : +cabrer ; thr : 0..1, au-delà de 0.92 = postcombustion */
  step(dt: number, ix: number, iy: number, thr: number) {
    this.thr = damp(this.thr, thr, 2.2, dt); this.ab = damp(this.ab, thr > 0.92 ? 1 : 0, 3.5, dt);
    const auth = smooth(70, 170, this.speed) * (1 - 0.3 * smooth(330, 520, this.speed)), rate = this.turn * auth; let w: number;
    if (this.expert) {
      this.br = damp(this.br, ix * 3.1 * auth, 7, dt); this.pr = damp(this.pr, iy * rate * (iy > 0 ? 1.35 : 0.7), 5, dt);
      this.q.multiply(Q.setFromEuler(E.set(this.pr * dt, 0, -this.br * dt))).normalize(); this.axes(); E.setFromQuaternion(this.q); this.pitch = E.x; this.yaw = E.y; this.bank = -E.z; w = this.pr;
    } else {
      this.br = damp(this.br, clamp((ix * 1.32 - this.bank) * 3.4, -3.3, 3.3), 9, dt); this.bank += this.br * dt;
      let pt = iy * rate; if (Math.abs(iy) < 0.06 && Math.abs(this.pitch) < 0.2) pt = -this.pitch * 0.5; this.pr = damp(this.pr, pt, 5, dt); this.pitch = clamp(this.pitch + this.pr * dt, -1.3, 1.3);
      const yr = -Math.sin(this.bank) * rate; this.yaw = wrap(this.yaw + yr * dt); this.orient(); w = Math.hypot(this.pr, yr * Math.cos(this.pitch)) * (this.pr < -0.1 && Math.abs(yr) < 0.1 ? -1 : 1);
    }
    this.g = damp(this.g, clamp(1 + (this.speed * w) / 9.81 * 0.82, -3, 9.4), 6, dt);
    const acc = 2 + (9 * this.thr + 18 * this.ab) * this.power - 1.22e-4 * this.speed ** 2 * (1 - 0.25 * smooth(2000, 9000, this.pos.y)) - 9.81 * 0.75 * this.fwd.y - Math.max(0, Math.abs(this.g) - 1.5) * 0.85;
    this.speed = Math.max(80, this.speed + acc * dt); if (this.speed < 115 && !this.expert) this.pitch -= 0.25 * dt;
    const d = this.vel.clone().normalize().lerp(this.fwd, 1 - Math.exp(-4.2 * dt)).normalize(); this.vel.copy(d).multiplyScalar(this.speed); this.pos.addScaledVector(this.vel, dt);
    this.model.animate(clamp(iy * 0.8 + Math.abs(ix) * 0.35, -1, 1), clamp(this.br / 3), ix * 0.3, this.thr, this.ab, dt); this.sync();
  }
  tip(s: number) { const t = this.model.def.tip; return V(s * t[0], t[1], t[2]); }
  /** Tourbillons de bout d'aile sous fort facteur de charge */
  vortices(tr: Trails) { const a = clamp((Math.abs(this.g) - 4.2) / 3.5) * 0.55; for (let i = 0; i < 2; i++) { const p = this.tip(i ? 1 : -1).applyQuaternion(this.q).add(this.pos), t = this.tips[i]; if (!t || t.free < Infinity) { if (a > 0.02) this.tips[i] = tr.start(p, 0.1, 0.35, 1.7, 1, 9); } else tr.push(t, p, a); } }
  release(tr: Trails) { this.tips.forEach((t) => t && t.free === Infinity && tr.end(t)); this.tips = []; }
}
