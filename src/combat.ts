import * as THREE from 'three';
import { Jet, wrap } from './jets/flight';
import { missileGeo, type JetType } from './jets/model';
import { applyAerial } from './world/atmosphere';
import type { GroundThreat, SiteWorld, Target } from './world/site';
import type { Terrain } from './world/terrain';
import type { FX, Trail } from './fx/particles';
import type { Sound } from './audio';
import { V, clamp, damp, rand } from './util';

export interface Missile { pos: THREE.Vector3; vel: THREE.Vector3; speed: number; vmax: number; turn: number; life: number; age: number; tgt: Target | null; kind: 'aa' | 'ag' | 'sam'; mine: boolean; mesh: THREE.Mesh; trail: Trail | null; decoy: THREE.Vector3 | null; /** délai avant interception par un canon de bord */ ciws?: number }
interface Bullet { s: { p: THREE.Vector3; v: THREE.Vector3; t: number }; prev: THREE.Vector3; mine: boolean; dmg: number }
export const BULLET_V = 1050;

export class Bandit extends Jet {
  cool = rand(4, 9); evade = 0; jink = V(); ace: boolean; burst = 0; flares: number; smoke = 0; cx = 0; cy = 0;
  /** cible désignée (avion escorté) ; le joueur par défaut */ prey: Jet | null = null;
  constructor(type: JetType, name = type === 'as' ? 'As ennemi' : type === 'su27' ? 'Su-27' : 'Mirage 5') { super(type, name); const ace = (this.ace = type === 'as'), m5 = type === 'mirage5'; this.turn = ace ? 0.36 : m5 ? 0.32 : 0.29; this.maxHp = this.hp = ace ? 160 : m5 ? 80 : 100; this.flares = ace ? 4 : m5 ? 1 : 2; this.objective = true; }
}
const HEAVY = { tu95: { name: 'Tu-95', v: 165, hp: 190, r: 21, turn: 0.06, lean: 5 }, transall: { name: 'Transall', v: 130, hp: 160, r: 17, turn: 0.08, lean: 4 }, mi24: { name: 'Mi-24', v: 72, hp: 60, r: 10, turn: 0.5, lean: 0.9 } };
/** Gros porteur ou hélicoptère : suit un itinéraire, tourelle éventuelle */
export class Cruiser extends Bandit {
  k = 0; v: number; lean: number; vy = 0; /** point mobile à accompagner */ escort: Target | null = null; private a = rand(6);
  constructor(public role: keyof typeof HEAVY, public way: THREE.Vector3[]) { const h = HEAVY[role]; super(role, h.name); this.v = h.v; this.turn = h.turn; this.lean = h.lean; this.hp = this.maxHp = h.hp; this.radius = h.r; this.flares = role === 'transall' ? 9 : 1; }
  goal(dt: number) { if (this.escort) { this.a += dt * 0.12; return this.escort.pos.clone().add(V(Math.cos(this.a) * 460, 75, Math.sin(this.a) * 460)); } return this.way[Math.min(this.k, this.way.length - 1)]; }
}

export class Combat {
  missiles: Missile[] = []; bullets: Bullet[] = []; bandits: Bandit[] = []; flares: { p: THREE.Vector3; v: THREE.Vector3; t: number }[] = [];
  onKill?: (b: Bandit) => void; onHurt?: (d: number) => void; onImpact?: (m: Missile) => void; onHit?: () => void; /** gros porteur arrivé au bout de son itinéraire */ onArrive?: (c: Cruiser) => void; onFriend?: () => void;
  friend: Cruiser | null = null; /** altitude de détection des SAM (0 : 130 m au-dessus du sol) */ ceiling = 0; blind = false; run = false;
  private geo = missileGeo(3.1, 0.09); private geoBig = missileGeo(5.2, 0.17); private mat = applyAerial(new THREE.MeshStandardMaterial({ color: 0xb8bcbd, roughness: 0.4, metalness: 0.2 }));
  constructor(private scene: THREE.Scene, private ter: Terrain, private site: SiteWorld, private fx: FX, private snd: Sound, private pl: Jet) {}
  reset() { for (const m of this.missiles) m.mesh.removeFromParent(); for (const b of this.bandits) b.model.root.removeFromParent(); this.friend?.model.root.removeFromParent(); this.friend = null; this.ceiling = 0; this.blind = false; this.missiles = []; this.bullets = []; this.bandits = []; this.flares = []; }
  spawn(p: THREE.Vector3, yaw: number, type: JetType) { const b = new Bandit(type); b.place(p, yaw, 270); this.scene.add(b.model.root); this.bandits.push(b); return b; }
  cruiser(role: Cruiser['role'], way: THREE.Vector3[], friend = false) { const b = new Cruiser(role, way.slice(1)), a = way[0], n = way[1] ?? a; b.place(a, Math.atan2(a.x - n.x, a.z - n.z), b.v); this.scene.add(b.model.root); if (friend) { this.friend = b; b.objective = false; } else this.bandits.push(b); return b; }
  remove(b: Bandit) { b.alive = false; b.model.root.removeFromParent(); }

