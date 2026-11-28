// Pilot mode: take the helm of Claude's flagship. W/S thrust, A/D (or arrows) turn, R/F climb,
// Shift boost, Space fire, P or Esc hands the ship back to Claude. The fight follows Claude's
// session (see campaign.js): recon the worlds it reads, defend the worlds it edits, a boss when the
// tests run. A game only: it never touches the code, the tests or the Claude session.
import * as THREE from 'three';
import { Campaign } from './campaign.js';

const DUST = 420;        // speed-line particles around the ship (pilot mode only)
const BASE_FOV = 50;

const C = (hex) => new THREE.Color(hex);
const KEYS = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyR', 'KeyF', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space']);
const LASER = C('#7fe8ff');

export class PilotGame {
  constructor(game) {
    this.g = game;
    this.t = game.t;
    this.active = false;
    this.score = 0;
    this.keys = new Set();
    this.campaign = null;
    this.speed = 0;
    this.cool = 0;
    this.hudTick = 0;
    this.fwd = new THREE.Vector3();
    this.onDown = (e) => this.keyDown(e);
    this.onUp = (e) => { if (this.active && KEYS.has(e.code)) { this.keys.delete(e.code); e.stopImmediatePropagation(); } };
    this.onBlur = () => this.keys.clear();
  }

  toggle() { if (this.active) this.exit(); else this.enter(); }

  enter() {
    const t = this.t; const e = t.engine;
    this.active = true;
    this.prev = { follow: e.follow, view: e.view };
    e.setFollow('main');
    e.setView('back');
    // take over from the ship's current heading
    this.fwd.set(0, 0, 1).applyQuaternion(t.ship.quaternion);
    this.yaw = Math.atan2(this.fwd.x, this.fwd.z);
    this.pitch = Math.asin(THREE.MathUtils.clamp(this.fwd.y, -0.9, 0.9));
    this.speed = 0;
    this.score = 0;
    this.keys.clear();
    window.addEventListener('keydown', this.onDown, true);
    window.addEventListener('keyup', this.onUp, true);
    window.addEventListener('blur', this.onBlur);
    this.buildDust();
    this.help = document.createElement('div');
    this.help.className = 'pilot-help';
    this.t.engine.container.appendChild(this.help);
    this.renderHelp();
    this.g.showCard('Pilot mode', 'You have the helm', 'Hold W to fly · A/D turn · R/F climb · Shift boost · Space fire · P to hand back');
    t.log.say('You have the helm. Claude keeps working; the flagship is yours until you hand it back (P).', 'plain');
    this.campaign = new Campaign(this);
    this.campaign.start();
    this.g.renderHud();
  }

  exit() {
    if (!this.active) return;
    const t = this.t; const e = t.engine;
    this.active = false;
    window.removeEventListener('keydown', this.onDown, true);
    window.removeEventListener('keyup', this.onUp, true);
    window.removeEventListener('blur', this.onBlur);
    this.campaign?.dispose(); this.campaign = null;
    if (this.dust) { this.dust.removeFromParent(); this.dust.geometry.dispose(); this.dust.material.dispose(); this.dust = null; }
    this.help?.remove(); this.help = null;
    e.camera.fov = BASE_FOV; e.camera.updateProjectionMatrix();
    if (t.ship.userData.body) t.ship.userData.body.rotation.z = 0;
    if (this.score > (this.g.career.pilotBest || 0)) { this.g.career.pilotBest = this.score; this.g.save(); }
    e.setView(this.prev?.view || 'free');
    e.setFollow(this.prev?.follow ?? null);
    t.log.say(`Claude has the helm again. Pilot score ${this.score}${this.g.career.pilotBest ? ` (best ${this.g.career.pilotBest})` : ''}.`, 'plain');
    this.g.renderHud();
  }

