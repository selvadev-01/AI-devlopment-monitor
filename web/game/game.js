// Game mode for the galaxy: a Claude session played as a mission in chapters. Title cards mark the
// chapters (orders, recon, the forge, the fleet, the trial, the epilogue), a HUD keeps rank, XP and
// combo, achievements unlock with a toast, and the moments Claude needs you get their own scenes:
// a hologram transmission for a permission prompt, warp gates for a question (one per option; the
// one you pick lights up), a beacon pulse while Claude waits. With the decide hook installed
// (hooks/decide.js) those scenes take answers: the game pauses and deals choice cards (Allow / Deny,
// or one card per option), and next orders that Claude takes when it stops. Every beat gets feedback
// in proportion (feel.js). The career (XP, achievements) lives in localStorage, never from replays.
import * as THREE from 'three';
import { glowSprite, makeLabel } from '../fx.js';
import { PilotGame } from './pilot.js';
import { FEEL, TONES, tierFor, Throttle, Sfx } from './feel.js';
import { newMission, step, decide, ending } from './chapters.js';
import { newNemesis, nemesisStep, nemesisOf } from './nemesis.js';
import { Villain } from './villain.js';

const STORE = 'adm-game';
const C = (hex) => new THREE.Color(hex);
const RANKS = ['Cadet', 'Ensign', 'Lieutenant', 'Commander', 'Captain', 'Commodore', 'Admiral', 'Fleet Admiral'];
const COMBO_WINDOW = 10; // seconds between scoring beats that keep a combo alive
const ARM_MS = 350;      // a decision's cards ignore input this long (a key already going down must not answer Claude)
const SOUND = 'adm-game-sound';

export const ACHIEVEMENTS = [
  { id: 'first_blood', title: 'First Blood', text: 'Your first edit.' },
  { id: 'flawless', title: 'Flawless Victory', text: 'Tests passed on the first run of a mission.' },
  { id: 'comeback', title: 'The Comeback', text: 'Tests passed after failing in the same mission.' },
  { id: 'architect', title: 'Architect', text: 'Three new files in one mission.' },
  { id: 'cartographer', title: 'Cartographer', text: 'Twenty files read in one mission.' },
  { id: 'swarm', title: 'Swarm Master', text: 'Three subagents in flight at once.' },
  { id: 'combo5', title: 'Unstoppable', text: 'Reached a x5 combo.' },
  { id: 'veteran', title: 'Veteran', text: 'Ten missions flown.' },
  { id: 'exterminator', title: 'Exterminator', text: 'Turned failing tests green three times.' },
  { id: 'night_owl', title: 'Night Owl', text: 'Worked past midnight.' },
  { id: 'ace', title: 'Ace Pilot', text: 'Defended a world from the cockpit.' },
  { id: 'nemesis', title: 'Nemesis Slain', text: 'Destroyed the villain born from failing tests.' },
  { id: 'old_foe', title: 'Old Foe', text: 'Destroyed a nemesis that had escaped you before.' },
];

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const levelOf = (xp) => { let l = 1; while (xp >= 100 * l ** 1.5) { xp -= 100 * l ** 1.5; l++; } return { level: l, into: xp, need: 100 * l ** 1.5 }; };
const rankOf = (level) => RANKS[Math.min(RANKS.length - 1, Math.floor((level - 1) / 3))];

function loadCareer() {
  const base = { xp: 0, unlocked: {}, missions: 0, fixes: 0, pilotBest: 0, nemesis: newNemesis() };
  try {
    const c = { ...base, ...JSON.parse(localStorage.getItem(STORE) || '{}') };
    c.nemesis = { ...newNemesis(), ...c.nemesis };
    return c;
  } catch { return base; }
}

export class GameLayer {
  constructor(theme) {
    this.t = theme;
    this.engine = theme.engine;
    this.career = loadCareer();
    // the mission survives theme rebuilds (it lives on the engine)
    this.m = this.engine.gameMission ??= newMission(0);
    this.combo = 0;
    this.lastScore = -1e9;
    this.gates = null;
    this.holo = null;
    this.waiting = false;
    this.pulseT = 0;
    this.live = null; // the pending decision the game is answering (see game/decide.js)
    let sound = true;
    try { sound = localStorage.getItem(SOUND) !== 'off'; } catch { /* private mode: sound stays on */ }
    this.sfx = new Sfx(sound);
    this.beat = new Throttle();
    this.buildDom();
    this.pilot = new PilotGame(this);
    this.onKey = (e) => this.decisionKey(e);
    window.addEventListener('keydown', this.onKey, true);
    this.renderHud();
    this.syncDecisions();
    if (this.nemesis.active) this.villainFor().play({ kind: 'show', level: this.nemesis.level, hp: this.nemesis.hp }); // mid-fight after a reload
  }

