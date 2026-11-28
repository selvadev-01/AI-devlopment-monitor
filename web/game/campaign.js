// Campaign: pilot mode played as the story of Claude's session. Every move Claude makes becomes the
// pilot's objective: a read is a recon run to that world, an edit is a world under attack to
// defend, a new file a birth to escort, a test run is a boss battle whose fate the real test result
// decides, subagents fly in as wingmen, and when Claude waits the pilot flies home to the station.
// Enemies only come from these objectives. Display and play only: nothing here touches the code.
import * as THREE from 'three';
import { glowSprite, ringTexture } from '../fx.js';
import { Route } from './route.js';
import { Radar } from './radar.js';
import { nemesisOf } from './nemesis.js';

const C = (hex) => new THREE.Color(hex);
const RED = C('#ff4a3a');
const GOLD = C('#ffd27a');
// what the enemy is called in each story
const FOE = {
  explorer: ['pirates', 'pirate'], bughunt: ['bugs', 'bug'], armada: ['raiders', 'raider'],
  terraform: ['locust swarms', 'locust swarm'], weaver: ['shadow moths', 'shadow moth'],
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nameOf = (id) => String(id || '').split('/').pop();

export class Campaign {
  constructor(pilot) {
    this.p = pilot;
    this.g = pilot.g;
    this.t = pilot.t;
    this.enemies = [];
    this.obj = null;
    this.hull = 100;
    this.kills = 0;
    this.wingT = 0;
    this.panelT = 0;
    const host = this.t.engine.container;
    this.panel = document.createElement('div'); this.panel.className = 'obj-panel'; host.appendChild(this.panel);
    this.arrow = document.createElement('div'); this.arrow.className = 'obj-arrow'; host.appendChild(this.arrow);
    this.radar = new Radar(this); // bottom left: the enemies and the final enemy
    this.marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(), color: GOLD, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.t.root.add(this.marker);
    this.geo = new THREE.ConeGeometry(0.45, 1.5, 4); this.geo.rotateX(Math.PI / 2);
    this.mat = new THREE.MeshStandardMaterial({ color: 0x3a0d10, emissive: 0xc01818, emissiveIntensity: 1, metalness: 0.4, roughness: 0.4 });
    this.bossMat = new THREE.MeshStandardMaterial({ color: 0x2a0508, emissive: 0xff2a10, emissiveIntensity: 1.3, metalness: 0.6, roughness: 0.3 });
  }

  get s() { return Math.max(1, this.t.shipScaleNow); }
  foe(one = false) { const f = FOE[this.t.story?.constructor.id] || FOE.explorer; return one ? f[1] : f[0]; }
  radio(text) { this.t.log.say(`Comms: ${text}`, 'plain'); }

  // ------------------------------------------------------------------ objectives from Claude's moves
  start() {
    // launch from the station: the route starts there
    const t = this.t;
    t.ship.position.copy(t.dockPoint());
    t.shipPrev.copy(t.ship.position);
    t.ring(() => t.ship.position, C('#bff3ff'), 2, 18 * this.s, 1.2);
    this.route = new Route(this);
    this.route.build();
    this.briefRoute();
    if (this.t.model.failing.size) this.radio(`${this.villain} holds the Front. Fly the route, then finish it there.`);
    this.patrol();
  }

  patrol() {
    this.set({ type: 'patrol', title: 'Fly the route', text: 'Follow the flight plan to the Front. Claude\'s moves bring new objectives on the way.' });
  }

  get villain() { return nemesisOf(this.t.story?.constructor.id).name; }

  /** The flight plan: start, waypoints, the Front. */
  briefRoute() {
    const n = this.route.ways.length;
    this.g.showCard('Flight plan', `${n} waypoint${n === 1 ? '' : 's'} · Final battle at the Front`, `Start at the station. ${this.villain} waits at the end.`, '');
    this.radio(n ? `Flight plan filed: ${n} waypoints, then the Front. Follow the gold line.` : 'Flight plan filed. Waypoints appear as Claude moves; the Front is marked in red.');
  }

  /** The pilot reached the Front. */
  atFront() {
    if (this.obj?.type === 'boss') { this.radio(`You made the Front. ${this.villain} is here. Hold until the tests report.`); return; }
    if (this.t.model.failing.size) { this.boss(true); return; }
    this.set({ type: 'hold', title: 'Hold the Front', text: `The final battle begins when Claude runs the tests. ${this.villain}'s scouts probe the line.`, target: () => this.route.stops.at(-1).pos });
    const at = this.route.stops.at(-1).pos;
    for (let i = 0; i < 2; i++) this.spawn({ owner: this.obj, centre: () => at, r: (16 + i * 8) * this.s, shootsAt: 'ship' });
    this.g.showCard('The Front', 'Hold the line', 'The final battle starts with the tests', 'fail');
    this.radio('At the Front. Hold here: the final battle comes when Claude runs the tests.');
  }

  set(o) {
    if (this.obj && this.obj.type !== 'boss') this.clearOwned(this.obj);
    this.obj = { ...o, born: this.t.engine.now };
    this.renderPanel();
  }

  onEvent(ev, meta, rec) {
    if (ev.kind === 'agent_start') { this.radio(`Wingmen inbound: ${ev.agentType || 'an escort'} joins your flight.`); return; }
    if (ev.agent) return; // wingmen fight on their own (see update)
    const boss = this.obj?.type === 'boss';
    if (rec && ['read', 'edit', 'create'].includes(ev.kind) && this.route?.extend(rec.sys)) {
      this.radio(`Route extended: waypoint ${this.route.ways.length} · ${rec.sys.name.split('/').slice(-2).join(' / ')}.`);
    }
    switch (ev.kind) {
      case 'prompt':
        if (!boss) { this.route?.build(true); this.briefRoute(); }
        if (!boss) this.set({ type: 'brief', title: 'New orders', text: `Claude's mission: “${String(ev.detail || '').slice(0, 90)}”` });
        this.radio('New orders from command. Stay close to Claude.');
        break;
      case 'read': {
        // a fresh recon is not swapped for the next read at once: give the pilot time to fly there
        const busy = this.obj?.type === 'defend' || (this.obj?.type === 'recon' && this.t.engine.now - this.obj.born < 15);
        if (rec && !boss && !busy) this.recon(rec);
        break;
      }
      case 'edit': case 'create':
        if (!rec || boss) break;
        if (this.obj?.type === 'defend' && this.enemies.some((x) => x.owner === this.obj)) {
          this.radio(`Claude moves on to ${nameOf(rec.id)}. Finish the fight at ${this.obj.title.replace(/^(Defend|Escort): /, '')} first.`);
        } else this.defend(rec, ev.kind === 'create');
        break;
      case 'bash':
        if (ev.isTest) this.boss(false);
        break;
      case 'test_result':
        if (this.obj?.type === 'boss') this.bossResult(ev.ok, ev.detail, meta.failing?.length || 0);
        else if (!ev.ok) this.boss(true);
        break;
      case 'idle':
        if (!boss) this.home();
        break;
      default:
        break;
    }
  }

  recon(rec) {
    this.set({
      type: 'recon', rec, title: `Recon: ${nameOf(rec.id)}`, text: 'Claude is scanning this world. Fly there and secure the intel.',
      target: () => rec.world, radius: () => rec.size * 4 + 14 * this.s, until: this.t.engine.now + 30,
    });
    this.radio(`Claude is reading ${nameOf(rec.id)}. Get there before the scan ends.`);
  }

  defend(rec, birth) {
    const n = birth ? 3 : 4 + Math.floor(Math.random() * 3);
    this.set({
      type: 'defend', rec, integrity: 100,
      title: birth ? `Escort: ${nameOf(rec.id)}` : `Defend: ${nameOf(rec.id)}`,
      text: birth ? `A new world is forming. ${n} ${this.foe()} want it.` : `Claude is reshaping this world. ${n} ${this.foe()} attack it.`,
      target: () => rec.world,
    });
    for (let i = 0; i < n; i++) this.spawn({ owner: this.obj, centre: () => rec.world, r: rec.size * 3 + (8 + Math.random() * 10) * this.s, shootsAt: 'world' });
    this.radio(`${this.foe()} on ${nameOf(rec.id)}! Keep them off while Claude works.`);
  }

  /** The tests are the boss. lingering: it survived an earlier failed run. */
  boss(lingering) {
    if (this.obj?.type === 'boss' && this.bossEnemy && !this.bossEnemy.dead) { this.radio('The boss is still out there. The tests decide.'); return; }
    if (this.obj) this.clearOwned(this.obj);
    const anchor = this.route ? this.route.front().pos : this.t.testAnchor();
    if (this.route && this.route.next()?.kind === 'way') { // the tests run before the route is flown: skip ahead
      for (const st of this.route.ways) st.done = true;
      this.route.progress();
      this.radio('The tests are running. Skip the rest of the route: straight to the Front!');
    }
    const at = anchor.lengthSq() > 1 ? anchor.clone().add(new THREE.Vector3(0, 12 * this.s, 0))
      : this.t.ship.position.clone().addScaledVector(this.p.fwd.lengthSq() ? this.p.fwd : new THREE.Vector3(0, 0, 1), 90 * this.s);
    const failing = this.t.model.failing.size;
    this.set({
      type: 'boss', title: lingering ? `Final Battle: ${this.villain} · ${failing} failing` : `Final Battle: ${this.villain}`,
      text: lingering ? 'Failing tests keep it alive. It falls when the tests pass.' : 'Claude is running the tests. Hold the line until they report.',
      target: () => (this.bossEnemy && !this.bossEnemy.dead ? this.bossEnemy.obj.position : at),
    });
    this.bossEnemy = this.spawn({ owner: this.obj, centre: () => at, r: 6 * this.s, hp: 40, boss: true, shootsAt: 'ship' });
    for (let i = 0; i < 3; i++) this.spawn({ owner: this.obj, centre: () => at, r: (18 + i * 6) * this.s, shootsAt: 'ship' });
    this.radio(lingering ? 'The bugs hold. A boss guards the failing tests.' : 'Claude is running the tests. Boss inbound!');
    this.g.showCard('Final battle', this.villain, 'At the Front. The real test result decides it', 'fail');
  }

  bossResult(ok, detail, failing) {
    if (ok) {
      for (const e of this.enemies.filter((x) => x.owner === this.obj)) this.kill(e);
      this.bossEnemy = null;
      this.g.showCard('Boss down', 'The tests pass', detail || '', 'ok');
      this.radio('Tests pass. The boss is destroyed. Outstanding, pilot.');
      this.p.score += 300;
      this.route?.finish();
      this.set({ type: 'victory', title: 'Final battle won', text: `${this.villain} is beaten. Fly home to close the route.` });
      this.t.anim.add(5, () => {}, () => { if (this.obj?.type === 'victory') this.home(); });
      return;
    }
    // it survives: back to full strength, with reinforcements
    if (this.bossEnemy && !this.bossEnemy.dead) this.bossEnemy.hp = this.bossEnemy.maxHp;
    else this.bossEnemy = this.spawn({ owner: this.obj, centre: () => this.obj.target(), r: 6 * this.s, hp: 40, boss: true, shootsAt: 'ship' });
    this.obj.title = `Final Battle: ${this.villain} · ${failing} failing`;
    this.obj.text = 'Failing tests keep it alive. It falls when the tests pass.';
    const at = this.bossEnemy.centre();
    for (let i = 0; i < 2; i++) this.spawn({ owner: this.obj, centre: () => at, r: (14 + i * 8) * this.s, shootsAt: 'ship' });
    this.radio(`Tests fail (${detail || 'failing'}). The boss regenerates. Claude has to fix the code.`);
    this.g.showCard('The boss survives', `${failing} failing`, 'Only passing tests can finish it', 'fail');
    this.renderPanel();
  }

  home() {
    this.set({ type: 'home', title: 'Return to base', text: 'Claude is waiting for your orders. Dock at the station.', target: () => this.t.dockPoint(), radius: () => 14 * this.s });
    this.radio('Claude has finished. Bring her home, pilot.');
  }

  // ------------------------------------------------------------------ enemies
  spawn({ owner, centre, r, hp = 1, boss = false, shootsAt }) {
    const obj = new THREE.Mesh(this.geo, boss ? this.bossMat : this.mat);
    const glow = glowSprite(boss ? C('#ff7a3a') : RED, boss ? 4 : 1.6, 0.9);
    glow.position.z = -0.9;
    obj.add(glow);
    obj.scale.setScalar(this.s * (boss ? 4.5 : 1.2));
    const e = { obj, glow, hp, maxHp: hp, boss, owner, centre, r, shootsAt, a: Math.random() * Math.PI * 2, y: (Math.random() - 0.5) * 10 * this.s, w: boss ? 0.15 : 0.3 + Math.random() * 0.3, shot: 1.5 + Math.random() * 3, dead: false };
    obj.position.copy(centre());
    this.t.root.add(obj);
    this.t.ring(() => obj.position, RED, 2, 14 * this.s, 0.8); // warps in
    this.enemies.push(e);
    return e;
  }

  /** Things the pilot can shoot. */
  targets() { return this.enemies; }

  /** A laser hit (from the pilot or a wingman). */
  hit(e, dmg = 1, byWingman = '') {
    if (e.dead) return;
    e.hp -= dmg;
    this.t.burst(() => e.obj.position, C('#ffb347'), { count: 20, reach: 2 * this.s, seconds: 0.4, size: 0.3 });
    if (e.hp > 0) { this.g.feedback('small', e.obj.position, 'forge', { burst: false }); this.renderPanel(); return; }
    this.g.feedback(e.boss ? 'heavy' : 'medium', e.obj.position, 'forge', { burst: false }); // the kill has its own explosion
    const at = e.obj.position.clone();
    this.kill(e);
    this.kills++;
    const pts = e.boss ? 200 : 50;
    this.p.score += pts;
    this.g.popup(`+${pts}${byWingman ? ` · ${byWingman}` : ''}`, at);
    if (byWingman) this.radio(`${byWingman} splashes a ${this.foe(true)}!`);
    if (e.boss) {
      this.g.showCard('Boss stunned', 'Great shooting', 'It only stays down if the tests pass', '');
      this.radio('Boss is down! But only passing tests keep it down.');
    }
    // a defended world with no attackers left: objective complete
    const o = this.obj;
    if (o?.type === 'defend' && !this.enemies.some((x) => x.owner === o)) {
      this.g.showCard('Objective complete', `${o.title.replace(/^(Defend|Escort): /, '')} is safe`, `${o.integrity}% integrity`, 'ok');
      this.g.award(25, 'defended', o.rec.world);
      this.g.unlock('ace');
      this.p.score += 150;
      this.radio('World secured. Nice flying.');
      this.patrol();
    }
    this.renderPanel();
  }

  kill(e) {
    if (e.dead) return;
    e.dead = true;
    const at = e.obj.position.clone();
    this.t.burst(() => at, C('#ffb347'), { count: e.boss ? 400 : 110, reach: (e.boss ? 20 : 6) * this.s, seconds: e.boss ? 2 : 1.1 });
    this.t.burst(() => at, C('#ffffff'), { count: 30, reach: 3 * this.s, seconds: 0.5, size: 0.5 });
    e.obj.removeFromParent(); e.glow.material.dispose();
    this.enemies = this.enemies.filter((x) => x !== e);
  }

  clearOwned(o) {
    for (const e of this.enemies.filter((x) => x.owner === o)) { e.obj.removeFromParent(); e.glow.material.dispose(); e.dead = true; }
    this.enemies = this.enemies.filter((x) => x.owner !== o);
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    const t = this.t; const ship = t.ship; const now = t.engine.now;
    if (!this.g.live) { // a pending decision for Claude pauses the battle
      for (const e of [...this.enemies]) {
        const c = e.centre();
        e.a += dt * e.w;
        e.obj.position.set(c.x + Math.cos(e.a) * e.r, c.y + e.y + Math.sin(e.a * 2) * 2 * this.s, c.z + Math.sin(e.a) * e.r);
        e.obj.lookAt(e.shootsAt === 'world' ? c : ship.position);
        e.shot -= dt;
        if (e.shot > 0) continue;
        e.shot = (e.boss ? 1.6 : 3.5) + Math.random() * 3;
        if (e.shootsAt === 'world' && this.obj?.type === 'defend' && e.owner === this.obj) {
          this.p.bolt(e.obj.position.clone(), c.clone(), RED);
          this.obj.integrity = Math.max(0, this.obj.integrity - 4);
          if (this.obj.integrity === 0) { this.worldFell(); break; }
        } else if (e.shootsAt === 'ship' && e.obj.position.distanceTo(ship.position) < 220 * this.s) {
          const at = ship.position.clone();
          this.p.bolt(e.obj.position.clone(), at, RED);
          t.burst(() => at, RED, { count: 20, reach: 2 * this.s, seconds: 0.35, size: 0.3 });
          this.damage(e.boss ? 6 : 3);
        }
      }
      // wingmen (subagents) fire at the enemy closest to them
      if ((this.wingT += dt) > 1.1 && this.enemies.length) {
        this.wingT = 0;
        for (const s of t.scouts.map.values()) {
          let best = null; let bd = 140 * this.s;
          for (const e of this.enemies) { const d = e.obj.position.distanceTo(s.obj.position); if (d < bd) { bd = d; best = e; } }
          if (best) { this.p.bolt(s.obj.position.clone(), best.obj.position.clone(), s.color); this.hit(best, 1, s.type); break; }
        }
      }
      this.checkObjective(now);
    }
    const hit = this.g.live ? null : this.route?.update(dt);
    if (hit === 'way') {
      const st = this.route.stops.filter((x) => x.kind === 'way' && x.done).at(-1);
      this.g.showCard('Waypoint cleared', st.name, `${this.route.waysDone}/${this.route.ways.length} · +75 points`, 'ok');
      this.g.award(10, 'waypoint', st.pos);
      this.p.score += 75;
      this.radio(this.route.next()?.kind === 'end' ? 'Last waypoint. Next stop: the Front.' : `Waypoint clear. Next: ${this.route.next()?.name}.`);
    } else if (hit === 'front') this.atFront();
    this.drawGuide();
    this.radar.draw(dt);
    if ((this.panelT += dt) > 0.25) { this.panelT = 0; this.renderPanel(); }
  }

  damage(n) {
    this.hull = Math.max(0, this.hull - n);
    const t = this.t;
    this.g.feedback(this.hull > 0 ? 'small' : 'heavy', t.ship.position, 'fail', { burst: false });
    if (this.hull > 0) return;
    // disabled: towed back to the station
    t.burst(() => t.ship.position, C('#ffb347'), { count: 300, reach: 14 * this.s, seconds: 1.6 });
    t.ship.position.copy(t.dockPoint());
    t.shipPrev.copy(t.ship.position);
    this.hull = 100;
    this.p.score = Math.max(0, this.p.score - 100);
    this.g.showCard('Ship disabled', 'Towed back to the station', '-100 points. Back in the fight.', 'fail');
    this.radio('You took too many hits. Repairs done at the station. Get back out there.');
  }

  worldFell() {
    const o = this.obj;
    const name = o.title.replace(/^(Defend|Escort): /, '');
    this.g.showCard('The world fell', name, 'Only in the game: Claude\'s edit is fine', 'fail');
    this.radio(`We lost ${name} to the ${this.foe()}. Regroup.`);
    this.patrol();
  }

  checkObjective(now) {
    const o = this.obj;
    if (!o) return;
    const ship = this.t.ship.position;
    if ((o.type === 'recon' || o.type === 'home') && o.target && ship.distanceTo(o.target()) < o.radius()) {
      if (o.type === 'recon') {
        this.g.showCard('Intel secured', nameOf(o.rec.id), '+100 points', 'ok');
        this.g.award(15, 'intel', o.rec.world);
        this.p.score += 100;
        this.radio('Intel secured. Good work.');
      } else {
        this.g.showCard('Mission complete', this.route?.finished ? 'Route flown: start, Front, home' : 'Docked at the station', `${this.p.score} points · ${this.kills} kills`, 'ok');
        this.g.award(30, 'home');
        this.radio('Welcome home, pilot.');
      }
      this.patrol();
    } else if (o.type === 'recon' && now > o.until) {
      this.radio('The scan is over. Intel lost.');
      this.patrol();
    }
  }

  /** A ring on the objective, and an arrow at the screen edge when it is off screen. */
  drawGuide() {
    const o = this.obj;
    const stop = this.route?.next();
    const target = o?.target?.() || stop?.pos;
    const hot = o?.type === 'boss' || o?.type === 'defend' || o?.type === 'hold' || (!o?.target && stop?.kind === 'end');
    if (!target) { this.marker.material.opacity = 0; this.arrow.hidden = true; return; }
    this.marker.position.copy(target);
    this.marker.scale.setScalar((o?.radius ? o.radius() : 10 * this.s) * 2);
    this.marker.material.opacity = 0.35 + 0.25 * Math.sin(this.t.engine.now * 4);
    this.marker.material.color.copy(hot ? RED : GOLD);
    const p = target.clone().project(this.t.engine.camera);
    const behind = p.z > 1;
    let x = behind ? -p.x : p.x; let y = behind ? -p.y : p.y;
    const on = !behind && Math.abs(x) < 0.92 && Math.abs(y) < 0.88;
    if (!on) { const k = 0.9 / Math.max(Math.abs(x), Math.abs(y) / 0.95, 1e-3); x *= k; y *= k; }
    const w = this.t.engine.container.clientWidth; const h = this.t.engine.container.clientHeight;
    this.arrow.hidden = false;
    this.arrow.classList.toggle('edge', !on);
    this.arrow.classList.toggle('hot', hot);
    this.arrow.style.left = `${((x + 1) / 2) * w}px`;
    this.arrow.style.top = `${((1 - y) / 2) * h}px`;
    this.arrow.style.setProperty('--rot', `${Math.atan2(-y, x)}rad`);
    this.arrow.innerHTML = `<i></i><span>${Math.round(this.t.ship.position.distanceTo(target))}</span>`;
  }

  renderPanel() {
    const o = this.obj;
    if (!o) { this.panel.hidden = true; return; }
    this.panel.hidden = false;
    let bar = '';
    if (o.type === 'defend') bar = `<div class="op-bar"><i style="width:${o.integrity}%"></i></div><small>World integrity ${o.integrity}% · ${this.enemies.filter((e) => e.owner === o).length} ${esc(this.foe())} left</small>`;
    if (o.type === 'boss' && this.bossEnemy && !this.bossEnemy.dead) bar = `<div class="op-bar boss"><i style="width:${Math.round((this.bossEnemy.hp / this.bossEnemy.maxHp) * 100)}%"></i></div><small>Boss ${this.bossEnemy.hp}/${this.bossEnemy.maxHp}</small>`;
    if (o.type === 'recon') bar = `<small>${Math.max(0, Math.ceil(o.until - this.t.engine.now))}s left</small>`;
    this.panel.dataset.type = o.type;
    const route = this.route?.summary();
    this.panel.innerHTML = `<em>Objective</em><b>${esc(o.title)}</b><p>${esc(o.text)}</p>${bar}`
      + (route ? `<small class="op-route">${esc(route)}</small>` : '')
      + `<div class="op-ship"><span>Hull</span><div class="op-bar hull"><i style="width:${this.hull}%"></i></div><span>${this.p.score} pts</span></div>`;
  }

  dispose() {
    for (const e of this.enemies) { e.obj.removeFromParent(); e.glow.material.dispose(); }
    this.enemies = [];
    this.route?.dispose(); this.route = null;
    this.radar.dispose();
    this.marker.removeFromParent(); this.marker.material.dispose();
    this.geo.dispose(); this.mat.dispose(); this.bossMat.dispose();
    this.panel.remove(); this.arrow.remove();
  }
}
