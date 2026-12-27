import * as THREE from 'three';
import { Pipeline } from './render';
import { Atmosphere, U } from './world/atmosphere';
import { Terrain, makeWater, SITE_U } from './world/terrain';
import { Clouds } from './world/clouds';
import { Vegetation } from './world/vegetation';
import { SiteWorld, type Target } from './world/site';
import { FX } from './fx/particles';
import { Jet } from './jets/flight';
import { BULLET_V, Combat, Cruiser, type Missile } from './combat';
import { Hud, type HudState } from './hud';
import { Input } from './input';
import { Sound } from './audio';
import { CHAPTERS, MISSIONS, PLANES, save, type Mission, type Plane, type Wave } from './missions';
import { loadModels } from './models';
import { DEFS } from './jets/model';
import CREDITS from './credits.json';
import { V, clamp, damp, isTouch, rand, smooth } from './util';

const store = localStorage, $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!, ui = $('#ui'), qs = new URLSearchParams(location.search), mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
const HQ = (qs.get('q') ?? store.getItem('q') ?? (mem > 3 ? 'high' : 'low')) === 'high', LEVELS = [['Recrue', 0.6], ['Pilote', 1], ['As', 1.4]] as const;
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))), mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`, starRow = (n: number) => `<i class="st">${'★'.repeat(n)}<u>${'★'.repeat(3 - n)}</u></i>`;
type State = 'load' | 'menu' | 'brief' | 'play' | 'pause' | 'end';

class Game {
  P = new Pipeline($<HTMLCanvasElement>('#gl'), HQ); scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(55, 1, 2, 90000); atm = new Atmosphere(this.P.renderer, this.scene); ter = new Terrain(); clouds = new Clouds(this.P.renderer, HQ ? 256 : 192); fx = new FX(this.scene, HQ); snd = new Sound(); input = new Input(document.body); hud = new Hud($<HTMLCanvasElement>('#hud'));
  veg!: Vegetation; site!: SiteWorld; p!: Jet; cb!: Combat; state: State = 'load'; m: Mission = MISSIONS[0]; max = { gun: 900, aa: 6, ag: 8, fl: 10 }; ammo = { ...this.max }; plane: Plane = PLANES[0]; level = +(store.getItem('level') ?? 1); leaked = 0; failed = ''; cur: Target | null = null; lock = 0; cockpit = false; expert = store.getItem('expert') === '1'; private vegW = ''; score = 0; kills = 0; fired = 0; time = 0; dead = false;
  private camQ = new THREE.Quaternion(); private shake = 0; private wave = 0; private waveT = 0; private msg = ''; private msgA = 0; private endT = 0; private won = false; private gunT = 0; private mslT = 0; private oob = 0; private hitA = 0; private regen = { aa: 0, ag: 0, gun: 0 }; private stores: number[] = []; private last = 0; private acc = { t: 0, n: 0, good: 0, tries: 0 }; private menuA = 0; private sunT = 0; private sunV = 1; private pip: { cam: THREE.PerspectiveCamera; t: number; at: THREE.Vector3; tgt: THREE.Vector3 } | null = null; private nose = 0; private behind = 0;

  async boot() {
    this.screen('<div id="load"><h1>MISTRAL</h1><div class="sub">Chargement du théâtre d’opérations</div><div class="bar"><i></i></div></div>'); const bar = (v: number) => { const b = ui.querySelector<HTMLElement>('.bar i'); if (b) b.style.width = v + '%'; }; bar(8);
    const first = MISSIONS[this.next()], blank = new THREE.DataTexture(new Uint8Array(4), 1, 1); blank.needsUpdate = true; SITE_U.uSiteTex.value = SITE_U.uSiteDyn.value = blank; this.plane = PLANES.find((q) => q.id === store.getItem('plane') && save.owns(q)) ?? PLANES[0]; await Promise.all([this.ter.load(first.world, HQ), this.clouds.load(), loadModels([DEFS[this.plane.id].glb])]); bar(50); await frame();
    this.veg = new Vegetation(this.ter, HQ ? 6000 : 2600); this.site = new SiteWorld(this.scene, this.ter, this.fx, this.P.renderer); this.scene.add(this.ter.mesh, makeWater(this.ter), this.clouds.mesh, this.veg.group); bar(60); await frame();
    this.p = new Jet(this.plane.id, 'Mistral 1', true); this.scene.add(this.p.model.root); this.cb = new Combat(this.scene, this.ter, this.site, this.fx, this.snd, this.p); this.wire(); this.equip(this.plane); bar(75); await frame(); await this.world(first); bar(95); await frame();
    this.input.invert = store.getItem('invert') === '1'; this.resize(); addEventListener('resize', () => this.resize()); document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'play') this.pause(); }); this.menu(); this.advance(0.016); this.draw(0.016); this.last = performance.now(); requestAnimationFrame((t) => this.tick(t));
  }
  /** Première mission ouverte et pas encore réussie */
  private next() { const i = MISSIONS.findIndex((m, k) => save.open(k) && !save.stars(m.id)); return i < 0 ? 0 : i; }
  private equip(q: Plane) { this.plane = q; this.p.setType(q.id); this.p.turn = q.turn; this.p.power = q.power; this.max = { gun: q.gun, aa: q.aa, ag: q.ag, fl: 10 }; store.setItem('plane', q.id); }
  private resize() { if (isTouch && innerHeight > innerWidth && this.state === 'play') this.pause(); this.cam.aspect = innerWidth / innerHeight; this.cam.updateProjectionMatrix(); this.P.resize(); this.hud.resize(); }
  private async world(m: Mission) {
    await Promise.all([this.ter.load(m.world, HQ), loadModels([...new Set([...m.waves.flatMap((w) => [DEFS[w.type ?? 'su27'].glb, ...(w.ace ? ['su27'] : [])]), ...(m.models ?? [])])])]); if (this.vegW !== m.world) { this.vegW = m.world; this.veg.setWorld(); }
    this.m = m; this.atm.setPreset(m.sky); this.clouds.scatter(Math.round(m.sky.clouds * (HQ ? 1 : 0.7)), m.id.length * 7 + 3, (x, z) => this.ter.ground(x, z)); this.clouds.bake(); await frame(); this.ter.bakeLight(this.clouds.list); this.cb.reset(); this.fx.reset(); this.site.load(m); this.deploy(m); this.veg.extra = this.site.trees; this.veg.invalidate();
    const warm = [...new Set(m.waves.flatMap((w) => [w.type ?? 'su27', ...(w.ace ? ['as' as const] : [])]))].map((t) => new Jet(t, '')); for (const j of warm) { j.model.animate(0, 0, 0, 1, 1, 0.1); this.scene.add(j.model.root); } this.P.warm(this.scene, this.cam); for (const j of warm) j.model.root.removeFromParent();
  }
  /** Unités aériennes propres à la mission */
  private deploy(m: Mission) {
    const { x, z } = this.site.at, c = this.cb;
    if (m.kind === 'intercept') for (let i = 0; i < 4; i++) c.cruiser('tu95', [V(x + 1800 + (i - 1.5) * 460, 1750 + i * 110, z + 21500 + (i % 2) * 420), V(x + (i - 1.5) * 170, 1500, z + 150)]);
    if (m.kind === 'convoy' && this.site.lead) for (let i = 0; i < 2; i++) { const l = this.site.lead.pos; c.cruiser('mi24', [V(l.x + 260 - i * 700, l.y + 75, l.z + 200 - i * 380), V(l.x - 3000, l.y, l.z)]).escort = this.site.lead; }
    if (m.kind === 'escort') c.cruiser('transall', [[-14600, 11600], [-7000, 10600], [1500, 12200], [8500, 11200], [13500, 9000]].map(([a, b]) => V(a, 1050, b)), true);
    if (m.kind === 'canyon') c.ceiling = 200;
  }

  private wire() {
    this.fx.onBoom = (p, s) => { const d = p.distanceTo(this.cam.position); this.snd.boom(d, s); this.shake = Math.max(this.shake, clamp(1 - d / (s * 55)) * 1.4); };
    this.site.onDestroyed = (t, sc) => { if (this.state !== 'play') return; this.score += sc; if (t.objective) { const n = this.objectives().length; this.radio(n ? `${t.name} : cible détruite. Restent ${n}.` : 'Tous les objectifs au sol sont détruits.'); this.snd.ping(1500, 0.08); } if (t === this.cur) this.nextTarget(); };
    this.cb.onKill = (b) => { this.kills++; this.score += b.ace ? 2500 : 1000; const n = this.cb.bandits.filter((q) => q.alive).length; this.radio(b.ace ? 'L’as est tombé ! Superbe tir.' : `${b instanceof Cruiser ? b.name : 'Bandit'} abattu.${n ? ` ${n} en vol.` : ''}`); if (b === this.cur) this.nextTarget(); };
    this.cb.onFriend = () => this.fail('Le Transall a été abattu.');
    this.cb.onArrive = (c) => { if (this.state !== 'play') return; if (c === this.cb.friend) { this.win('Transall en lieu sûr. Merci, Mistral 1.'); return; }
      const { x, y, z } = this.site.at, d = c.fwd.clone().setY(0).normalize(); this.leaked++; this.cb.remove(c); for (let i = 0; i < 12; i++) setTimeout(() => { if (this.state !== 'play' && this.state !== 'end') return; const q = V(x, y + 2, z).addScaledVector(d, i * 48 - 260).add(V(rand(-60, 60), 0, rand(-60, 60))); this.fx.explosion(q, 19, true); this.site.explode(q, 18, 120); }, 1500 + i * 130);
      if (this.leaked > 1) this.fail('La base aérienne est détruite.'); else this.radio('Un bombardier est passé, la base est touchée ! Plus un seul !'); };
    this.cb.onHit = () => (this.hitA = 1); this.cb.onHurt = (d) => this.hurt(d);
    this.cb.onImpact = (m) => { if (m.mine && m.kind === 'ag' && this.pip) { this.pip.t = 4.5; } };
  }
  private win(s: string) { if (this.won || this.dead || this.failed) return; this.won = true; this.endT = 5; this.radio(s); }
  private fail(s: string) { if (this.won || this.dead || this.failed) return; this.failed = s; this.endT = 4; this.radio(s); }
  private objectives = () => this.site.targets.filter((t) => t.objective && t.alive); private radio(s: string) { this.msg = s; this.msgA = 5; this.snd.radio(); }
  private hurt(d: number) { if (this.dead || this.state !== 'play' || this.won || this.failed) return; this.p.hp -= d * LEVELS[this.level][1]; this.shake = Math.max(this.shake, d > 10 ? 2 : 0.6); this.P.fx.hurt = Math.max(this.P.fx.hurt, d > 10 ? 0.9 : 0.45); this.snd.hit(); if (d > 10) this.radio('Impact ! Vérifiez votre cellule.'); if (this.p.hp <= 0) this.die(); }
  private die() { if (this.dead) return; this.dead = true; this.p.hp = 0; this.p.alive = false; this.p.model.root.visible = false; this.fx.explosion(this.p.pos, 18, this.p.pos.y < this.ter.ground(this.p.pos.x, this.p.pos.z) + 25); const g = this.ter.ground(this.p.pos.x, this.p.pos.z); if (g > 1 && this.p.pos.y < g + 40) this.fx.burn(this.p.pos.x, g + 1, this.p.pos.z, 5, 60); this.endT = 3.6; }

  // ---------- écrans ----------
  private screen(html: string) { ui.innerHTML = html.replace(/ ([:!?;»])/g, '\u00a0$1').replace(/« /g, '«\u00a0'); } private on(sel: string, f: () => void) { ui.querySelectorAll<HTMLElement>(sel).forEach((e) => e.addEventListener('click', () => { this.snd.start(); f(); })); }
  menu() {
    this.state = 'menu'; $('#controls').hidden = true; this.hud.clear(); this.snd.setMuted(true); this.dead = false; this.cb.reset(); this.p.alive = true; this.p.hp = 100; this.p.model.root.visible = true; this.p.expert = false; this.p.model.stores.forEach((s) => (s.visible = true)); this.p.place(V(-2500, 1500, 1500), 0.9, 230); this.pip = null; this.P.fx.hurt = this.P.fx.black = 0; this.menuA = (this.m.sky.azimuth * Math.PI) / 180 - 3.3; this.home();
  }
  private home() {
    const i = this.next(), m = MISSIONS[i], t = save.total(); this.screen(`<div class="screen"><h1>MISTRAL</h1><div class="sub">${save.rank()} · ${t} étoile${t > 1 ? 's' : ''} sur ${MISSIONS.length * 3}</div><div class="home"><button class="go" id="play">${t ? 'Continuer' : 'Première mission'}<small>${m.name}</small></button><button class="alt" id="camp">Missions</button><button class="alt" id="hang">Hangar</button><button class="alt" id="set">Réglages</button><button class="alt" id="cred">Crédits</button></div></div>`);
    this.on('#play', () => void this.brief(m)); this.on('#camp', () => this.campaign()); this.on('#hang', () => this.hangar()); this.on('#set', () => this.settings()); this.on('#cred', () => this.credits());
  }
  private campaign() {
    this.screen(`<div class="screen full"><div class="top"><h2>Missions</h2><button class="alt" id="back">Retour</button></div>${CHAPTERS.map((c, k) => `<h3>${c.sub} <b>${c.name}</b></h3><div class="list">${MISSIONS.map((m, i) => (m.ch !== k ? '' : save.open(i) ? `<button class="card" data-i="${i}"><b>${m.name}</b><span>${m.tag}</span><em>${starRow(save.stars(m.id))}${save.best(m.id) ? `${save.best(m.id)} pts` : ''}</em></button>` : `<div class="card off"><b>${m.name}</b><span>${m.tag}</span><em>${MISSIONS[i - 1].ch === k ? 'Réussissez la précédente' : 'Trois victoires sur l’île'}</em></div>`)).join('')}</div>`).join('')}</div>`);
    this.on('#back', () => this.home()); ui.querySelectorAll<HTMLElement>('.card[data-i]').forEach((c) => c.addEventListener('click', () => { this.snd.start(); void this.brief(MISSIONS[+c.dataset.i!]); }));
  }
  private hangar() {
    this.screen(`<div class="screen side"><div class="top"><h2>Hangar</h2><button class="alt" id="back">Retour</button></div><div class="planes">${PLANES.map((q, i) => `<button class="card${q === this.plane ? ' sel' : ''}${save.owns(q) ? '' : ' off'}" data-p="${i}"${save.owns(q) ? '' : ' disabled'}><b>${q.name}</b><span>${q.text}</span><em>${save.owns(q) ? `${q.aa} MICA · ${q.ag} AASM · ${q.gun} obus` : `À débloquer avec ${q.need} étoiles (${save.total()} pour l’instant)`}</em></button>`).join('')}</div></div>`);
    this.on('#back', () => this.home()); ui.querySelectorAll<HTMLElement>('[data-p]').forEach((c) => c.addEventListener('click', () => { const q = PLANES[+c.dataset.p!]; void loadModels([DEFS[q.id].glb]).then(() => { this.equip(q); if (ui.querySelector('.planes')) this.hangar(); }); }));
  }
  private settings() {
    const row = (id: string, t: string, v: string, d: string) => `<button class="opt" id="${id}"><b>${t}</b><span>${v}</span><em>${d}</em></button>`;
    this.screen(`<div class="screen full"><div class="top"><h2>Réglages</h2><button class="alt" id="back">Retour</button></div><div class="opts">${row('lvl', 'Difficulté', LEVELS[this.level][0], ['Dégâts reçus réduits de 40 %', 'Équilibrée', 'Dégâts reçus augmentés de 40 %'][this.level])}${row('mode', 'Pilotage', this.expert ? 'Expert' : 'Assisté', this.expert ? 'Tonneaux et loopings libres' : 'L’avion se redresse seul')}${row('inv', 'Manche', this.input.invert ? 'Inversé' : 'Normal', this.input.invert ? 'Pousser pour monter' : 'Tirer pour monter')}${row('gfx', 'Graphismes', HQ ? 'Élevés' : 'Allégés', 'Changer recharge la page')}</div></div>`);
    this.on('#back', () => this.home()); this.on('#lvl', () => { this.level = (this.level + 1) % 3; store.setItem('level', String(this.level)); this.settings(); }); this.on('#mode', () => { this.expert = !this.expert; store.setItem('expert', this.expert ? '1' : '0'); this.settings(); }); this.on('#inv', () => { this.input.invert = !this.input.invert; store.setItem('invert', this.input.invert ? '1' : '0'); this.settings(); }); this.on('#gfx', () => { store.setItem('q', HQ ? 'low' : 'high'); location.search = ''; });
  }
  private credits() {
    this.screen(`<div class="screen full"><div class="top"><h2>Crédits</h2><button class="alt" id="back">Retour</button></div><p class="brief">Modèles 3D partagés par leurs auteurs sous licence Creative Commons Attribution 4.0, allégés et adaptés pour le jeu.</p><ul class="cred">${CREDITS.map((c) => `<li><a href="${c.url}" target="_blank" rel="noopener">${c.title}</a> ${c.author}</li>`).join('')}</ul><p class="brief">Textures de sol : Poly Haven (domaine public, CC0). Relief, bâtiments, nuages, effets et sons générés par le jeu. Moteur : three.js (MIT). Lieux et forces en présence imaginaires.</p></div>`); this.on('#back', () => this.home());
  }
  async brief(m: Mission) {
    this.screen(`<div id="load"><h2>${m.name}</h2><div class="sub">Préparation de la mission</div></div>`); await frame();
    try { await this.world(m); } catch (e) { console.error(e); this.screen('<div class="screen"><h2>Chargement interrompu</h2><p class="brief">La connexion a coupé pendant le téléchargement de la mission. Vérifiez le réseau, puis réessayez.</p><div class="row"><button class="go" id="again">Réessayer</button><button class="alt" id="back">Retour</button></div></div>'); this.on('#again', () => void this.brief(m)); this.on('#back', () => this.home()); return; }
    this.state = 'brief'; this.hud.clear(); this.p.model.root.visible = false;
    this.screen(`<div class="screen"><h2>${m.name}</h2><div class="sub">${m.tag}, ${m.time} · ${this.plane.name}</div><p class="brief">${m.brief}</p><ul class="goals">${m.goals.map((g) => `<li>${g}</li>`).join('')}</ul><p class="bonus">${starRow(3)} ${this.bonus().map(([t]) => t).join(' · ')}</p><div class="row"><button class="go" id="go">Décoller</button><button class="alt" id="back">Retour</button></div><div class="keys">${isTouch ? '<b>Pouce gauche</b> : manche. <b>À droite</b> : canon, missile (attendez « TIR »), leurres contre les missiles, curseur des gaz (tout en haut : postcombustion).' : '<b>Flèches ou ZQSD</b> manche, <b>Maj / Ctrl</b> gaz, <b>Espace</b> canon, <b>E</b> missile (attendez « TIR »), <b>F</b> leurres, <b>R</b> cible suivante, <b>C</b> vue, <b>P</b> pause.'}${m.sam && m.kind !== 'canyon' ? ' Voler sous 130 m vous cache des batteries SAM.' : ''}</div></div>`);
    this.on('#go', () => this.start()); this.on('#back', () => this.menu());
  }
  /** Deux étoiles s'ajoutent à celle de la victoire */
  private bonus(): [string, boolean][] {
    const m = this.m, f = this.cb.friend; return [['Cellule à 60 % ou plus', this.p.hp >= 60], m.kind === 'escort' ? ['Transall à 50 % ou plus', !!f && f.hp >= f.maxHp / 2] : m.kind === 'intercept' ? ['Aucun bombardier ne passe', !this.leaked] : [`En moins de ${mmss(m.par)}`, this.time <= m.par]];
  }
  start() {
    const m = this.m, s = this.site.at, a = m.start, C = this.ter.data.paths.canyon, at = (x: number, z: number) => { const c = Math.cos(s.rot), n = Math.sin(s.rot); return [s.x + x * c - z * n, s.z + x * n + z * c]; };
    const [x, z] = m.kind === 'canyon' ? C[4] : at(a.x, a.z), [tx, tz] = m.kind === 'canyon' ? C[5] : a.to ? at(...a.to) : [s.x, s.z]; this.p.place(V(x, m.kind === 'canyon' ? a.alt : Math.max(a.alt, this.ter.ground(x, z) + 280), z), Math.atan2(x - tx, z - tz), 260); this.p.hp = 100; this.p.alive = true; this.p.expert = this.expert; this.p.thr = 0.75; this.p.model.root.visible = !this.cockpit; this.p.model.stores.forEach((q) => (q.visible = true)); this.camQ.copy(this.p.q);
    Object.assign(this, { dead: false, won: false, failed: '', leaked: 0, score: 0, kills: 0, fired: 0, time: 0, wave: 0, waveT: 2, endT: 0, oob: 0, lock: 0, shake: 0, msgA: 0, pip: null }); this.ammo = { ...this.max }; this.stores = []; this.input.throttle = 0.75; this.input.clear(); this.input.release(); this.cur = null; this.nextTarget(); ui.innerHTML = ''; $('#controls').hidden = false; this.state = 'play'; this.snd.setMuted(false);
    if (isTouch && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape')).catch(() => {});
    this.radio(m.radio ?? (m.objectives ? 'Mistral 1, autorisé à engager. Bonne chasse.' : m.kind === 'escort' ? 'Ici le Transall. Content de vous voir, Mistral 1.' : 'Mistral 1, contacts radar droit devant.'));
  }
  pause() { this.state = 'pause'; this.snd.setMuted(true); $('#controls').hidden = true; this.screen('<div class="screen"><h2>Pause</h2><div class="row"><button class="go" id="res">Reprendre</button><button class="alt" id="re">Recommencer</button><button class="alt" id="quit">Quitter la mission</button></div></div>'); this.on('#res', () => { ui.innerHTML = ''; $('#controls').hidden = false; this.input.clear(); this.state = 'play'; this.snd.setMuted(false); }); this.on('#re', () => void this.brief(this.m)); this.on('#quit', () => this.menu()); }
  private end() {
    this.state = 'end'; this.snd.setMuted(true); $('#controls').hidden = true; this.hud.clear(); const m = this.m, B = this.bonus(), tot = this.score + (this.won ? Math.max(0, Math.round((m.par - this.time) * 12)) + Math.round(this.p.hp * 15) : 0), n = this.won ? 1 + B.filter(([, ok]) => ok).length : 0, rank = save.rank(), had = PLANES.filter(save.owns).length; if (this.won) save.win(m.id, tot, n);
    const news = [save.rank() !== rank ? `Vous êtes promu au grade de ${save.rank().toLowerCase()}.` : '', ...PLANES.slice(had).filter(save.owns).map((q) => `Le ${q.name} vous attend au hangar.`)].filter(Boolean).join(' '), i = MISSIONS.indexOf(m) + 1, nx = this.won && i < MISSIONS.length && save.open(i) ? MISSIONS[i] : null;
    this.screen(`<div class="screen"><h2>${this.won ? 'Mission accomplie' : 'Mission échouée'}</h2>${this.won ? `<div class="stars">${starRow(n)}</div><ul class="goals">${B.map(([t, ok]) => `<li class="${ok ? '' : 'no'}">${t}</li>`).join('')}</ul>` : `<div class="sub">${this.failed || (this.oob >= 15 ? 'Vous avez quitté la zone de combat.' : 'Votre appareil a été perdu.')}</div>`}<dl class="stats"><dt>Score</dt><dd>${tot}</dd><dt>Avions abattus</dt><dd>${this.kills}</dd><dt>Temps</dt><dd>${mmss(this.time)}</dd><dt>Cellule</dt><dd>${Math.max(0, Math.ceil(this.p.hp))} %</dd></dl>${news ? `<p class="news">${news}</p>` : ''}<div class="row">${nx ? `<button class="go" id="nx">Suivante : ${nx.name}</button>` : ''}<button class="${nx ? 'alt' : 'go'}" id="again">${this.won ? 'Rejouer' : 'Réessayer'}</button><button class="alt" id="menu">Menu</button></div></div>`); this.on('#again', () => void this.brief(m)); this.on('#menu', () => this.menu()); this.on('#nx', () => void this.brief(nx!));
  }

  // ---------- combat du joueur ----------
  private candidates() { return [...this.cb.bandits.filter((b) => b.alive), ...this.site.targets.filter((t) => t.alive)].map((t) => { const d = t.pos.clone().sub(this.p.pos), l = d.length(), a = this.p.fwd.angleTo(d); return { t, l, s: a * 1.1 + l / 7000 - (t.objective ? 0.8 : 0) - (t.kind === 'air' ? 1 : t.kind === 'sam' ? 0.35 : 0), ok: l < 15000 && (t.objective || t.kind !== 'ground' || (a < 0.4 && l < 5000)) }; }).filter((q) => q.ok).sort((a, b) => a.s - b.s); }
  /** best : meilleure cible ; sinon passe à la suivante */
  private nextTarget(best = true) { const c = this.candidates(); this.lock = 0; if (!c.length) { this.cur = null; return; } const i = best ? -1 : c.findIndex((q) => q.t === this.cur); this.cur = c[(i + 1) % Math.min(c.length, 8)].t; this.snd.ping(1700, 0.035); }
  private weapon = () => (this.cur?.kind === 'air' ? 'aa' : 'ag') as 'aa' | 'ag';
  private fire(dt: number) {
    const p = this.p, t = this.cur, w = this.weapon(); this.mslT -= dt; this.gunT -= dt;
    if (t && !t.alive) this.nextTarget(); else if (t && t.kind !== 'air' && p.fwd.dot(t.pos.clone().sub(p.pos)) < -2200) { if ((this.behind += dt) > 3) this.nextTarget(); } else this.behind = 0; if (!this.cur && Math.random() < dt * 2) this.nextTarget();
    if (t?.alive) { const d = t.pos.clone().sub(p.pos), l = d.length(), a = p.fwd.angleTo(d), ok = a < (w === 'aa' ? 0.44 : 0.56) && l < (w === 'aa' ? 7500 : 9000) && l > 300; this.lock = clamp(this.lock + (ok ? dt / (w === 'aa' ? 1.1 : 0.6) : -dt * 1.6)); } else this.lock = 0;
    if (this.input.take('missile') && this.mslT <= 0) { if (this.ammo[w] <= 0) { this.radio(w === 'aa' ? 'Plus de MICA, rechargement en cours.' : 'Plus d’AASM, rechargement en cours.'); } else if (this.lock < 1) { this.snd.ping(420, 0.07); } else { const i = this.fired++ % p.model.stores.length, st = p.model.stores[i]; st.visible = false; this.stores[i] = 2.2; this.ammo[w]--; this.mslT = 0.32; this.cb.launch(st.position.clone().applyQuaternion(p.q).add(p.pos).addScaledVector(p.up, -1), p.fwd, p.speed + 40, t, w, true); this.radio(w === 'aa' ? 'Fox deux !' : 'AASM largué !'); } }
    this.stores.forEach((v, i) => { if (v > 0 && (this.stores[i] -= dt) <= 0) p.model.stores[i].visible = true; });
    if (this.input.firing && this.ammo.gun > 0) while (this.gunT <= 0) { this.gunT += 1 / 28; this.ammo.gun--; const from = p.pos.clone().add(V(0.7, -0.1, -5).applyQuaternion(p.q)); let dir = p.fwd.clone(); if (t?.alive) { const L = this.leadPoint(t), q = L.sub(from).normalize(), a = q.angleTo(dir); if (a < (t.kind === 'air' ? 0.06 : 0.03)) dir.lerp(q, 0.8).normalize(); } this.cb.shoot(from, dir, p.vel, true, 9, 0.0028); if (this.ammo.gun % 2 === 0) this.fx.glow(from.addScaledVector(p.fwd, 2), 2.6, 0.035, 9, [1, 0.8, 0.5]); this.shake = Math.max(this.shake, 0.16); } this.gunT = Math.max(this.gunT, -0.05);
    if (this.input.take('flare') && this.ammo.fl > 0) { this.ammo.fl--; this.cb.dropFlares(p); } if (this.input.take('target')) this.nextTarget(false);
    const R = this.regen; R.aa += dt / 13; R.ag += dt / 10; R.gun += dt * 7; if (R.aa > 1) { R.aa = 0; this.ammo.aa = Math.min(this.max.aa, this.ammo.aa + 1); } if (R.ag > 1) { R.ag = 0; this.ammo.ag = Math.min(this.max.ag, this.ammo.ag + 1); } if (R.gun > 1) { R.gun = 0; if (!this.input.firing) this.ammo.gun = Math.min(this.max.gun, this.ammo.gun + 1); }
  }
  private leadPoint(t: Target) { const d = t.pos.distanceTo(this.p.pos); return t.pos.clone().addScaledVector(t.vel.clone().sub(this.p.vel), d / BULLET_V).add(V(0, (2 * d * d) / BULLET_V ** 2, 0)); }

  private play(dt: number) {
    const p = this.p; this.time += dt; this.input.update(dt); if (this.input.take('pause')) { this.pause(); return; } if (this.input.take('cam')) { this.cockpit = !this.cockpit; p.model.root.visible = !this.cockpit && !this.dead; }
    if (!this.dead) {
      p.step(dt, this.input.x, this.input.y, this.input.throttle); this.fire(dt); p.vortices(this.fx.t);
      if (p.g > 6 && !this.cockpit) for (let i = 0; i < 2; i++) { const s = i ? 1 : -1, q = V(s * rand(1.4, 3.6), 0.35, rand(0.5, 2.6)).applyQuaternion(p.q).add(p.pos); this.fx.p.add({ x: q.x, y: q.y, z: q.z, vx: p.vel.x * 0.96, vy: p.vel.y * 0.96, vz: p.vel.z * 0.96, life: 0.16, s0: 1.4, s1: 3.2, a: clamp((p.g - 6) / 5) * 0.55, col: [0.95, 0.95, 0.95], drag: 0 }); }
      if (p.hp < 45 && Math.random() < dt * 24) this.fx.p.add({ x: p.pos.x, y: p.pos.y, z: p.pos.z, vx: p.vel.x * 0.4, vy: p.vel.y * 0.4, vz: p.vel.z * 0.4, life: 2.4, s0: 1.6, s1: 9, a: 0.5, col: [0.1, 0.1, 0.1] });
      const g = this.ter.ground(p.pos.x, p.pos.z), nose = p.pos.clone().addScaledVector(p.fwd, 7); if (nose.y < g + 1.5 || p.pos.y < g + 2.5 || this.site.hitTest(p.pos, nose)) { p.pos.y = Math.max(p.pos.y, g + 3); if (g < 0.5) this.fx.splash(V(p.pos.x, 0, p.pos.z), 24); this.die(); }
      const s = this.site.at; if (!this.won && !this.failed && Math.hypot(p.pos.x - s.x, p.pos.z - s.z) > 16500) { this.oob += dt; if (this.oob > 15) { this.dead = true; this.endT = 0.1; } } else this.oob = 0;
    }
    // vagues ennemies et conditions de victoire
    const m = this.m, alive = this.cb.bandits.some((b) => b.alive), obj = this.objectives().length; if (!this.won && !this.dead && !this.failed) {
      const w = m.waves[this.wave]; if (w) { if (typeof w.at === 'number' ? this.time > w.at : (w.at === 'start' || (!alive && (w.at === 'cleared' || !obj))) && (this.waveT -= dt) <= 0) this.spawnWave(w); } else if (!alive && !obj && m.kind !== 'escort') this.win('Mission accomplie. Retour à la base, Mistral 1.');
      if (m.kind === 'canyon' && !obj) this.cb.blind = true; if (m.kind === 'convoy' && this.site.arrived) this.fail('Le convoi a atteint la base.');
    }
    if (this.endT > 0 && (this.endT -= dt) <= 0) this.end();
  }
  private spawnWave(w: Wave) {
    this.wave++; this.waveT = 4; const s = this.site.at, p = this.p.pos, lead = this.cb.bandits.find((b) => b instanceof Cruiser && b.role === 'tu95'), o = w.from ? (this.cb.friend?.pos ?? p) : p, a = w.from ? Math.atan2(...w.from) : Math.atan2(s.x - p.x, s.z - p.z) + rand(-0.3, 0.3), D = w.from ? 6800 : Math.max(6500, Math.hypot(s.x - p.x, s.z - p.z) + (w.at === 'start' ? -1500 : 4500));
    for (let i = 0; i < w.n; i++) { const x = (lead ? lead.pos.x : o.x + Math.sin(a) * D) + (i - 1) * 420, z = (lead ? lead.pos.z - 1600 : o.z + Math.cos(a) * D) + (i - 1) * 260, b = this.cb.spawn(V(x, Math.max(this.ter.ground(x, z) + 700, o.y + rand(-300, 700)), z), Math.atan2(x - o.x, z - o.z), w.ace && i === 0 ? 'as' : (w.type ?? 'su27')); if (w.prey && i % 2) b.prey = this.cb.friend; } this.radio(w.msg); this.nextTarget();
  }

  // ---------- caméra ----------
  private camera(dt: number) {
    const p = this.p, c = this.cam, E = new THREE.Euler(0, 0, 0, 'YXZ'); let fov = 56;
    if (this.state === 'menu') { this.menuA += dt * 0.11; const a = this.menuA + 2.5, g = this.ter.ground(p.pos.x, p.pos.z), ah = this.ter.ground(p.pos.x + p.vel.x * 6, p.pos.z + p.vel.z * 6); p.step(dt, 0.2 + 0.22 * Math.sin(this.menuA * 1.7), clamp((Math.max(g, ah) + 650 - p.pos.y) / 420, -0.35, 0.5), 0.8); p.vortices(this.fx.t); c.position.copy(p.pos).add(V(Math.cos(a) * 17, 3.4 + Math.sin(a * 1.3) * 2.6, Math.sin(a) * 17)); c.lookAt(p.pos.clone().add(V(0, 0.6, 0))); const sh = 5.2 * clamp(c.aspect / 2); c.translateX(-sh); fov = 48; }
    else if (this.state === 'brief') { this.menuA += dt * 0.07; const f = this.cb.friend ?? this.cb.bandits.find((b) => b instanceof Cruiser && b.role === 'tu95'), s = f?.pos ?? this.site.lead?.pos ?? this.site.at, r = f ? 62 : this.site.lead ? 330 : this.site.half * 1.05, h = f ? 12 : this.site.lead ? 90 : 330, a = this.menuA + 0.6; c.position.set(s.x + Math.cos(a) * r, s.y + h, s.z + Math.sin(a) * r); c.position.y = Math.max(c.position.y, this.ter.ground(c.position.x, c.position.z) + 20); c.lookAt(s.x, s.y + (f ? 0 : 30), s.z); c.rotateY(0.16); fov = 50; }
    else if (this.dead) { this.menuA += dt * 0.2; const d = V(Math.cos(this.menuA) * 85, 38, Math.sin(this.menuA) * 85).add(p.pos); d.y = Math.max(d.y, this.ter.ground(d.x, d.z) + 8); c.position.lerp(d, 1 - Math.exp(-1.6 * dt)); c.lookAt(p.pos); }
    else {
      if (p.expert) this.camQ.slerp(p.q, 1 - Math.exp(-6 * dt)); else this.camQ.slerp(new THREE.Quaternion().setFromEuler(E.set(p.pitch * 0.94, p.yaw, -p.bank * 0.52)), 1 - Math.exp(-5.5 * dt));
      if (this.cockpit) { c.position.copy(p.pos).addScaledVector(p.up, 1).addScaledVector(p.fwd, 4); c.quaternion.copy(p.q); fov = 64; } else { const D = 17.5 + p.ab * 2.5 + smooth(200, 480, p.speed) * 3; c.position.copy(p.pos).add(V(0, 5, D).applyQuaternion(this.camQ)); c.quaternion.copy(this.camQ).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.085, 0, 0))); const g = this.ter.ground(c.position.x, c.position.z) + 2.5; if (c.position.y < g) c.position.y = g; }
      fov += smooth(220, 520, p.speed) * 13;
      const s = (this.shake + p.ab * 0.1 + clamp((Math.abs(p.g) - 6) / 4) * 0.22) * 0.011, t = this.time * 41; c.rotateX((Math.sin(t) + Math.sin(t * 1.73)) * s); c.rotateY((Math.sin(t * 1.21 + 2) + Math.sin(t * 2.1)) * s * 0.7); if (!this.cockpit) c.translateX(Math.sin(t * 0.9) * s * 9);
    }
    this.shake *= Math.exp(-3.2 * dt); c.fov = damp(c.fov, fov, 3, dt); c.updateProjectionMatrix(); c.updateMatrixWorld();
  }
  /** Caméra infrarouge de désignation quand une AASM arrive sur cible */
  private pipCam(dt: number) {
    const m = this.cb.missiles.filter((q) => q.mine && q.kind === 'ag' && q.tgt).sort((a, b) => a.pos.distanceTo(a.tgt!.pos) - b.pos.distanceTo(b.tgt!.pos))[0] as Missile | undefined;
    if (m && m.pos.distanceTo(m.tgt!.pos) < 1900 && (!this.pip || this.pip.t < 3)) { const t = m.tgt!.pos, d = m.vel.clone().setY(0).normalize(), sz = clamp(m.tgt!.radius * 9, 190, 330); if (!this.pip) { const cam = new THREE.PerspectiveCamera(30, 16 / 9, 4, 40000); this.pip = { cam, t: 6, at: V(), tgt: V() }; } if (this.pip.tgt.distanceTo(t) > 1) { this.pip.tgt.copy(t); this.pip.at.copy(t).addScaledVector(V(-d.z, 0, d.x), sz * 0.8).addScaledVector(d, -sz * 0.7).add(V(0, sz * 0.55, 0)); } this.pip.t = 6; }
    if (!this.pip) return null; if ((this.pip.t -= dt) <= 0 || this.dead) { this.pip = null; return null; } const q = this.pip.cam; q.position.copy(this.pip.at); q.lookAt(this.pip.tgt); q.updateMatrixWorld(); const sm = innerHeight < 500; return sm ? { x: 16, y: 108, w: 146, h: 82 } : { x: innerWidth - 320 - (isTouch ? 84 : 24), y: isTouch ? 74 : 24, w: 320, h: 180 };
  }

  tick(now: number) {
    requestAnimationFrame((t) => this.tick(t)); const raw = (now - this.last) / 1000; this.last = now; if (this.state === 'load' || document.hidden) return; const dt = clamp(raw, 0.001, 0.05); if (raw < 0.2) this.quality(raw); this.advance(dt); this.draw(dt);
  }
  advance(dt: number) {
    if (this.state === 'pause') return; U.uTime.value += dt; if (this.state === 'play') this.play(dt); else if (this.state === 'end' && !this.dead) this.p.step(dt, 0, this.p.pos.y < this.ter.ground(this.p.pos.x, this.p.pos.z) + 500 ? 0.4 : 0, 0.7); if ((this.state as State) !== 'pause') { const run = this.state === 'play' || this.state === 'end'; this.cb.run = this.site.run = run; this.cb.update(dt, this.state === 'play' && !this.dead); this.site.update(dt); } this.camera(dt); this.fx.update(dt, this.cam);
    const p = this.p, inC = this.clouds.update(this.cam.position, dt), F = this.P.fx; F.white = damp(F.white, inC * 0.93, 5, dt); F.hurt *= Math.exp(-2.2 * dt); F.black = damp(F.black, this.state === 'play' ? clamp((p.g - 8.2) / 3) : 0, 0.8, dt); F.speed = this.state === 'play' && !this.dead ? smooth(330, 560, p.speed) : 0;
    if ((this.sunT -= dt) <= 0) { this.sunT = 0.15; const s = U.uSunDir.value, c = this.cam.position; this.sunV = 1; for (let d = 150; d < 16000; d *= 1.35) if (c.y + s.y * d < this.ter.ground(c.x + s.x * d, c.z + s.z * d)) { this.sunV = 0; break; } } F.sunVis = damp(F.sunVis, this.sunV, 7, dt);
    this.msgA -= dt; this.hitA = Math.max(0, this.hitA - dt * 5); this.nose = p.pos.y - this.ter.ground(p.pos.x, p.pos.z); SITE_U.uJet.value.set(p.pos.x - (U.uSunDir.value.x / Math.max(U.uSunDir.value.y, 0.1)) * this.nose, p.pos.z - (U.uSunDir.value.z / Math.max(U.uSunDir.value.y, 0.1)) * this.nose, p.model.root.visible && this.nose < 700 ? this.nose : 9000, p.yaw);
  }
  draw(dt: number) {
    const p = this.p, pip = this.state === 'play' ? this.pipCam(dt) : null; this.atm.follow(p.pos); this.veg.update(this.cam.position); this.ter.update(this.cam); this.P.render(this.scene, this.cam, this.m.sky.exposure); if (pip && this.pip) { this.ter.update(this.pip.cam); this.P.renderPip(this.scene, this.pip.cam, pip, this.m.sky.exposure); }
    if (this.state !== 'play') return; const inc = this.cb.incoming(), w = this.weapon(), t = this.cur; this.snd.engine(p.thr, p.ab, p.speed, this.input.firing && this.ammo.gun > 0 && !this.dead, this.dead ? 0 : this.lock >= 1 ? 2 : this.lock > 0 ? 1 : 0, inc.length ? clamp(1 - Math.min(...inc.map((i) => i.d)) / 5000, 0.1, 1) : 0, this.cockpit, dt);
    if (isTouch) { const f = $('#fill'), g = $('#grip'), v = this.input.throttle; f.style.height = `calc(${v * 100}% - 8px)`; g.style.bottom = `calc(${v} * (100% - 16px) + 8px)`; } if (this.dead) { this.hud.clear(); return; }
    const m = this.m, obj = this.objectives().length, tot = this.site.targets.filter((q) => q.objective).length, up = this.cb.bandits.filter((b) => b.alive), big = up.filter((b) => b instanceof Cruiser), al = up.length - big.length, f = this.cb.friend, ch = al ? `${al} chasseur${al > 1 ? 's' : ''}` : '', bg = big.length ? `${big.length} ${big[0].name}` : '', lead = t?.alive && t.kind === 'air' && t.pos.distanceTo(p.pos) < 1900 ? this.leadPoint(t) : null, km = (d: number) => (d / 1000).toFixed(1).replace('.', ',') + ' km';
    let goal = obj ? 'Détruire les cibles' : al ? 'Abattre les chasseurs' : big.length ? 'Abattre les hélicoptères' : 'Surveiller le ciel', goalN = [obj ? `${tot - obj} / ${tot}` : '', bg, ch].filter(Boolean).join(' · ');
    if (m.kind === 'intercept' && big.length) { goal = 'Arrêter les bombardiers'; goalN = `${bg} à ${km(Math.min(...big.map((b) => b.pos.distanceTo(V(this.site.at.x, b.pos.y, this.site.at.z)))))}${ch ? ' · ' + ch : ''}`; } if (f?.alive) { goal = 'Protéger le Transall'; let L = 0; f.way.slice(f.k).reduce((a, b) => { L += Math.hypot(a.x - b.x, a.z - b.z); return b; }, f.pos); goalN = `Arrivée dans ${mmss(L / f.v)}${ch ? ' · ' + ch : ''}`; } if (m.kind === 'canyon' && obj) goal = 'Rester sous 200 m, détruire le pont'; if (this.won) { goal = 'Mission accomplie'; goalN = ''; }
    const s: HudState = { p, targets: [...this.site.targets, ...this.cb.bandits], cur: t?.alive ? t : null, lock: this.lock, locked: this.lock >= 1, range: 0, weapon: w, ammo: this.ammo, warn: inc, msg: this.msg, msgA: this.msgA, goal, goalN, friend: f?.alive ? f : null, high: !!this.cb.ceiling && !this.cb.blind && p.pos.y > this.cb.ceiling, hitA: this.hitA, lead, oob: this.oob ? 15 - this.oob : 0, inside: this.cockpit, time: this.time, pip, pull: this.nose < 40 + Math.max(0, -p.vel.y) * 3.2 && p.vel.y < -6, gun: !!lead && p.fwd.angleTo(lead.clone().sub(p.pos)) < 0.05 }; this.hud.draw(s, this.cam);
  }
  /** Résolution adaptative pour tenir la fluidité */
  private quality(raw: number) { const a = this.acc; a.t += raw; a.n++; if (a.t < 1.5) return; const ms = (a.t / a.n) * 1000; a.t = a.n = 0; if (ms > 23 && this.P.scale > 0.5) { this.P.scale = Math.max(0.5, this.P.scale * 0.85); a.good = 0; a.tries++; this.P.resize(); } else if (ms < 17.6 && this.P.scale < 1 && a.tries < 5 && ++a.good > 6) { a.good = 0; this.P.scale = Math.min(1, this.P.scale / 0.85); this.P.resize(); } }
}
const game = new Game(); if (import.meta.env.DEV) (window as unknown as { __g: Game }).__g = game;
game.boot().catch((e) => { console.error(e); ui.innerHTML = `<div class="screen"><h2>Le jeu n’a pas pu démarrer</h2><p class="brief">Votre navigateur doit prendre en charge WebGL 2. Détail : ${String(e?.message ?? e)}</p></div>`; });