  // ------------------------------------------------------------------ the nemesis (nemesis.js, villain.js)
  /** The persistent villain; a replay fights a throwaway copy so it never changes the real one. */
  get nemesis() { return this.engine.replaying ? (this.replayNemesis ??= newNemesis()) : this.career.nemesis; }

  /** The villain on screen, in the shape of the story being told. */
  villainFor() {
    const story = this.t.story?.constructor.id;
    if (this.villain && this.villain.spec !== nemesisOf(story)) { this.villain.dispose(); this.villain = null; }
    this.villain ??= new Villain(this.t, story);
    return this.villain;
  }

  /** A nemesis moment: the villain acts, the captain's log tells it, the mission remembers it. */
  onNemesis(mo) {
    this.villainFor().play(mo);
    const tone = { rise: 'fail', return: 'fail', grow: 'fail', wound: 'edit', fall: 'ok' }[mo.kind] || 'plain';
    this.t.log?.say(mo.line, tone);
    if (mo.kind === 'rise' || mo.kind === 'return') this.m.nemesisReturned = mo.kind === 'return';
    if (mo.kind === 'wound') this.award(12, 'wound', this.villain.pos);
    if (mo.kind === 'escape') this.m.flags.add('escaped');
    if (mo.kind === 'fall') {
      this.m.flags.add('slain');
      this.award(60 + mo.levelBefore * 20, 'nemesis', this.villain.pos);
      this.unlock('nemesis');
      if (this.m.nemesisReturned) this.unlock('old_foe');
    }
    if (!this.engine.replaying) this.save();
  }