  keyDown(e) {
    if (!this.active) return;
    if (e.target.closest?.('input, textarea, select')) return; // typing orders: keys are text, not controls
    if (e.code === 'KeyP' || e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); this.exit(); return; }
    if (!KEYS.has(e.code)) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // the monitor's own shortcuts (Space = replay, S = story...) wait
    this.keys.add(e.code);
  }

  // ------------------------------------------------------------------ flight (called instead of auto-steering)
  drive(dt) {
    const t = this.t; const k = this.keys; const ship = t.ship;
    const sc = t.shipScaleNow;
    const paused = Boolean(this.g.live); // Claude is waiting for an answer: the helm and the battle hold
    const turn = paused ? 0 : (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) - (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0);
    const climb = paused ? 0 : (k.has('KeyR') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyF') || k.has('ArrowDown') ? 1 : 0);
    const thrust = paused ? 0 : k.has('KeyW') ? 1 : k.has('KeyS') ? -0.45 : 0;
    const boost = k.has('ShiftLeft') || k.has('ShiftRight');
    this.yaw += turn * 1.7 * dt;
    this.pitch = THREE.MathUtils.clamp(this.pitch + climb * 1.2 * dt, -1.1, 1.1);
    if (!climb && !paused) this.pitch *= 1 - Math.min(1, dt * 0.6); // level out
    const want = thrust * (boost ? 150 : 55) * Math.max(1, sc);
    this.speed += (want - this.speed) * Math.min(1, dt * 2.5);
    this.fwd.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    t.shipPrev.copy(ship.position);
    ship.position.addScaledVector(this.fwd, this.speed * dt);
    // stay inside the galaxy
    const lim = t.galaxyR * 1.4;
    if (ship.position.length() > lim) ship.position.setLength(lim);
    ship.lookAt(ship.position.clone().add(this.fwd));
    const body = ship.userData.body;
    if (body) body.rotation.z += (-turn * 0.55 - body.rotation.z) * Math.min(1, dt * 5); // bank into turns
    this.cool -= dt;
    if (!paused && k.has('Space') && this.cool <= 0) { this.cool = 0.14; this.fire(); }
    this.boosting = boost && thrust > 0;
    this.flowDust(dt);
    // boost widens the view; the engine flame grows with the thrust
    const cam = t.engine.camera;
    const fov = BASE_FOV + (this.boosting ? 14 : thrust > 0 ? 4 : 0);
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 4); cam.updateProjectionMatrix(); }
    const flame = ship.userData.flame;
    if (flame) flame.scale.setScalar(2.4 + Math.max(0, this.speed / Math.max(1, sc)) * 0.05);
  }

  /** Speed lines: dust fixed in space around the ship, drawn as streaks along the motion. */
  buildDust() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST * 6), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(DUST * 6), 3));
    const col = g.attributes.color.array;
    for (let i = 0; i < DUST; i++) col.set([0.75, 0.88, 1, 0, 0, 0], i * 6); // bright head, faded tail
    this.dust = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.dust.frustumCulled = false;
    this.t.root.add(this.dust);
    const s = Math.max(1, this.t.shipScaleNow);
    this.box = 70 * s;
    this.motes = Array.from({ length: DUST }, () => this.t.ship.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2).multiplyScalar(this.box)));
  }

  flowDust() {
    if (!this.dust) return;
    const ship = this.t.ship.position;
    const a = this.dust.geometry.attributes.position.array;
    const tail = this.fwd.clone().multiplyScalar(-Math.max(0.4, Math.abs(this.speed) * 0.06));
    const b = this.box;
    this.motes.forEach((m, i) => {
      // keep every mote inside a box around the ship (wrap to the other side)
      for (const ax of ['x', 'y', 'z']) {
        const d = m[ax] - ship[ax];
        if (d > b) m[ax] -= 2 * b; else if (d < -b) m[ax] += 2 * b;
      }
      a.set([m.x, m.y, m.z, m.x + tail.x, m.y + tail.y, m.z + tail.z], i * 6);
    });
    this.dust.geometry.attributes.position.needsUpdate = true;
    this.dust.material.opacity = 0.35 + Math.min(0.55, Math.abs(this.speed) / 120);
  }

  renderHelp() {
    if (!this.help) return;
    const spd = Math.round(Math.abs(this.speed));
    const live = this.g.live;
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const claude = live
      ? `<em class="ph-alert">PAUSED · Claude asks: ${live.kind === 'permission' ? '<kbd>Y</kbd> allow · <kbd>N</kbd> deny' : '<kbd>1</kbd>–<kbd>' + (live.options || []).length + '</kbd> pick'}</em>`
      : `<em>Claude: ${esc(this.g.claudeNow || 'standing by')}</em>`;
    this.help.innerHTML = `${claude}<b>SPD ${spd}${this.boosting ? ' · BOOST' : ''}</b>`
      + '<span><kbd>W</kbd> hold to fly</span><span><kbd>A</kbd><kbd>D</kbd> turn</span><span><kbd>R</kbd><kbd>F</kbd> climb</span>'
      + '<span><kbd>Shift</kbd> boost</span><span><kbd>Space</kbd> fire</span><span><kbd>O</kbd> orders</span><span><kbd>P</kbd> hand back</span>';
    this.help.classList.toggle('paused', Boolean(live));
  }

  fire() {
    const t = this.t; const ship = t.ship; const sc = t.shipScaleNow;
    const from = ship.position.clone().addScaledVector(this.fwd, 2 * sc);
    const reach = 130 * Math.max(1, sc);
    // the closest drone near the line of fire is hit
    let hit = null; let best = Infinity;
    for (const d of this.campaign?.targets() || []) {
      const to = d.obj.position.clone().sub(from);
      const dist = to.length();
      if (dist > reach) continue;
      const ang = to.normalize().angleTo(this.fwd);
      if (ang < 0.12 + 4 / Math.max(dist, 1) && dist < best) { best = dist; hit = d; }
    }
    const end = hit ? hit.obj.position.clone() : from.clone().addScaledVector(this.fwd, reach);
    this.bolt(from, end, LASER);
    if (hit) { this.campaign.hit(hit, 1); this.g.renderHud(); }
  }

  /** Claude's events drive the campaign's objectives. */
  onEvent(ev, meta, rec) { if (this.active) this.campaign?.onEvent(ev, meta, rec); }

  bolt(a, b, color) {
    const t = this.t;
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    t.root.add(line);
    t.anim.add(0.22, (k) => { mat.opacity = 1 - k; }, () => { line.removeFromParent(); geo.dispose(); mat.dispose(); });
  }

  update(dt) {
    if (!this.active) return;
    const t = this.t;
    this.campaign?.update(dt); // pauses itself while Claude waits for an answer
    if ((this.hudTick += dt) > 0.25) { this.hudTick = 0; this.renderHelp(); if ((this.hudN = (this.hudN || 0) + 1) % 2 === 0) this.g.renderHud(); }
  }

  dispose() {
    this.exit();
  }
}