  launch(from: THREE.Vector3, dir: THREE.Vector3, speed: number, tgt: Target | null, kind: Missile['kind'], mine: boolean) {
    const mesh = new THREE.Mesh(kind === 'aa' ? this.geo : this.geoBig, this.mat); mesh.position.copy(from); this.scene.add(mesh);
    this.missiles.push({ pos: from.clone(), vel: dir.clone().multiplyScalar(speed), speed, vmax: kind === 'aa' ? 880 : kind === 'ag' ? 620 : 760, turn: mine ? (kind === 'aa' ? 1.5 : 1.1) : kind === 'aa' ? 0.55 : 0.4, life: kind === 'ag' ? 24 : 11, age: 0, tgt, kind, mine, mesh, trail: this.fx.t.start(from, kind === 'aa' ? 0.5 : 0.8, 1.5, 5, 0.85, 42), decoy: null });
    if (mine || from.distanceTo(this.pl.pos) < 2500) this.snd.missile();
  }
  shoot(from: THREE.Vector3, dir: THREE.Vector3, inherit: THREE.Vector3, mine: boolean, dmg: number, spread: number) { const v = dir.clone().add(V(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(spread)).normalize().multiplyScalar(BULLET_V).add(inherit); this.bullets.push({ s: this.fx.s.add(from, v, 2, 17, 0.09, mine ? [26, 15, 5] : [8, 26, 8], 4), prev: from.clone(), mine, dmg }); }
  dropFlares(j: Jet) { for (let i = 0; i < 6; i++) { const s = i % 2 ? 1 : -1, v = j.vel.clone().multiplyScalar(0.8).add(V(s * rand(14, 34), rand(-26, -4), 0).applyQuaternion(j.q)); this.flares.push({ p: j.pos.clone().addScaledVector(j.fwd, -8 - i * 2), v, t: rand(3, 4) }); } for (const m of this.missiles) if (m.tgt === j && !m.decoy && m.pos.distanceTo(j.pos) < 2800 && Math.random() < (j === this.pl ? 0.82 : j instanceof Cruiser ? 0.35 : 0.5)) m.decoy = this.flares[this.flares.length - 1].p; if (j === this.pl) this.snd.flare(); }

  private hurtAir(b: Bandit, d: number) { if (b.dying) return; b.hp -= d; if (b.hp > 0) return; b.alive = false; b.dying = 0.001; this.fx.explosion(b.pos, b instanceof Cruiser ? 20 : 11, false); if (b === this.friend) this.onFriend?.(); else this.onKill?.(b); }
  private detonate(m: Missile, dirHit: Target | null) {
    const g = this.ter.ground(m.pos.x, m.pos.z), sea = g <= 0.1 && m.pos.y < 6; if (sea) { this.fx.splash(V(m.pos.x, 0, m.pos.z), 14); }
    if (m.kind === 'ag') { this.fx.explosion(m.pos, 17, true); this.site.explode(m.pos, 17, 120); } else if (!sea || dirHit) this.fx.explosion(m.pos, m.kind === 'sam' ? 9 : 7, m.pos.y < g + 12);
    if (dirHit === this.pl) this.onHurt?.(m.kind === 'sam' ? 24 : 22); else if (dirHit && dirHit === this.friend) this.hurtAir(this.friend, 12); else if (dirHit instanceof Bandit) { this.hurtAir(dirHit, dirHit.ace ? 85 : 120); this.onHit?.(); } m.life = -1; this.onImpact?.(m);
  }
  incoming() { return this.missiles.filter((m) => !m.mine && m.tgt === this.pl && !m.decoy).map((m) => ({ dir: m.pos.clone().sub(this.pl.pos).normalize(), d: m.pos.distanceTo(this.pl.pos) })); }

  update(dt: number, active: boolean) {
    // --- missiles
    for (const m of this.missiles) {
      m.age += dt; m.life -= dt; if (m.ciws !== undefined && (m.ciws -= dt) <= 0) m.life = 0; const prev = m.pos.clone(); m.speed = Math.min(m.vmax, m.speed + 420 * dt); const dir = m.vel.clone().normalize();
      if (m.tgt && m.age > 0.22) { const tp = m.decoy ?? m.tgt.pos, d = tp.distanceTo(m.pos), aim = tp.clone(); if (!m.decoy) aim.addScaledVector(m.tgt.vel, Math.min(3.5, d / m.speed)); if (m.kind === 'ag') { const hd = Math.hypot(aim.x - m.pos.x, aim.z - m.pos.z); aim.y += Math.max(0, Math.min(700, (hd - 700) * 0.16)); }
        const want = aim.sub(m.pos).normalize(), a = dir.angleTo(want), mx = m.turn * dt * Math.min(1, m.age * 1.4) * (m.kind === 'ag' ? 1 : 1); if (a > 1e-4) dir.lerp(want, Math.min(1, mx / a)).normalize(); if (!m.mine && a > 1.25 && m.age > 1.5) m.tgt = null; }
      m.vel.copy(dir).multiplyScalar(m.speed); m.pos.addScaledVector(m.vel, dt); m.mesh.position.copy(m.pos); m.mesh.lookAt(m.pos.clone().sub(dir)); if (m.trail) this.fx.t.push(m.trail, m.pos.clone().addScaledVector(dir, -2.5)); this.fx.glow(m.pos.clone().addScaledVector(dir, -3), 5, 0.05, 9, [1, 0.7, 0.4]);
      // fusée de proximité
      const seg = m.pos.clone().sub(prev), t = m.tgt; let done = false;
      if (t && t.alive && !m.decoy && t.kind === 'air') { const q = clamp(t.pos.clone().sub(prev).dot(seg) / (seg.lengthSq() + 1e-6)), c = prev.clone().addScaledVector(seg, q).distanceTo(t.pos); if (c < Math.max(11, t.radius * 0.8)) { m.pos.copy(prev).addScaledVector(seg, q); this.detonate(m, t); done = true; } }
      if (!done && m.age > 0.3) { const h = m.kind === 'ag' ? this.site.hitTest(prev, m.pos) : null; if (h) { m.pos.copy(h); this.detonate(m, null); } else if (m.pos.y < this.ter.ground(m.pos.x, m.pos.z) + 1) { m.pos.y = this.ter.ground(m.pos.x, m.pos.z) + 1.5; this.detonate(m, null); } else if (m.life <= 0) { this.fx.explosion(m.pos, 4, false); m.life = -1; } }
      if (m.life < 0) { m.mesh.removeFromParent(); if (m.trail) this.fx.t.end(m.trail); }
    }
    this.missiles = this.missiles.filter((m) => m.life >= 0);
    // --- obus
    for (const b of this.bullets) {
      const a = b.prev, p = b.s.p, seg = p.clone().sub(a), near = (t: THREE.Vector3) => a.clone().addScaledVector(seg, clamp(t.clone().sub(a).dot(seg) / (seg.lengthSq() + 1e-6))).distanceTo(t);
      if (b.s.t > 0) { if (b.mine) { for (const e of this.bandits) if (e.alive && near(e.pos) < Math.max(10, e.radius * 0.7)) { this.hurtAir(e, b.dmg); this.fx.hit(e.pos.clone().add(V(rand(-3, 3), rand(-1, 1), rand(-3, 3))), 1.4); this.onHit?.(); b.s.t = 0; break; } if (b.s.t > 0) { const h = this.site.hitTest(a, p); if (h) { this.fx.hit(h, 2); this.site.explode(h, 3.6, 7); this.onHit?.(); b.s.t = 0; } } } else if (active && near(this.pl.pos) < 7) { this.onHurt?.(b.dmg); b.s.t = 0; } else if (this.friend?.alive && near(this.friend.pos) < 12) { this.hurtAir(this.friend, b.dmg * 0.45); b.s.t = 0; }
        if (b.s.t > 0) { const g = this.ter.height(p.x, p.z); if (p.y < Math.max(0, g)) { if (g > 0) this.fx.hit(V(p.x, g + 0.5, p.z), 2.4); else this.fx.splash(V(p.x, 0, p.z), 2.2); b.s.t = 0; } } }
      b.prev.copy(p);
    }
    this.bullets = this.bullets.filter((b) => b.s.t > 0.02);
    // --- leurres
    for (const f of this.flares) { f.t -= dt; f.v.multiplyScalar(Math.exp(-0.9 * dt)); f.v.y -= 9 * dt; f.p.addScaledVector(f.v, dt); this.fx.glow(f.p, 9, 0.06, 16, [1, 0.8, 0.55]); if (Math.random() < dt * 26) this.fx.p.add({ x: f.p.x, y: f.p.y, z: f.p.z, life: 2.6, s0: 1, s1: 7, a: 0.5, col: [0.75, 0.75, 0.75] }); } this.flares = this.flares.filter((f) => f.t > 0);
    for (const b of this.bandits) this.think(b, dt, active); if (this.friend) this.think(this.friend, dt, active); this.bandits = this.bandits.filter((b) => { if (b.dying >= 0 && b.model.root.parent) return true; b.release(this.fx.t); return false; });
    if (active) for (const t of this.site.threats) this.ground(t, dt);
  }

  private think(b: Bandit, dt: number, active: boolean) {
    if (b.dying) { // chute en flammes
      b.dying += dt; b.vel.y -= 14 * dt; b.vel.multiplyScalar(1 - 0.1 * dt); b.pos.addScaledVector(b.vel, dt); b.q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4 * dt, 0.2 * dt, 3.4 * dt).set(...(b instanceof Cruiser ? [-0.16 * dt, 0.05 * dt, 0.5 * dt] as const : [0.4 * dt, 0.2 * dt, 3.4 * dt] as const)))); b.model.animate(0, 0, 0, 0, 0, dt); b.sync(); b.smoke += dt * 32;
      while (b.smoke > 1) { b.smoke--; const k = rand(0.03, 0.08); this.fx.p.add({ x: b.pos.x + rand(-1, 1), y: b.pos.y + rand(-1, 1), z: b.pos.z + rand(-1, 1), vx: b.vel.x * 0.2, vy: b.vel.y * 0.2, vz: b.vel.z * 0.2, life: rand(3, 5), s0: 3.4, s1: 14, a: 0.85, heat: 1.3, cool: 2.6, col: [k, k, k] }); }
      const g = this.ter.ground(b.pos.x, b.pos.z); if (b.pos.y < g + 2 || b.dying > 14) { if (g > 0.5) { this.fx.explosion(V(b.pos.x, g + 2, b.pos.z), 16, true); this.fx.burn(b.pos.x, g + 1, b.pos.z, 4, 60); } else this.fx.splash(b.pos, 26); b.model.root.removeFromParent(); b.dying = -1; } return;
    }
    if (b instanceof Cruiser) { this.cruise(b, dt, active); return; }
    const p = b.prey?.alive ? b.prey : this.pl, to = p.pos.clone().sub(b.pos), d = to.length(), dir = to.clone().divideScalar(d); b.cool -= dt; b.evade -= dt; let want: THREE.Vector3, thr = 0.8;
    const threat = this.missiles.find((m) => m.mine && m.tgt === b && !m.decoy && m.pos.distanceTo(b.pos) < 2600), me = this.pl.pos.clone().sub(b.pos), md = me.length(), six = md < 1300 && this.pl.fwd.dot(me) < -0.93 * md && b.fwd.dot(me) < 0.2 * md;
    if ((threat || six) && b.evade <= 0) { b.evade = rand(1.4, 2.8); const side = V(-b.fwd.z, 0, b.fwd.x).multiplyScalar(Math.random() < 0.5 ? 1 : -1); b.jink.copy(side).add(V(0, rand(-0.45, 0.6), 0)).normalize(); if (threat && b.flares > 0 && Math.random() < 0.6) { b.flares--; this.dropFlares(b); } }
    if (b.evade > 0) { want = b.jink; thr = 1; } else if (!active || d > 15000) { const s = this.site.targets[0]?.pos ?? p.pos, r = b.pos.clone().sub(s); want = V(-r.z, 0, r.x).normalize().addScaledVector(r.normalize(), -0.25).setY(clamp((1500 - b.pos.y) / 1500, -0.3, 0.3)); }
    else { const t = d / (d < 1400 ? BULLET_V : 700), lead = p.pos.clone().addScaledVector(p.vel, Math.min(t, 4)).sub(b.pos).normalize(); want = lead; const ang = b.fwd.angleTo(lead); thr = d > 2500 ? 1 : clamp(0.55 + (d - 500) / 2500 + (p.speed - b.speed) / 250, 0.25, 1); if (d < 420 && b.fwd.dot(dir) > 0.5) { b.evade = 1.6; b.jink.copy(V(-dir.z, 0.35, dir.x)).normalize(); }
      if (d < 1100 && ang < 0.07) b.burst = 0.35; if ((b.burst -= dt) > 0 && Math.random() < dt * 22) this.shoot(b.pos.clone().addScaledVector(b.fwd, 12), b.fwd.clone().lerp(lead, 0.5), b.vel, false, 2.2, b.ace ? 0.007 : 0.013);
      if (d > 1300 && d < 6500 && ang < 0.35 && b.cool <= 0 && this.missiles.filter((m) => !m.mine).length < 2) { b.cool = b.ace ? rand(8, 13) : rand(12, 20); this.launch(b.pos.clone().addScaledVector(b.up, -2), b.fwd, b.speed, p, 'aa', false); } }
    const ah = b.pos.clone().addScaledVector(b.vel, 3.2), g = this.ter.ground(ah.x, ah.z); want = want.clone(); if (ah.y < g + 280) want.setY(Math.max(want.y, 0.65)).normalize(); if (b.pos.y > 6500) want.y = Math.min(want.y, -0.1);
    for (const o of this.bandits) if (o !== b && o.alive && o.pos.distanceTo(b.pos) < 160) want.addScaledVector(b.pos.clone().sub(o.pos).normalize(), 0.5);
    const e = wrap(Math.atan2(-want.x, -want.z) - b.yaw); b.step(dt, clamp(-e * 2.3, -1, 1), clamp((Math.asin(clamp(want.y / want.length(), -1, 1)) - b.pitch) * 3, -1, 1), thr); if (d < 3500) b.vortices(this.fx.t);
    if (b.hp < b.maxHp * 0.55 && (b.smoke += dt * 18) > 1) { b.smoke = 0; this.fx.p.add({ x: b.pos.x, y: b.pos.y, z: b.pos.z, vx: b.vel.x * 0.3, vy: b.vel.y * 0.3, vz: b.vel.z * 0.3, life: 3, s0: 2, s1: 10, a: 0.6, col: [0.12, 0.12, 0.12] }); }
    if (b.pos.y < this.ter.ground(b.pos.x, b.pos.z) + 4) this.hurtAir(b, 999);
  }
  private cruise(b: Cruiser, dt: number, active: boolean) {
    if (!this.run) { b.model.animate(0, 0, 0, 0.5, 0, dt); return; } const w = b.goal(dt), dx = w.x - b.pos.x, dz = w.z - b.pos.z; if (!b.escort && b.k < b.way.length && Math.hypot(dx, dz) < 500) { b.k++; if (b.k === b.way.length) this.onArrive?.(b); }
    const e = b.k < b.way.length || b.escort ? wrap(Math.atan2(-dx, -dz) - b.yaw) : 0, tr = clamp(e * 0.7, -b.turn, b.turn), clear = b.role === 'mi24' ? 45 : 330; b.yaw = wrap(b.yaw + tr * dt); b.bank = damp(b.bank, clamp(-tr * b.lean, -0.5, 0.5), 1.3, dt);
    const y = Math.max(w.y, this.ter.ground(b.pos.x, b.pos.z) + clear, this.ter.ground(b.pos.x + b.vel.x * 6, b.pos.z + b.vel.z * 6) + clear); b.vy = damp(b.vy, clamp((y - b.pos.y) * 0.3, -11, 16), 0.9, dt); b.pitch = Math.atan2(b.vy, b.v) - (b.role === 'mi24' ? 0.09 : 0); b.speed = b.v; b.orient();
    b.vel.set(-Math.sin(b.yaw) * b.v, b.vy, -Math.cos(b.yaw) * b.v); b.pos.addScaledVector(b.vel, dt); b.model.animate(0, 0, 0, 0.5, 0, dt); b.sync();
    if (b.flares > 0 && (b.evade -= dt) < 0) for (const m of this.missiles) if (m.tgt === b && !m.decoy && m.pos.distanceTo(b.pos) < 1500) { b.flares--; b.evade = 2.5; this.dropFlares(b); break; }
    if (b.hp < b.maxHp * 0.6 && (b.smoke += dt * 16) > 1) { b.smoke = 0; const q = V(b.role === 'mi24' ? 0 : 5, 0, 0).applyQuaternion(b.q).add(b.pos); this.fx.p.add({ x: q.x, y: q.y, z: q.z, vx: b.vel.x * 0.4, vy: 0, vz: b.vel.z * 0.4, life: 4, s0: 2.4, s1: 13, a: 0.65, heat: 0.8, cool: 3, col: [0.09, 0.09, 0.09] }); }
    if (!active || b === this.friend) return; const p = this.pl, to = p.pos.clone().sub(b.pos), d = to.length(), f = b.fwd.dot(to) / d; if (d > 1500 || (b.role === 'tu95' ? f > -0.3 : f < 0.2)) return; if ((b.cool -= dt) < -1.1) b.cool = rand(0.9, 2.4);
    if (b.cool < 0 && Math.random() < dt * 14) { const from = V(0, b.role === 'tu95' ? 0.5 : -1.2, b.role === 'tu95' ? 23 : -7).applyQuaternion(b.q).add(b.pos), lead = p.pos.clone().addScaledVector(p.vel, d / BULLET_V).sub(from).normalize(); this.shoot(from, lead, b.vel, false, 1.8, 0.02); }
  }
  private ground(t: GroundThreat, dt: number) {
    if (!t.alive) return; const p = this.pl, to = p.pos.clone().sub(t.pos), d = to.length(), agl = p.pos.y - this.ter.ground(p.pos.x, p.pos.z); const base = t.mesh.rotation.y; t.aim.rotation.y = wrap(Math.atan2(-to.x, -to.z) - base); t.cool -= dt; const noRadar = this.site.targets.some((q) => q.name === 'Station radar' && !q.alive);
    if (t.type === 'ddg') for (const m of this.missiles) if (m.mine && m.kind === 'ag' && m.pos.distanceTo(t.pos) < 1500) { m.ciws ??= Math.random() < 0.33 ? rand(0.4, 1.3) : 99; if (m.ciws < 99 || Math.random() < 0.3) { const from = t.pos.clone().add(V(0, 8, 0)), v = m.pos.clone().sub(from).normalize().add(V(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(0.02)).multiplyScalar(BULLET_V); this.fx.s.add(from, v, 1.1, 17, 0.09, [26, 12, 4], 4); } }
    const seen = !this.blind && (this.ceiling ? p.pos.y > this.ceiling : agl > 130);
    if (t.type !== 'aaa' && d > (t.type === 'ddg' ? 2300 : 0)) { if (t.cool <= 0 && d < 8500 && d > 900 && seen && !this.missiles.some((m) => !m.mine)) { t.cool = (this.ceiling ? rand(7, 11) : rand(20, 30)) * (noRadar ? 1.9 : 1); const dir = to.normalize().add(V(0, 0.55, 0)).normalize(); this.launch(t.pos.clone().add(V(0, 4, 0)), dir, 120, p, 'sam', false); this.fx.dust(t.pos.clone(), 7, 10); } }
    else if (d < 3000) { if (t.cool <= -2.2) t.cool = rand(0.8, 2); if (t.cool < 0 && Math.random() < dt * 13) { const lead = p.pos.clone().addScaledVector(p.vel, d / BULLET_V).sub(t.pos).normalize(); this.shoot(t.pos.clone().add(V(0, 4, 0)).addScaledVector(lead, 5), lead, V(), false, 1.4, 0.022); } }
  }
}