  // ------------------------------------------------------------------ DOM
  buildDom() {
    const host = this.engine.container;
    const el = (cls) => { const d = document.createElement('div'); d.className = cls; host.appendChild(d); return d; };
    this.hud = el('game-hud');
    this.card = el('game-card');
    this.toast = el('game-toast');
    this.holoEl = el('game-holo');
    this.report = el('game-report');
    this.ordersEl = el('game-orders');
    this.pulseEl = el('game-pulse');
    this.decideEl = el('game-decide');
    this.report.addEventListener('click', () => this.report.classList.remove('on'));
    this.hud.addEventListener('click', (e) => {
      if (e.target.closest('[data-pilot]')) this.pilot.toggle();
      if (e.target.closest('[data-orders]')) { this.ordersEl.classList.toggle('on'); this.renderOrders(); }
      if (e.target.closest('[data-sound]')) this.setSound(!this.sfx.on);
    });
    this.decideEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b) this.answerLive(this.decideActs?.[Number(b.dataset.act)]?.answer);
    });
    this.ordersEl.addEventListener('click', (e) => this.ordersClick(e));
    this.ordersEl.addEventListener('submit', (e) => { e.preventDefault(); this.sendOrder(this.ordersEl.querySelector('textarea').value); });
  }

  renderHud() {
    const { level, into, need } = levelOf(this.career.xp);
    const pilot = this.pilot?.active;
    this.hud.innerHTML = `
      <div class="gh-rank"><b>${esc(rankOf(level))}</b><span>LV ${level}</span></div>
      <div class="gh-bar"><i style="width:${Math.round((into / need) * 100)}%"></i></div>
      <div class="gh-row"><span>Mission ${this.m.n || '—'}</span><span>+${Math.round(this.m.xp)} XP</span>${this.combo > 1 ? `<span class="gh-combo">x${this.combo}</span>` : ''}</div>
      <div class="gh-btns">
        <button type="button" class="gh-pilot${pilot ? ' on' : ''}" data-pilot>${pilot ? `${this.pilot.score} pts` : 'Pilot (P)'}</button>
        <button type="button" class="gh-pilot${this.engine.decide?.orders.length ? ' on' : ''}" data-orders title="Orders Claude takes the next time it stops (needs the decide hook)">Orders${this.engine.decide?.orders.length ? ` · ${this.engine.decide.orders.length}` : ''}</button>
        <button type="button" class="gh-pilot gh-sound${this.sfx.on ? ' on' : ''}" data-sound aria-pressed="${this.sfx.on}" title="Game sounds">${this.sfx.on ? 'Sound' : 'Muted'}</button>
      </div>`;
  }

  showCard(kicker, title, sub = '', tone = '') {
    this.card.dataset.tone = tone;
    this.card.innerHTML = `<small>${esc(kicker)}</small><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}`;
    this.card.classList.remove('on'); void this.card.offsetWidth; this.card.classList.add('on');
    clearTimeout(this.cardTimer);
    this.cardTimer = setTimeout(() => this.card.classList.remove('on'), 3200);
  }

  // ------------------------------------------------------------------ XP, combo, achievements
  award(points, label, at = this.t.ship.position) {
    const now = this.engine.now;
    this.combo = now - this.lastScore < COMBO_WINDOW ? Math.min(5, this.combo + 1) : 1;
    this.lastScore = now;
    this.m.comboMax = Math.max(this.m.comboMax, this.combo);
    const xp = Math.round(points * (1 + (this.combo - 1) * 0.25));
    this.m.xp += xp;
    if (!this.engine.replaying) this.career.xp += xp;
    this.popup(`+${xp} XP${label ? ` · ${label}` : ''}`, at);
    if (this.combo >= 5) this.unlock('combo5');
    this.save();
    this.renderHud();
  }

  breakCombo() { this.combo = 0; this.renderHud(); }

  popup(text, at) {
    const l = makeLabel(text, '#ffd27a', 'xp-pop');
    l.position.copy(at);
    this.t.root.add(l);
    const from = at.clone();
    this.t.anim.add(1.6, (k) => { l.position.copy(from).y += k * 6 * Math.max(1, this.t.shipScaleNow * 0.6); l.element.style.opacity = String(1 - k * k); }, () => { l.removeFromParent(); l.element.remove(); });
  }

  unlock(id) {
    if (this.career.unlocked[id] || this.m.unlockedNow.includes(id)) return;
    const a = ACHIEVEMENTS.find((x) => x.id === id);
    if (!a) return;
    this.m.unlockedNow.push(id);
    if (!this.engine.replaying) { this.career.unlocked[id] = new Date().toISOString(); this.save(); }
    this.toast.innerHTML = `<small>Achievement unlocked</small><b>${esc(a.title)}</b><span>${esc(a.text)}</span>`;
    this.toast.classList.remove('on'); void this.toast.offsetWidth; this.toast.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.classList.remove('on'), 4200);
    this.feedback('heavy', this.t.ship.position, 'gold');
  }

  setSound(on) {
    this.sfx.on = on;
    try { localStorage.setItem(SOUND, on ? 'on' : 'off'); } catch { /* private mode: not kept */ }
    this.renderHud();
    if (on) this.sfx.play('medium', 'gold');
  }

  /** One beat of game feel at a tier (see feel.js): shake, hit-stop, particles, ring, pulse, sound. */
  feedback(tier, at = this.t.ship.position, tone = 'gold', { burst = true } = {}) {
    const f = FEEL[tier]; const t = this.t;
    if (!f || !this.beat.pass(tier, this.engine.now)) return;
    const col = C(TONES[tone]?.color || '#ffd27a'); const sc = t.shipScaleNow; const p = at.clone();
    t.shake = Math.max(t.shake, f.shake);
    if (f.stop && !this.engine.reducedMotion) t.hitStop = Math.max(t.hitStop || 0, f.stop);
    if (burst) t.burst(() => p, col, { count: f.particles, reach: f.reach * sc, seconds: 0.4 + f.reach * 0.1 });
    if (f.ring) t.ring(() => p, col, 2, f.ring * sc, 0.9);
    if (f.pulse) {
      t.flash(col);
      this.pulseEl.style.setProperty('--c', '#' + col.getHexString());
      this.pulseEl.classList.remove('on'); void this.pulseEl.offsetWidth; this.pulseEl.classList.add('on');
    }
    this.sfx.play(tier, tone);
  }

  save() {
    if (this.engine.replaying) return;
    try { localStorage.setItem(STORE, JSON.stringify(this.career)); } catch { /* private mode: the career just isn't kept */ }
  }

  // ------------------------------------------------------------------ events
  onEvent(ev, meta, { rec, scout }) {
    if (!this.m.n && ev.kind !== 'prompt') this.m.n = 1; // the page opened mid-mission
    if (!ev.agent && ev.detail && !['notify', 'session'].includes(ev.kind)) this.claudeNow = String(ev.detail).slice(0, 70);
    this.pilot.onEvent(ev, meta, rec); // pilot mode: Claude's moves are the objectives
    const story = this.t.story?.constructor.id;
    const lvl = this.nemesis.level;
    const mo = nemesisStep(this.nemesis, ev, story, { onFailing: Boolean(rec && this.t.model.failing.has(rec.id)) });
    if (mo) { mo.levelBefore = lvl; this.onNemesis(mo); }
    const fb = tierFor(ev);
    if (fb) this.feedback(fb.tier, rec?.world || scout?.obj?.position || this.t.ship.position, fb.tone);
    // anything but a notice means the user answered / Claude moved on: close the waiting scenes
    if (!['notify', 'ask', 'idle'].includes(ev.kind) && !ev.agent && !this.live) { this.closeHolo(); this.waiting = false; }
    if (ev.agent && ev.kind !== 'agent_start') {
      if (ev.kind === 'edit' || ev.kind === 'create') this.award(4, 'escort');
      return;
    }
    if (ev.kind === 'prompt') { // a new prompt is a new mission
      this.closeGates();
      this.m = this.engine.gameMission = newMission((this.m.n || 0) + 1);
      this.m.prompt = ev.detail || '';
    }
    // the mission's story moves on (chapters.js): counters, flags, and maybe a chapter title card
    const card = step(this.m, ev, this.t.story?.constructor.id);
    if (card) this.showCard(`Mission ${this.m.n || 1} · Chapter ${card.no}`, card.title, card.sub);
    switch (ev.kind) {
      case 'prompt':
        if (!this.engine.replaying) this.career.missions++;
        if (this.career.missions >= 10) this.unlock('veteran');
        if (new Date().getHours() < 4) this.unlock('night_owl');
        this.save();
        break;
      case 'read': case 'search':
        this.award(ev.kind === 'read' ? 5 : 3, ev.kind === 'read' ? 'scan' : 'sweep', rec?.world || this.t.ship.position);
        if (this.m.reads >= 20) this.unlock('cartographer');
        break;
      case 'edit': case 'create': {
        const lines = (ev.stats?.added || 0) + (ev.stats?.removed || 0);
        this.award(ev.kind === 'create' ? 25 : 10 + Math.min(20, Math.round(lines / 8)), ev.kind === 'create' ? 'new world' : 'forge', rec?.world || this.t.ship.position);
        this.unlock('first_blood');
        if (this.m.creates >= 3) this.unlock('architect');
        break;
      }
      case 'agent_start':
        this.m.agents = Math.max(this.m.agents, this.t.model.agents.size);
        this.award(15, 'fleet');
        if (this.t.model.agents.size >= 3) this.unlock('swarm');
        break;
      case 'bash_result':
        if (!ev.ok) this.breakCombo();
        else this.award(2, '');
        break;
      case 'test_result':
        if (ev.ok) {
          const first = this.m.testRuns <= 1 && !this.m.failedOnce; // failedOnce is kept by chapters.js
          if (mo?.kind === 'fall') this.showCard('The trial · Victory', `${nemesisOf(story).name} falls`, mo.line, 'ok');
          else this.showCard('The trial', 'Victory', ev.detail || '', 'ok');
          this.award(first ? 150 : 100, first ? 'flawless' : 'victory');
          if (first) this.unlock('flawless');
          if (this.m.failedOnce) {
            this.unlock('comeback');
            if (!this.engine.replaying) this.career.fixes++;
            if (this.career.fixes >= 3) this.unlock('exterminator');
          }
        } else {
          const name = nemesisOf(story).name;
          const title = { rise: `${name} rises`, return: `${name} returns`, grow: `${name} grows stronger` }[mo?.kind];
          if (title) this.showCard(`The trial · Defeat · ${name} Lv ${mo.level}`, title, mo.line, 'fail');
          else this.showCard('The trial', 'Defeat. Regroup.', ev.detail || '', 'fail');
          this.breakCombo();
          this.award(10, 'courage');
        }
        break;
      case 'notify':
        if (this.live) break; // the game is already asking
        if (/permission/i.test(ev.detail || '')) this.transmission(ev.detail);
        else if (/waiting for your input|waiting for you/i.test(ev.detail || '')) this.waiting = true;
        break;
      case 'ask':
        if (this.live?.kind !== 'ask') this.question(ev.detail, ev.options || []);
        break;
      case 'answer':
        this.answered(ev.choice ?? -1);
        break;
      case 'idle':
        if (!this.live) this.closeHolo();
        this.epilogue();
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ the moments Claude needs you
  /** Permission prompt: an incoming hologram transmission over the ship. */
  transmission(detail, live = false) {
    this.closeHolo();
    if (!live) this.openHolo('Incoming transmission', detail || 'Claude requests clearance', 'Answer in your terminal', 'perm');
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.05, 8, 64), new THREE.MeshBasicMaterial({ color: C('#7fe8ff'), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 1.5, 4, 24, 1, true), new THREE.MeshBasicMaterial({ color: C('#7fe8ff'), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.t.root.add(ring, beam);
    this.holo = { ring, beam };
    this.holoT = 0;
  }

  /** A question: one warp gate per option in front of the ship, labelled. */
  question(text, options, live = false) {
    this.closeGates();
    if (live) this.closeHolo();
    else this.openHolo('Claude asks', text || 'A question', options.length ? 'Pick a gate in your terminal' : 'Answer in your terminal', 'ask');
    if (!options.length) return;
    const t = this.t; const ship = t.ship; const sc = t.shipScaleNow;
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(ship.quaternion); fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1);
    fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x); // screen-right as seen from behind the ship: option 1 on the left
    const group = new THREE.Group();
    const gates = options.map((label, i) => {
      const col = new THREE.Color().setHSL((0.55 + i * 0.13) % 1, 0.8, 0.62);
      const g = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.16, 12, 64), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
      const core = glowSprite(col, 4, 0.5);
      const tag = makeLabel(`${i + 1} · ${label}`, '#' + col.getHexString(), 'gate-label');
      tag.position.y = 3.2;
      tag.element.addEventListener('click', () => { if (this.live?.kind === 'ask') this.answerLive({ choice: i }); });
      g.add(ring, core, tag);
      const off = (i - (options.length - 1) / 2) * 6.5;
      g.position.copy(ship.position).addScaledVector(fwd, 16 * sc).addScaledVector(right, off * sc);
      g.lookAt(ship.position);
      g.scale.setScalar(sc);
      g.userData = { ring, core, tag, col, spin: 0.6 + i * 0.15 };
      group.add(g);
      return g;
    });
    t.root.add(group);
    this.gates = { group, gates };
  }

  /** The user picked an option: that gate flares and grows, the others fade. */
  answered(choice) {
    this.closeHolo();
    const g = this.gates;
    if (!g) return;
    this.gates = null;
    const pick = g.gates[choice];
    if (pick) {
      const at = pick.position.clone();
      this.t.burst(() => at, pick.userData.col, { count: 200, reach: 8 * this.t.shipScaleNow, seconds: 1.6 });
      this.t.ring(() => at, pick.userData.col, 2, 14 * this.t.shipScaleNow, 1.2);
      this.t.flash(pick.userData.col);
      this.award(8, 'decision', at);
    }
    const base = g.gates[0]?.scale.x || 1;
    this.t.anim.add(1.2, (k) => {
      for (const gt of g.gates) {
        gt.scale.setScalar(Math.max(0.001, base * (gt === pick ? 1 + k * 1.5 : 1 - k)));
        gt.userData.ring.material.opacity = 0.9 * (1 - k);
        gt.userData.tag.element.style.opacity = String(1 - k);
      }
    }, () => this.disposeGroup(g.group));
  }

  closeGates() {
    if (!this.gates) return;
    this.disposeGroup(this.gates.group);
    this.gates = null;
  }

  disposeGroup(group) {
    group.removeFromParent();
    group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); if (o.isCSS2DObject) o.element.remove(); });
  }

  openHolo(kicker, text, hint, tone) {
    this.holoEl.dataset.tone = tone;
    this.holoEl.innerHTML = `<small>${esc(kicker)}</small><b>${esc(text)}</b><span class="holo-hint">${esc(hint)}</span>`;
    this.holoEl.classList.add('on');
  }

  /** The pause screen for a live decision: the game holds and deals one card per answer.
   *  acts: [{ key, label, sub, tone, answer }]. */
  openDecide(kicker, title, detail, tone, acts) {
    clearTimeout(this.decideTimer);
    this.decideActs = acts;
    this.decideEl.dataset.tone = tone;
    this.decideEl.innerHTML = `
      <div class="gd-box" role="dialog" aria-label="${esc(kicker)}">
        <small>Paused · ${esc(kicker)}</small>
        <h3>${esc(title)}</h3>
        ${detail ? `<p>${esc(detail)}</p>` : ''}
        <div class="gd-cards">${acts.map((a, i) => `<button type="button" class="gd-card ${a.tone || ''}" data-act="${i}" style="--i:${i}"><kbd>${esc(a.key)}</kbd><b>${esc(a.label)}</b>${a.sub ? `<span>${esc(a.sub)}</span>` : ''}</button>`).join('')}</div>
        <div class="gd-time"><i></i></div>
        <span class="gd-hint"></span>
      </div>`;
    this.decideEl.classList.remove('on', 'picked'); void this.decideEl.offsetWidth; this.decideEl.classList.add('on');
  }

  /** picked: the index of the chosen card (it flares while the others fall away), or -1. */
  closeDecide(picked = -1) {
    this.decideActs = null;
    clearTimeout(this.decideTimer);
    if (!this.decideEl.classList.contains('on')) return;
    const card = this.decideEl.querySelectorAll('.gd-card')[picked];
    if (!card) { this.decideEl.classList.remove('on', 'picked'); return; }
    card.classList.add('pick');
    this.decideEl.classList.add('picked');
    this.decideTimer = setTimeout(() => this.decideEl.classList.remove('on', 'picked'), 520);
  }

  closeHolo() {
    this.holoEl.classList.remove('on');
    if (this.holo) {
      for (const o of Object.values(this.holo)) { o.removeFromParent(); o.geometry.dispose(); o.material.dispose(); }
      this.holo = null;
    }
  }

  /** Idle: the mission report card. */
  epilogue() {
    const m = this.m;
    if (!m.n) return;
    const mins = Math.max(1, Math.round((Date.now() - m.start) / 60000));
    const ach = m.unlockedNow.map((id) => ACHIEVEMENTS.find((a) => a.id === id)?.title).filter(Boolean);
    const { level } = levelOf(this.career.xp);
    const end = ending(m, this.t.story?.constructor.id);
    this.report.innerHTML = `
      <small>Mission ${m.n} · Epilogue</small>
      <h2>${esc(end.title)}</h2>
      <p class="gr-end">${esc(end.text)}</p>
      ${m.prompt ? `<p class="gr-prompt">“${esc(m.prompt.slice(0, 120))}”</p>` : ''}
      <div class="gr-grid">
        <div><b>+${Math.round(m.xp)}</b><span>XP earned</span></div>
        <div><b>${mins} min</b><span>flight time</span></div>
        <div><b>${m.reads}</b><span>scanned</span></div>
        <div><b>${m.edits + m.creates}</b><span>forged</span></div>
        <div><b>${m.testRuns}</b><span>trials</span></div>
        <div><b>x${m.comboMax}</b><span>best combo</span></div>
      </div>
      ${m.log.length ? `<ul class="gr-log">${m.log.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
      <p class="gr-rank">${esc(rankOf(level))} · Level ${level}</p>
      ${ach.length ? `<p class="gr-ach">Unlocked: ${ach.map(esc).join(' · ')}</p>` : ''}
      <span class="gr-close">click to close</span>`;
    this.report.classList.add('on');
    clearTimeout(this.reportTimer);
    this.reportTimer = setTimeout(() => this.report.classList.remove('on'), 9000);
  }

  // ------------------------------------------------------------------ per frame
  update(dt, time) {
    const t = this.t;
    if (this.combo && this.engine.now - this.lastScore > COMBO_WINDOW) this.breakCombo();
    if (this.holo) { // the transmission beam over the ship
      this.holoT += dt;
      const sc = t.shipScaleNow; const p = t.ship.position;
      this.holo.ring.position.copy(p).y += 3.2 * sc;
      this.holo.ring.rotation.set(Math.PI / 2, 0, time * 2);
      this.holo.ring.scale.setScalar(sc * (1 + 0.1 * Math.sin(time * 6)));
      this.holo.ring.material.opacity = Math.min(1, this.holoT * 3) * (0.6 + 0.4 * Math.sin(time * 8));
      this.holo.beam.position.copy(p).y += 1.4 * sc;
      this.holo.beam.scale.setScalar(sc);
      this.holo.beam.material.opacity = Math.min(0.35, this.holoT) * (0.7 + 0.3 * Math.sin(time * 5));
    }
    if (this.gates) for (const g of this.gates.gates) {
      g.userData.ring.rotation.z += dt * g.userData.spin;
      g.userData.core.material.opacity = 0.35 + 0.2 * Math.sin(time * 3 + g.userData.spin * 9);
    }
    if (this.live && (this.countT = (this.countT || 0) + dt) > 0.5) { // answer-here countdown
      this.countT = 0;
      const left = Math.max(0, Math.ceil((this.live.deadline - Date.now()) / 1000));
      const hint = this.decideEl.querySelector('.gd-hint');
      if (hint) hint.textContent = `Answer here within ${left}s, then the terminal asks`;
    }
    if (this.live) { // the time left drains from the bar under the cards
      const bar = this.decideEl.querySelector('.gd-time i');
      const span = Math.max(1, this.live.deadline - this.liveAt);
      if (bar) bar.style.transform = `scaleX(${Math.min(1, Math.max(0, (this.live.deadline - Date.now()) / span))})`;
    }
    if (this.waiting && (this.pulseT += dt) > 2) { // awaiting orders: a slow beacon pulse
      this.pulseT = 0;
      t.ring(() => t.ship.position, C('#bff3ff'), 2, 14 * t.shipScaleNow, 1.6);
    }
    this.pilot.update(dt, time);
    if (this.villain) {
      if (this.villain.spec !== nemesisOf(t.story?.constructor.id) && this.nemesis.active) this.villainFor().play({ kind: 'show', level: this.nemesis.level, hp: this.nemesis.hp }); // the tale turned mid-fight
      this.villain.update(dt, time);
    }
  }

  dispose() {
    window.removeEventListener('keydown', this.onKey, true);
    this.ordersEl.remove();
    this.pilot.dispose();
    this.villain?.dispose();
    this.closeGates();
    this.closeHolo();
    this.sfx.dispose();
    clearTimeout(this.cardTimer); clearTimeout(this.toastTimer); clearTimeout(this.reportTimer); clearTimeout(this.decideTimer); clearTimeout(this.holoTimer);
    for (const d of [this.hud, this.card, this.toast, this.holoEl, this.report, this.pulseEl, this.decideEl]) d.remove();
  }
}

// ------------------------------------------------------------------ answering Claude (decide hook)
Object.assign(GameLayer.prototype, {
  /** The server's pending decisions or orders changed (game/decide.js). */
  syncDecisions(msg = null) {
    const d = this.engine.decide;
    if (!d) return;
    if (msg?.type === 'orders' && msg.taken) {
      this.showCard('New orders', 'Transmitted to Claude', msg.taken.text.slice(0, 110), 'ok');
      this.t.ring(() => this.t.ship.position, C('#7fe8ff'), 2, 30 * this.t.shipScaleNow, 1.6);
      this.t.flash(C('#7fe8ff'));
      this.award(10, 'orders');
    }
    if (msg?.type === 'decision_done' && this.live?.id === msg.id) {
      const timedOut = msg.why === 'timeout';
      this.live = null;
      this.closeDecide();
      if (timedOut) {
        this.openHolo('No answer here', 'The terminal asks now', 'Answer in your terminal', 'perm');
        clearTimeout(this.holoTimer);
        this.holoTimer = setTimeout(() => { if (!this.live) this.closeHolo(); }, 4000);
      } else this.closeHolo();
    }
    const items = [...d.pending.values()];
    const item = items[items.length - 1] || null;
    if (item && item.id !== this.live?.id) this.showLive(item);
    this.renderOrders();
    this.renderHud();
  },

  showLive(item) {
    this.live = item;
    this.liveAt = Date.now();
    this.countT = 1;
    this.pilot.keys.clear(); // the helm lets go: nothing held carries through the pause
    if (item.kind === 'permission') {
      this.transmission(`${item.tool}: ${item.detail}`, true);
      this.openDecide('Claude needs clearance', item.tool || 'A tool', item.detail, 'perm', [
        { key: 'Y', label: 'Allow', sub: 'Claude goes ahead', tone: 'ok', answer: { allow: true } },
        { key: 'N', label: 'Deny', sub: 'Claude is told no', tone: 'fail', answer: { allow: false } },
      ]);
    } else {
      const options = item.options || [];
      this.question(item.question, options, true);
      this.openDecide('Claude asks', item.question || 'A question', options.length ? '' : 'Answer in your terminal', 'ask',
        options.map((label, i) => ({ key: String(i + 1), label, answer: { choice: i } })));
    }
    this.feedback('medium', this.t.ship.position, item.kind === 'permission' ? 'scan' : 'gold', { burst: false });
  },

  async answerLive(answer) {
    const item = this.live;
    if (!item || !answer || Date.now() - this.liveAt < ARM_MS) return;
    this.live = null;
    const ship = this.t.ship;
    this.closeDecide(item.kind === 'permission' ? (answer.allow ? 0 : 1) : answer.choice);
    decide(this.m, item, answer); // into the mission's log (the report shows it)
    if (item.kind === 'permission') {
      if (answer.allow) { this.feedback('medium', ship.position, 'ok'); this.t.flash(C('#3ddc84')); }
      else { this.t.shield(ship, C('#ff5a5f'), 1.2); this.feedback('medium', ship.position, 'fail', { burst: false }); }
      this.closeHolo();
    } else {
      this.answered(answer.choice);
      this.feedback('medium', ship.position, 'gold', { burst: false });
    }
    this.award(6, 'command');
    const r = await this.engine.decide.answer(item.id, answer);
    if (!r) this.showCard('Transmission lost', 'The answer did not reach Claude', 'Answer in your terminal', 'fail');
  },

  /** Y / N or 1-6 answer the live decision (captured before the monitor's own shortcuts). */
  decisionKey(e) {
    if (e.target.closest?.('input, textarea, select')) return;
    if (e.code === 'KeyO' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); e.stopImmediatePropagation();
      this.ordersEl.classList.toggle('on');
      this.renderOrders();
      this.ordersEl.querySelector('textarea')?.focus();
      return;
    }
    if (!this.live) return;
    const k = e.key.toLowerCase();
    let ans = null;
    if (this.live.kind === 'permission' && (k === 'y' || k === 'n')) ans = { allow: k === 'y' };
    if (this.live.kind === 'ask' && /^[1-6]$/.test(k) && Number(k) <= (this.live.options || []).length) ans = { choice: Number(k) - 1 };
    if (!ans) return;
    e.preventDefault(); e.stopImmediatePropagation();
    this.answerLive(ans);
  },

  // ------------------------------------------------------------------ next orders
  renderOrders() {
    const d = this.engine.decide;
    if (!this.ordersEl.classList.contains('on')) return;
    const presets = ['Keep going', 'Run the tests', 'Fix the failing tests', 'Summarise what you did'];
    const queued = (d?.orders || []).map((o) => `<li><span>${esc(o.text)}</span><button type="button" data-cancel="${esc(o.id)}" aria-label="Cancel order">✕</button></li>`).join('');
    this.ordersEl.innerHTML = `
      <form>
        <small>Next orders</small>
        <p>Claude takes these, oldest first, each time it stops. Needs the decide hook (see the spike folder).</p>
        <div class="go-presets">${presets.map((p) => `<button type="button" data-preset="${esc(p)}">${esc(p)}</button>`).join('')}</div>
        <textarea rows="2" placeholder="Your orders for Claude…" maxlength="2000"></textarea>
        <div class="go-row"><button type="submit" class="go-send">Queue order</button><button type="button" data-close>Close</button></div>
        ${queued ? `<ul>${queued}</ul>` : '<em>No orders queued.</em>'}
      </form>`;
  },

  ordersClick(e) {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.preset) this.sendOrder(b.dataset.preset);
    else if (b.dataset.cancel) this.engine.decide?.cancelOrder(b.dataset.cancel);
    else if ('close' in b.dataset) this.ordersEl.classList.remove('on');
  },

  async sendOrder(text) {
    const t = String(text || '').trim();
    if (!t) return;
    const r = await this.engine.decide?.queueOrder(t);
    if (r?.ok) this.showCard('Orders queued', t.slice(0, 90), 'Claude takes them when it next stops', '');
    else this.showCard('Orders not queued', 'The monitor did not accept them', '', 'fail');
  },
});
