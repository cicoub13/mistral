import { clamp, isTouch } from './util';
type Btn = 'gun' | 'missile' | 'flare' | 'target' | 'cam' | 'pause';
/** Clavier + tactile multi-points. Joystick flottant à gauche, boutons et manette des gaz à droite. */
export class Input {
  x = 0; y = 0; throttle = 0.75; gun = false; invert = false; stick = { on: false, ox: 0, oy: 0, x: 0, y: 0 }; private keys = new Set<string>(); private hits: Btn[] = []; private sid = -1; private tid = -1;
  constructor(root: HTMLElement) {
    const map: Record<string, Btn> = { KeyE: 'missile', Enter: 'missile', KeyF: 'flare', KeyR: 'target', Tab: 'target', KeyC: 'cam', Escape: 'pause', KeyP: 'pause' };
    addEventListener('keydown', (e) => { if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault(); if (!e.repeat && map[e.code]) this.hits.push(map[e.code]); this.keys.add(e.code); }); addEventListener('keyup', (e) => this.keys.delete(e.code)); addEventListener('blur', () => this.release());
    const zone = root.querySelector<HTMLElement>('#stick')!, knob = root.querySelector<HTMLElement>('#knob')!, base = root.querySelector<HTMLElement>('#base')!, R = 58;
    const mv = (e: PointerEvent) => { let dx = e.clientX - this.stick.ox, dy = e.clientY - this.stick.oy; const l = Math.hypot(dx, dy); if (l > R) { dx *= R / l; dy *= R / l; } knob.style.transform = `translate(${dx}px,${dy}px)`; const c = (v: number) => { const a = Math.abs(v) / R; return a < 0.07 ? 0 : Math.sign(v) * ((a - 0.07) / 0.93) ** 1.35; }; this.stick.x = c(dx); this.stick.y = c(dy); };
    zone.addEventListener('pointerdown', (e) => { if (this.sid >= 0) return; this.sid = e.pointerId; zone.setPointerCapture(e.pointerId); this.stick.on = true; this.stick.ox = e.clientX; this.stick.oy = e.clientY; base.style.left = e.clientX + 'px'; base.style.top = e.clientY + 'px'; base.classList.add('on'); mv(e); }); zone.addEventListener('pointermove', (e) => { if (e.pointerId === this.sid) mv(e); });
    const up = (e: PointerEvent) => { if (e.pointerId !== this.sid) return; this.sid = -1; this.stick.on = false; this.stick.x = this.stick.y = 0; knob.style.transform = ''; base.classList.remove('on'); base.style.left = base.style.top = ''; }; zone.addEventListener('pointerup', up); zone.addEventListener('pointercancel', up);
    root.querySelectorAll<HTMLElement>('[data-btn]').forEach((b) => { const n = b.dataset.btn as Btn, off = () => { b.classList.remove('on'); if (n === 'gun') this.gun = false; }; b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); b.classList.add('on'); if (n === 'gun') this.gun = true; else this.hits.push(n); navigator.vibrate?.(8); }); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); });
    const th = root.querySelector<HTMLElement>('#throttle')!, set = (e: PointerEvent) => { const r = th.getBoundingClientRect(); this.throttle = clamp(1 - (e.clientY - r.top - 8) / (r.height - 16)); }; th.addEventListener('pointerdown', (e) => { this.tid = e.pointerId; th.setPointerCapture(e.pointerId); set(e); }); th.addEventListener('pointermove', (e) => { if (e.pointerId === this.tid) set(e); }); const tu = () => (this.tid = -1); th.addEventListener('pointerup', tu); th.addEventListener('pointercancel', tu);
    for (const ev of ['contextmenu', 'gesturestart', 'dblclick']) document.addEventListener(ev, (e) => e.preventDefault()); root.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    document.body.classList.toggle('touch', isTouch);
  }
  release() { this.keys.clear(); this.gun = false; }
  take(b: Btn) { const i = this.hits.indexOf(b); if (i < 0) return false; this.hits.splice(i, 1); return true; }
  clear() { this.hits.length = 0; }
  update(dt: number) {
    const k = (...c: string[]) => (c.some((q) => this.keys.has(q)) ? 1 : 0), kx = k('ArrowRight', 'KeyD') - k('ArrowLeft', 'KeyA'), ky = k('ArrowDown', 'KeyS') - k('ArrowUp', 'KeyW'), sy = this.invert ? -1 : 1, s = 1 - Math.exp(-7 * dt);
    this.x += (clamp(kx + this.stick.x, -1, 1) - this.x) * s; this.y += (clamp(ky + this.stick.y, -1, 1) * sy - this.y) * s; this.throttle = clamp(this.throttle + (k('ShiftLeft', 'ShiftRight') - k('ControlLeft', 'KeyX')) * dt * 0.7);
  }
  get firing() { return this.gun || this.keys.has('Space'); }
}
