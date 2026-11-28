// Armada: a space war. Claude commands the flagship (frigates in formation, gun turrets); every
// subagent leads a fighter squadron. Reads send recon drones, edits build orbital defences, failing
// tests bring an enemy fleet that besieges the failing worlds, edits on a besieged world counter-
// attack, and a passing run destroys the enemy: victory parade. Built on the galaxy theme's primitives.
import * as THREE from 'three';
import { glowSprite, dotTexture, hash, disposeTree } from '../../fx.js';
import { quote, baseName, systemName } from '../story.js';

const C = (hex) => new THREE.Color(hex);
const WAR = {
  amber: C('#ffb347'),   // our fleet: lasers, platforms, recon
  gold: C('#ffd27a'),
  enemy: C('#ff3b3b'),   // enemy ships and their fire
  shield: C('#ffcf73'),
  steel: C('#8fb6ff'),
};
const ENEMIES = 8;        // enemy ships besieging a failing world
const ENEMIES_HIT = 3;    // left after Claude counter-attacks (until the tests confirm)

export class ArmadaStory {
  static id = 'armada';
  static title = 'Armada';
  static blurb = 'Space war: recon drones, orbital defences, enemy sieges on failing worlds, victory parade.';

  constructor(theme) {
    this.t = theme;
    this.marks = new Map();    // planet id -> { fort, siege }
    this.besieged = new Set(); // failing worlds at the last tick
    this.hit = new Set();      // besieged worlds Claude has counter-attacked since the last test run
    this.kills = 0;
    this.skins = [];           // objects added to ships (frigates, turrets, fighters)
  }

  // ------------------------------------------------------------------ lifecycle
  attach() {
    const t = this.t;
    this.prevSky = t.sky.material.color.clone();
    this.prevDisc = t.disc.material.uniforms.uBright.value;
    t.sky.material.color.set(0x8c96ad);           // steel-blue war sky
    t.disc.material.uniforms.uBright.value = this.prevDisc * 0.85;
    this.enemyGeo = new THREE.ConeGeometry(0.32, 1.15, 4);
    this.enemyGeo.rotateX(Math.PI / 2);          // nose along +z, like our ships
    this.enemyMat = new THREE.MeshStandardMaterial({ color: 0x3a0d10, emissive: 0xb01818, emissiveIntensity: 0.9, metalness: 0.5, roughness: 0.4 });
    this.platGeo = new THREE.BoxGeometry(0.22, 0.12, 0.22);
    this.platMat = new THREE.MeshStandardMaterial({ color: 0x4a4f5a, emissive: 0xffa53a, emissiveIntensity: 0.6, metalness: 0.6, roughness: 0.4 });
    this.skinFlagship();
    this.tick = 1;
    this.fire = 0;
  }

  detach() {
    const t = this.t;
    t.sky.material.color.copy(this.prevSky);
    t.disc.material.uniforms.uBright.value = this.prevDisc;
    for (const m of this.marks.values()) { this.dropFort(m); this.dropSiege(m); }
    this.marks.clear();
    for (const o of this.skins) { o.removeFromParent(); disposeTree(o); }
    this.skins = [];
    for (const s of [...t.scouts.map.values(), ...t.scouts.dying]) s.armada = false;
    this.enemyGeo.dispose(); this.enemyMat.dispose(); this.platGeo.dispose(); this.platMat.dispose();
  }

  // ------------------------------------------------------------------ ship skins
  /** The flagship: two gun turrets on the hull and two frigates flying in formation. */
  skinFlagship() {
    const t = this.t;
    const ship = t.ship;
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2f38, metalness: 0.7, roughness: 0.35 });
    for (const side of [-1, 1]) {
      const turret = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.14, 10), dark);
      const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 6), dark);
      gun.rotation.x = Math.PI / 2; gun.position.set(0, 0.06, 0.3);
      const tip = glowSprite(WAR.amber, 0.25, 0.9); tip.position.set(0, 0.06, 0.62);
      turret.add(base, gun, tip);
      turret.position.set(side * 0.32, 0.5, side > 0 ? -0.2 : 0.35);
      ship.userData.body.add(turret);
      this.skins.push(turret);
      const frigate = t.makeShip(WAR.amber, 0.45);
      frigate.position.set(side * 3.1, -0.35, -2.6);
      ship.add(frigate);
      this.skins.push(frigate);
    }
  }

  /** A squadron: the subagent's ship leads, two fighters in its colour fly a V behind it. */
  skinEscort(s) {
    s.armada = true;
    for (const side of [-1, 1]) {
      const f = this.t.makeShip(s.color, 0.38);
      f.position.set(side * 1.9, -0.15, -1.7);
      s.obj.add(f);
      this.skins.push(f);
    }
  }

  // ------------------------------------------------------------------ weapons
  /** A laser bolt between two moving points, with a flash where it hits. */
  laser(from, to, color, seconds = 0.35) {
    const t = this.t;
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    const hit = glowSprite(color, 2, 1);
    t.root.add(line, hit);
    t.anim.add(seconds, (k) => {
      const a = from(); const b = to();
      geo.attributes.position.array.set([a.x, a.y, a.z, b.x, b.y, b.z], 0);
      geo.attributes.position.needsUpdate = true;
      mat.opacity = 1 - k;
      hit.position.copy(b);
      hit.scale.setScalar(2 * (1 - k) * Math.max(1, t.shipScaleNow * 0.5));
      hit.material.opacity = 1 - k;
    }, () => { line.removeFromParent(); geo.dispose(); mat.dispose(); hit.removeFromParent(); hit.material.dispose(); });
  }

  /** Broadside: a volley of bolts out of a ship's nose. */
  broadside(ship, color = WAR.amber, shots = 6) {
    const fwd = new THREE.Vector3(); const p = new THREE.Vector3();
    for (let i = 0; i < shots; i++) {
      this.t.anim.add(i * 0.08, () => {}, () => {
        fwd.set((Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.15, 1).applyQuaternion(ship.quaternion).normalize();
        const end = ship.position.clone().addScaledVector(fwd, 40 * ship.scale.x);
        this.laser(() => p.copy(ship.position), () => end, color, 0.45);
      });
    }
  }

  /** Recon drone: a light flies from the ship to the world, scans it and comes back. */
  recon(actor, rec) {
    const t = this.t;
    const drone = glowSprite(WAR.amber, 1.4, 0);
    t.root.add(drone);
    const home = new THREE.Vector3();
    t.anim.add(2.6, (k) => {
      home.copy(actor.position);
      const go = k < 0.35 ? k / 0.35 : k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
      drone.position.lerpVectors(home, rec.world, go);
      drone.position.y += rec.size * 1.6 * go;
      drone.material.opacity = Math.min(1, k * 8) * Math.min(1, (1 - k) * 8);
      drone.scale.setScalar(1.4 * Math.max(1, actor.scale.x * 0.6));
    }, () => { drone.removeFromParent(); drone.material.dispose(); });
    t.anim.add(0.9, () => {}, () => t.ring(() => rec.world, WAR.amber, rec.size * 1.4, rec.size * 4.5, 1.2, true));
  }

  // ------------------------------------------------------------------ beats
  onEvent(ev, meta, { scout, actor, rec }) {
    const t = this.t; const COL = t.COL;
    const ridden = !scout || t.engine.follow === scout.key;
    switch (ev.kind) {
      case 'prompt':
        if (scout) break;
        // battle orders: the fleet sounds battle stations
        t.ring(() => actor.position, WAR.amber, 3, 110, 2.2, true);
        t.flash(WAR.amber);
        t.shield(actor, WAR.shield, 1.2);
        break;
      case 'read':
        if (!rec) break;
        t.boost(rec, WAR.amber, 0.6, 2.4);
        this.recon(actor, rec);
        break;
      case 'search':
        t.ring(() => actor.position, WAR.steel, 3, scout ? 50 : 100, 2, true);
        break;
      case 'edit':
      case 'create': {
        if (!rec) break;
        const sieged = this.besieged.has(rec.id);
        if (sieged) { // counter-attack: bolts into the enemy ships over this world
          this.hit.add(rec.id);
          const m = this.marks.get(rec.id);
          const targets = m?.siege ? m.siege.ships.slice(0, 6) : [];
          targets.forEach((e, i) => t.anim.add(0.15 * i, () => {}, () => this.laser(() => actor.position, () => e.world, WAR.amber, 0.4)));
          if (ridden) t.shake = Math.max(t.shake, 0.35);
        } else { // construction beams build the defences
          for (let i = 0; i < 3; i++) t.anim.add(0.25 * i, () => {}, () => this.laser(() => actor.position, () => rec.world, WAR.gold, 0.5));
        }
        t.boost(rec, sieged ? WAR.amber : WAR.gold, 1, 3);
        t.anim.add(0.6, () => {}, () => t.burst(() => rec.world, WAR.gold, { count: 90, reach: rec.size * 2.6, seconds: 1.1 }));
        if (ev.kind === 'create') t.accretion(rec, WAR.gold);
        // supply lines to the worlds that depend on it
        (meta.dependents || []).slice(0, 10).forEach((dep, i) => {
          const d = t.records.get(dep);
          if (d) t.hyperlane(rec, d, WAR.amber, 0.5 + i * 0.12);
        });
        break;
      }
      case 'bash':
        if (ev.isTest) t.ring(() => actor.position, WAR.enemy, 3, 70, 1.6, true); // war games
        else this.broadside(actor, scout ? scout.color : WAR.amber, scout ? 3 : 6);
        break;
      case 'bash_result':
        if (!ev.ok) {
          t.flash(COL.fail, actor);
          t.shipStorm(actor, 1.2, 0.45);
          t.burst(() => actor.position, WAR.amber, { count: 60, reach: 4 * actor.scale.x, seconds: 0.8 });
          if (ridden) t.shake = Math.max(t.shake, 0.4);
        }
        break;
      case 'test_result':
        if (ev.ok) this.victory();
        else this.invasion(meta.failing || []);
        break;
      case 'idle':
        // fleet at anchor: a slow sensor sweep
        t.anim.add(1.5, () => {}, () => t.ring(() => t.ship.position, WAR.steel, 4, 60, 3, true));
        break;
      default:
        break;
    }
  }

  /** Tests failed: an enemy fleet drops out of hyperspace over the failing worlds. */
  invasion(failing) {
    const t = this.t;
    this.hit.clear();
    t.shake = 1;
    t.log.alert('fail');
    failing.slice(0, 16).forEach((id, i) => {
      const rec = t.records.get(id);
      if (!rec) return;
      t.anim.add(0.2 + i * 0.12, () => {}, () => {
        t.ring(() => rec.world, WAR.enemy, rec.size * 2, rec.size * 14, 1.4);
        t.boost(rec, WAR.enemy, 1, 5);
      });
    });
    t.fleet().forEach((ship, i) => t.anim.add(0.6 + 0.15 * i, () => {}, () => t.shipStorm(ship, i ? 2.4 : 3.2, 0.7)));
    this.tick = 1; // the sieges appear right away
  }

  /** Tests passed: every enemy ship explodes, the fleet parades over the defended worlds. */
  victory() {
    const t = this.t;
    t.log.alert('ok');
    let n = 0;
    for (const m of this.marks.values()) {
      if (!m.siege) continue;
      for (const e of m.siege.ships) {
        const w = e.world.clone();
        t.anim.add(0.1 + n * 0.07, () => {}, () => {
          this.laser(() => t.ship.position, () => w, WAR.amber, 0.3);
          t.burst(() => w, WAR.amber, { count: 120, reach: 5, seconds: 1.3 });
          t.burst(() => w, C('#ffffff'), { count: 30, reach: 2, seconds: 0.6, size: 0.5 });
        });
        n++;
      }
    }
    this.kills += n;
    const forts = [...t.model.modified.keys()].map((id) => t.records.get(id)).filter(Boolean).slice(-30);
    forts.forEach((rec, i) => t.anim.add(1 + i * 0.15, () => {}, () => t.burst(() => rec.world, i % 2 ? WAR.gold : WAR.steel, { count: 100, reach: rec.size * 5, seconds: 1.6 })));
    if (forts.length > 1) t.craneOver(forts.map((r) => r.world));
    for (const ship of t.fleet()) { t.shield(ship, WAR.gold, 1.6); t.barrelRoll(ship); }
    this.hit.clear();
    this.tick = 1;
  }

  // ------------------------------------------------------------------ per frame: forts, sieges, crossfire
  update(dt, time) {
    const t = this.t;
    for (const s of t.scouts.map.values()) if (!s.armada) this.skinEscort(s);
    if ((this.tick += dt) > 0.5) {
      this.tick = 0;
      this.besieged = new Set([...t.model.failing].filter((id) => t.records.has(id)));
      // forget the fighters of squadrons that have landed (their ships are gone from the scene)
      this.skins = this.skins.filter((o) => { let p = o; while (p && p !== t.root) p = p.parent; return p === t.root; });
      for (const rec of t.records.values()) {
        const sieged = this.besieged.has(rec.id);
        const mod = t.model.modified.get(rec.id);
        const fortified = Boolean(mod || t.model.created.has(rec.id));
        let m = this.marks.get(rec.id);
        if (!m && !sieged && !fortified) { rec.visited = t.model.visited.has(rec.id); continue; }
        if (!m) { m = {}; this.marks.set(rec.id, m); }
        const plats = fortified ? Math.min(4, 1 + Math.floor(Math.log2(1 + (mod ? mod.added + mod.removed : 8)) / 2)) : 0;
        this.setFort(rec, m, plats);
        this.setSiege(rec, m, sieged ? (this.hit.has(rec.id) ? ENEMIES_HIT : ENEMIES) : 0);
        rec.visited = t.model.visited.has(rec.id);
      }
    }
    // forts turn, sieges circle and fire, the fleet fires back
    this.fire += dt;
    const volley = this.fire > 0.45;
    if (volley) this.fire = 0;
    for (const [id, m] of this.marks) {
      const rec = t.records.get(id);
      if (!rec) continue;
      if (m.fort) {
        m.fort.dome.material.opacity = 0.05 + 0.04 * Math.sin(time * 1.4 + hash(id) * 6);
        for (const p of m.fort.plats) {
          const u = p.userData; u.a += dt * u.w;
          p.position.set(Math.cos(u.a) * u.r, Math.sin(u.a) * u.r * u.tilt, Math.sin(u.a) * u.r);
          p.lookAt(rec.world);
        }
      }
      if (m.siege) {
        const sg = m.siege;
        sg.group.position.copy(rec.world);
        sg.group.scale.setScalar(Math.max(rec.size, 1.4));
        for (const e of sg.ships) {
          e.a += dt * e.w;
          e.obj.position.set(Math.cos(e.a) * e.r, e.y + Math.sin(time * 1.3 + e.a) * 0.2, Math.sin(e.a) * e.r);
          e.obj.rotation.set(0, -e.a, 0); // nose along the orbit
          e.obj.getWorldPosition(e.world);
        }
        if (volley && sg.ships.length && Math.random() < 0.8) { // enemy fire on the world
          const e = sg.ships[Math.floor(Math.random() * sg.ships.length)];
          this.laser(() => e.world, () => rec.world, WAR.enemy, 0.3);
        }
        if (volley && sg.ships.length && Math.random() < 0.5) { // the closest of our ships fires back
          const ship = t.fleet().reduce((best, s) => (s.position.distanceTo(rec.world) < best.position.distanceTo(rec.world) ? s : best), t.ship);
          if (ship.position.distanceTo(rec.world) < 160 * Math.max(1, t.shipScaleNow * 0.3)) {
            const e = sg.ships[Math.floor(Math.random() * sg.ships.length)];
            this.laser(() => ship.position, () => e.world, WAR.amber, 0.3);
          }
        }
      }
    }
    for (const rec of t.records.values()) {
      if (rec.visited) rec.ring.material.opacity = Math.max(rec.ring.material.opacity, 0.15 * (0.25 + 0.75 * rec.sys.fk));
    }
  }

  /** Orbital defence platforms (count = n) and a faint shield dome, as children of the planet. */
  setFort(rec, m, n) {
    if (!n) { this.dropFort(m); return; }
    if (!m.fort) {
      const dome = new THREE.Mesh(new THREE.SphereGeometry(1.3, 24, 16), new THREE.MeshBasicMaterial({ color: WAR.shield, transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      rec.mesh.add(dome);
      m.fort = { dome, plats: [] };
    }
    const f = m.fort;
    while (f.plats.length < n) {
      const i = f.plats.length;
      const p = new THREE.Mesh(this.platGeo, this.platMat);
      const light = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTexture(), color: WAR.amber, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      light.scale.setScalar(0.22); light.position.y = 0.1;
      p.add(light);
      p.userData = { a: hash(rec.id + 'p' + i) * Math.PI * 2, r: 1.65 + i * 0.28, w: 0.6 + hash(rec.id + 'q' + i) * 0.5, tilt: (hash(rec.id + 't' + i) - 0.5) * 0.8 };
      rec.mesh.add(p);
      f.plats.push(p);
    }
    while (f.plats.length > n) { const p = f.plats.pop(); p.removeFromParent(); p.children[0].material.dispose(); }
  }

  dropFort(m) {
    if (!m.fort) return;
    m.fort.dome.removeFromParent(); m.fort.dome.geometry.dispose(); m.fort.dome.material.dispose();
    for (const p of m.fort.plats) { p.removeFromParent(); p.children[0].material.dispose(); }
    m.fort = null;
  }

  /** Enemy ships circling a world (count = n). Ships beyond n explode: the counter-attack. */
  setSiege(rec, m, n) {
    if (!n && !m.siege) return;
    if (!m.siege) {
      const group = new THREE.Group();
      group.position.copy(rec.world);
      this.t.root.add(group);
      m.siege = { group, ships: [] };
    }
    const sg = m.siege;
    while (sg.ships.length < n) {
      const i = sg.ships.length;
      const obj = new THREE.Mesh(this.enemyGeo, this.enemyMat);
      const glow = glowSprite(WAR.enemy, 0.9, 0.9); glow.position.z = -0.6;
      obj.add(glow);
      obj.scale.setScalar(0.55);
      sg.group.add(obj);
      sg.ships.push({ obj, a: hash(rec.id + 'e' + i) * Math.PI * 2, r: 2.1 + hash(rec.id + 'r' + i) * 1.3, y: (hash(rec.id + 'y' + i) - 0.5) * 1.6, w: 0.5 + hash(rec.id + 'w' + i) * 0.6, world: new THREE.Vector3().copy(rec.world) });
    }
    while (sg.ships.length > n) {
      const e = sg.ships.pop();
      const w = e.world.clone();
      this.t.burst(() => w, WAR.amber, { count: 90, reach: 4, seconds: 1.1 }); // shot down
      e.obj.removeFromParent(); e.obj.children[0].material.dispose();
      this.kills++;
    }
    if (!n) { sg.group.removeFromParent(); m.siege = null; }
  }

  dropSiege(m) {
    if (!m.siege) return;
    for (const e of m.siege.ships) e.obj.children[0].material.dispose();
    m.siege.group.removeFromParent();
    m.siege = null;
  }

  // ------------------------------------------------------------------ war log
  narrate(ev, meta, ctx) {
    const model = this.t.model;
    const sys = (file) => systemName(model, file);
    const name = baseName(ev.file);
    const sieged = ev.file && this.besieged.has(ev.file);
    if (ev.agent && ev.kind !== 'agent_start') {
      const who = ev.agentType || 'Squadron';
      if (ev.kind === 'read' && name) return [`Squadron ${who} on recon over ${name}${sieged ? ': enemy contact!' : '.'}`, 'agent', true];
      if ((ev.kind === 'edit' || ev.kind === 'create') && name) return [`Squadron ${who} ${sieged ? 'strafes the enemy over' : 'fortifies'} ${name}.`, 'agent', true];
      if (ev.kind === 'agent_stop') return [`Squadron ${who} lands on the flagship.`, 'agent', true];
      return null;
    }
    switch (ev.kind) {
      case 'session':
        return [`Fleet assembled. ${model.nodes.size} worlds across ${model.modules.size} systems under our protection.`, 'plain'];
      case 'prompt':
        return [`Battle orders from the Admiralty: “${quote(ev.detail)}”`, 'plain'];
      case 'read':
        if (!name) return null;
        if (sieged) return [`Recon over ${name}: enemy squadron in orbit!`, 'fail'];
        return [ctx.warp ? `Fleet jumps to ${sys(ev.file)}. Recon drone over ${name}.` : `Recon drone over ${name} in ${sys(ev.file)}.`, 'read'];
      case 'search':
        return [`Sensor sweep: ${quote(String(ev.detail || '').replace(/^(Grep|Glob)\s*/, ''), 70)}`, 'read'];
      case 'edit': {
        if (!name) return null;
        const d = ev.stats ? ` (+${ev.stats.added} −${ev.stats.removed})` : '';
        const n = meta.dependents?.length || 0;
        if (sieged) return [`Counter-attack over ${name}${d}! Enemy fighters falling.`, 'edit'];
        return [`Fortifying ${name}${d}.${n ? ` Supply lines to ${n} neighbouring world${n > 1 ? 's' : ''}.` : ''}`, 'edit'];
      }
      case 'create':
        return name ? [`Outpost established in ${sys(ev.file)}: ${name}.`, 'create'] : null;
      case 'bash':
        return ev.isTest ? ['Battle stations. War games: running the tests.', 'bash'] : [`Broadside: ${quote(ev.detail, 70)}`, 'bash'];
      case 'bash_result':
        return ev.ok ? null : ['Hull breach. The command failed.', 'fail'];
      case 'test_result': {
        if (ev.ok) {
          const n = this.besieged.size;
          return [`Victory! ${quote(ev.detail, 60)}. The enemy fleet is destroyed${n ? `, ${n} siege${n > 1 ? 's' : ''} broken` : ''}. The armada salutes.`, 'ok'];
        }
        const k = meta.failing?.length || 0;
        return [`Enemy fleet sighted! ${quote(ev.detail, 60)}.${k ? ` ${k} world${k > 1 ? 's' : ''} under siege.` : ''} All ships, engage.`, 'fail'];
      }
      case 'agent_start':
        return [`Squadron launched: ${quote(ev.detail, 70)}.`, 'agent'];
      case 'idle': {
        const forts = model.modified.size + [...model.created].filter((id) => !model.modified.has(id)).length;
        const sieges = this.besieged.size;
        return [`Fleet at anchor. ${forts} world${forts === 1 ? '' : 's'} fortified, ${sieges ? `${sieges} still under siege` : 'no enemy in sight'}${this.kills ? `, ${this.kills} enemy ship${this.kills > 1 ? 's' : ''} destroyed` : ''}. Awaiting orders.`, sieges ? 'fail' : 'plain'];
      }
      default:
        return null;
    }
  }
}
