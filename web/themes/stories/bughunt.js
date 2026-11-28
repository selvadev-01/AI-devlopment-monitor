// Bug Hunt: an alien infestation. Failing tests reveal nests on the worlds they point at (glowing
// veins, crawling creatures, pulsing nests); the ship sweeps worlds with its scanner (reads), burns
// nests and fortifies worlds with a cleansing beam (edits), and a passing run pops every nest:
// "All clear". Subagents are hunter drones. Built on the galaxy theme's primitives.
import * as THREE from 'three';
import { glowSprite, ringTexture, dotTexture, hash } from '../../fx.js';
import { quote, baseName, systemName } from '../story.js';

const CREATURES = 70;  // crawling bugs per infested world
const NESTS = 3;       // pulsing nests per infested world
const C = (hex) => new THREE.Color(hex);
const HUNT = {
  scan: C('#4dffb4'),    // motion-tracker green
  beam: C('#e6fbff'),    // cleansing beam
  burn: C('#ffb347'),    // fire on a burning nest
  nest: C('#ff3b2a'),    // the infestation
  halo: C('#5ef0d0'),    // a quarantined (cleansed) world
};

export class BugHuntStory {
  static id = 'bughunt';
  static title = 'Bug Hunt';
  static blurb = 'Alien infestation: failing tests reveal nests, edits burn them, a passing run pops them all.';

  constructor(theme) {
    this.t = theme;
    this.marks = new Map();   // planet id -> { nest group, creatures, halo } for this story
    this.infested = new Set(); // worlds with live nests at the last tick
    this.burned = new Set();   // infested worlds Claude has torched since the last test run
    this.popped = 0;           // nests popped by passing runs this session
  }

  // ------------------------------------------------------------------ lifecycle
  attach() {
    const t = this.t;
    // a darker, redder sky: something is out there
    this.prevSky = t.sky.material.color.clone();
    this.prevDisc = t.disc.material.uniforms.uBright.value;
    t.sky.material.color.set(0x8a7f88);
    t.disc.material.uniforms.uBright.value = this.prevDisc * 0.8;
    this.tick = 1;
  }

  detach() {
    const t = this.t;
    t.sky.material.color.copy(this.prevSky);
    t.disc.material.uniforms.uBright.value = this.prevDisc;
    for (const [id, m] of this.marks) this.dropMarks(id, m);
    this.marks.clear();
    for (const rec of t.records.values()) rec.mat.uniforms.uInfest.value = 0;
  }

  dropMarks(id, m) {
    for (const o of [m.nest, m.halo]) {
      if (!o) continue;
      o.removeFromParent();
      o.traverse((c) => { c.geometry?.dispose(); c.material?.dispose(); });
    }
  }

  // ------------------------------------------------------------------ beats
  onEvent(ev, meta, { scout, actor, rec }) {
    const t = this.t; const COL = t.COL;
    switch (ev.kind) {
      case 'prompt':
        if (scout) break;
        // hunt orders: a red radar pulse sweeps out from the ship
        t.ring(() => actor.position, HUNT.nest, 3, 120, 2.4, true);
        t.anim.add(0.5, () => {}, () => t.ring(() => actor.position, HUNT.scan, 3, 90, 2.2, true));
        t.flash(HUNT.nest);
        break;
      case 'read':
        if (!rec) break;
        t.boost(rec, HUNT.scan, 0.7, 2.4);
        t.anim.add(0.6, () => {}, () => {
          t.scanBeam(rec, HUNT.scan, 2.2, actor);
          t.ring(() => rec.world, HUNT.scan, rec.size * 1.5, rec.size * 5, 1.2, true); // tracker sweep over the surface
          if (this.infested.has(rec.id)) { t.boost(rec, HUNT.nest, 1, 3); t.burst(() => rec.world, HUNT.nest, { count: 60, reach: rec.size * 3, seconds: 1 }); }
        });
        break;
      case 'search':
        // motion tracker: two pings
        t.ring(() => actor.position, HUNT.scan, 3, scout ? 50 : 110, 2, true);
        t.anim.add(0.7, () => {}, () => t.ring(() => actor.position, HUNT.scan, 3, scout ? 40 : 80, 1.6, true));
        break;
      case 'edit':
      case 'create': {
        if (!rec) break;
        const nest = this.infested.has(rec.id);
        // the cleansing beam; on an infested world the nest burns
        t.anim.add(0.5, () => {}, () => {
          t.scanBeam(rec, HUNT.beam, 2, actor);
          t.boost(rec, nest ? HUNT.burn : HUNT.halo, 1, 3);
          t.burst(() => rec.world, nest ? HUNT.burn : HUNT.halo, { count: nest ? 220 : 90, reach: rec.size * (nest ? 4 : 2.6), seconds: nest ? 1.8 : 1.2 });
        });
        if (nest) { this.burned.add(rec.id); if (!scout || t.engine.follow === scout.key) t.shake = Math.max(t.shake, 0.3); }
        if (ev.kind === 'create') t.accretion(rec, HUNT.halo);
        // the shockwave seals the worlds that depend on it
        (meta.dependents || []).slice(0, 10).forEach((dep, i) => {
          const d = t.records.get(dep);
          if (d) t.hyperlane(rec, d, HUNT.halo, 0.5 + i * 0.12);
        });
        break;
      }
      case 'bash':
        t.flash(ev.isTest ? HUNT.scan : COL.bash, actor); // arming / bio-scan
        break;
      case 'bash_result':
        if (!ev.ok) {
          t.flash(COL.fail, actor);
          t.shipStorm(actor, 1.2, 0.4);
          if (!scout || t.engine.follow === scout.key) t.shake = Math.max(t.shake, 0.35);
        }
        break;
      case 'test_result':
        if (ev.ok) this.allClear();
        else this.erupt(meta.failing || []);
        break;
      case 'idle':
        // perimeter patrol: a slow tracker sweep around the ship
        t.anim.add(1.5, () => {}, () => t.ring(() => t.ship.position, HUNT.scan, 4, 70, 3, true));
        break;
      default:
        break;
    }
  }

  /** Tests failed: nests erupt on the failing worlds, the fleet takes hits. */
  erupt(failing) {
    const t = this.t;
    this.burned.clear();
    t.shake = 1;
    t.log.alert('fail');
    failing.slice(0, 16).forEach((id, i) => {
      const rec = t.records.get(id);
      if (!rec) return;
      t.anim.add(0.25 + i * 0.12, () => {}, () => {
        t.burst(() => rec.world, HUNT.nest, { count: 260, reach: rec.size * 5, seconds: 2 });
        t.storm(rec, 3);
        t.boost(rec, HUNT.nest, 1, 5);
      });
    });
    t.fleet().forEach((ship, i) => t.anim.add(0.4 + 0.15 * i, () => {}, () => t.shipStorm(ship, i ? 2.6 : 3.4, 0.8)));
    this.tick = 1; // show the nests right away
  }

  /** Tests passed: every nest pops, the hunted worlds glow clean, a crane shot over them. */
  allClear() {
    const t = this.t;
    t.log.alert('ok');
    const recs = [...this.infested].map((id) => t.records.get(id)).filter(Boolean);
    this.popped += recs.length;
    recs.forEach((rec, i) => t.anim.add(0.2 + i * 0.18, () => {}, () => {
      t.burst(() => rec.world, HUNT.scan, { count: 240, reach: rec.size * 6, seconds: 1.8 });
      t.burst(() => rec.world, C('#ffffff'), { count: 60, reach: rec.size * 3, seconds: 0.9, size: 0.5 });
      t.boost(rec, HUNT.halo, 1, 3);
    }));
    const cleansed = [...t.model.modified.keys()].map((id) => t.records.get(id)).filter(Boolean);
    const view = [...recs, ...cleansed].slice(-30);
    if (view.length > 1) t.craneOver(view.map((r) => r.world));
    for (const ship of t.fleet()) { t.shield(ship, HUNT.scan, 1.6); t.barrelRoll(ship); }
    t.ring(() => t.ship.position, HUNT.scan, 3, 80, 2);
    this.burned.clear();
    this.tick = 1;
  }

  // ------------------------------------------------------------------ per frame: nests, creatures, halos
  update(dt, time) {
    const t = this.t;
    if ((this.tick += dt) > 0.5) {
      this.tick = 0;
      this.infested = new Set([...t.model.failing].filter((id) => t.records.has(id)));
      for (const rec of t.records.values()) {
        const want = {
          nest: this.infested.has(rec.id),
          halo: !this.infested.has(rec.id) && (t.model.modified.has(rec.id) || t.model.created.has(rec.id)),
        };
        let m = this.marks.get(rec.id);
        if (!m && !want.nest && !want.halo) continue;
        if (!m) { m = { infest: 0 }; this.marks.set(rec.id, m); }
        if (want.nest && !m.nest) this.addNest(rec, m);
        if (!want.nest && m.nest) { this.dropMarks(rec.id, { nest: m.nest }); m.nest = null; }
        if (want.halo && !m.halo) this.addHalo(rec, m);
        if (!want.halo && m.halo) { this.dropMarks(rec.id, { halo: m.halo }); m.halo = null; }
        m.want = want.nest ? (this.burned.has(rec.id) ? 0.4 : 1) : 0; // a burned nest smoulders until the tests confirm
        rec.visited = t.model.visited.has(rec.id);
      }
    }
    for (const [id, m] of this.marks) {
      const rec = t.records.get(id);
      if (!rec) continue;
      if (m.infest !== m.want) {
        m.infest += Math.sign(m.want - m.infest) * Math.min(Math.abs(m.want - m.infest), dt * 0.8);
        rec.mat.uniforms.uInfest.value = m.infest;
      }
      if (m.nest) this.crawl(m, dt, time);
      if (m.halo) {
        m.halo.material.opacity = 0.22 + 0.12 * Math.sin(time * 1.6 + hash(id) * 6);
        m.halo.material.rotation += dt * 0.2;
      }
    }
    for (const rec of t.records.values()) {
      if (rec.visited) rec.ring.material.opacity = Math.max(rec.ring.material.opacity, 0.15 * (0.25 + 0.75 * rec.sys.fk));
    }
  }

  /** Nests (pulsing red glows) and a swarm of bugs crawling over the surface, as children of the planet. */
  addNest(rec, m) {
    const g = new THREE.Group();
    const nests = [];
    for (let i = 0; i < NESTS; i++) {
      const s = glowSprite(HUNT.nest, 0.55, 0.9);
      const th = hash(rec.id + 'n' + i) * Math.PI * 2; const ph = Math.acos(2 * hash(rec.id + 'm' + i) - 1);
      s.position.setFromSphericalCoords(1.04, ph, th);
      s.userData.phase = i * 2.1;
      nests.push(s); g.add(s);
    }
    const seeds = Array.from({ length: CREATURES }, (_, i) => ({
      th: hash(rec.id + 'c' + i) * Math.PI * 2, ph: Math.acos(2 * hash(rec.id + 'd' + i) - 1),
      vth: (hash(rec.id + 'v' + i) - 0.5) * 1.2, vph: (hash(rec.id + 'w' + i) - 0.5) * 0.8,
    }));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(CREATURES * 3), 3));
    const mat = new THREE.PointsMaterial({ map: dotTexture(), color: C('#ff7a3d'), size: Math.max(0.18, rec.size * 0.13), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    const bugs = new THREE.Points(geo, mat);
    bugs.frustumCulled = false;
    g.add(bugs);
    rec.mesh.add(g);
    m.nest = g; m.nests = nests; m.bugs = bugs; m.seeds = seeds;
  }

  crawl(m, dt, time) {
    const a = m.bugs.geometry.attributes.position.array;
    const v = new THREE.Vector3();
    m.seeds.forEach((s, i) => {
      s.th += s.vth * dt; s.ph += s.vph * dt * Math.sin(time * 0.7 + i);
      s.ph = THREE.MathUtils.clamp(s.ph, 0.15, Math.PI - 0.15);
      v.setFromSphericalCoords(1.03, s.ph, s.th);
      a[i * 3] = v.x; a[i * 3 + 1] = v.y; a[i * 3 + 2] = v.z;
    });
    m.bugs.geometry.attributes.position.needsUpdate = true;
    for (const s of m.nests) {
      const p = 0.5 + 0.5 * Math.sin(time * 4 + s.userData.phase);
      s.material.opacity = (0.35 + 0.65 * p) * Math.max(0.3, m.infest);
      s.scale.setScalar(0.45 + p * 0.3);
    }
  }

  /** A cleansed world wears a slowly turning quarantine ring. */
  addHalo(rec, m) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(), color: HUNT.halo, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
    s.scale.setScalar(3.4);
    rec.mesh.add(s);
    m.halo = s;
  }

  // ------------------------------------------------------------------ hunter's log
  narrate(ev, meta, ctx) {
    const model = this.t.model;
    const sys = (file) => systemName(model, file);
    const name = baseName(ev.file);
    const nest = ev.file && this.infested.has(ev.file);
    if (ev.agent && ev.kind !== 'agent_start') {
      const who = ev.agentType || 'Hunter';
      if (ev.kind === 'read' && name) return [`Hunter drone ${who} sweeps ${name}${nest ? '. Contact!' : '.'}`, 'agent', true];
      if ((ev.kind === 'edit' || ev.kind === 'create') && name) return [`Hunter drone ${who} ${nest ? 'torches the nest on' : 'seals'} ${name}.`, 'agent', true];
      if (ev.kind === 'agent_stop') return [`Hunter drone ${who} returns to the mothership.`, 'agent', true];
      return null;
    }
    switch (ev.kind) {
      case 'session':
        return [`The hunt begins. ${model.nodes.size} worlds across ${model.modules.size} systems to sweep.`, 'plain'];
      case 'prompt':
        return [`New hunt orders: “${quote(ev.detail)}”`, 'plain'];
      case 'read':
        if (!name) return null;
        if (nest) return [`Contact! ${name} is crawling with bugs.`, 'fail'];
        return [ctx.warp ? `Jumping to ${sys(ev.file)}. Sweeping ${name} for movement.` : `Sweeping ${name} in ${sys(ev.file)}. Tracker quiet.`, 'read'];
      case 'search':
        return [`Motion tracker: ${quote(String(ev.detail || '').replace(/^(Grep|Glob)\s*/, ''), 70)}`, 'read'];
      case 'edit': {
        if (!name) return null;
        const d = ev.stats ? ` (+${ev.stats.added} −${ev.stats.removed})` : '';
        const n = meta.dependents?.length || 0;
        if (nest) return [`Burning the nest on ${name}${d}. Hold the line until the bio-scan confirms.`, 'edit'];
        return [`Fortifying ${name}${d}.${n ? ` ${n} neighbouring world${n > 1 ? 's' : ''} sealed.` : ''}`, 'edit'];
      }
      case 'create':
        return name ? [`Sentry beacon deployed in ${sys(ev.file)}: ${name}.`, 'create'] : null;
      case 'bash':
        return ev.isTest ? ['Bio-scan of the sector. Running the tests.', 'bash'] : [`Arming: ${quote(ev.detail, 70)}`, 'bash'];
      case 'bash_result':
        return ev.ok ? null : ['Weapon jam. The command failed.', 'fail'];
      case 'test_result': {
        if (ev.ok) {
          const n = this.infested.size;
          return [`All clear. ${quote(ev.detail, 60)}.${n ? ` ${n} nest${n > 1 ? 's' : ''} popped.` : ''} The sector is clean.`, 'ok'];
        }
        const k = meta.failing?.length || 0;
        return [`Infestation! ${quote(ev.detail, 60)}.${k ? ` Nests on ${k} world${k > 1 ? 's' : ''}.` : ''} All hands, burn them out.`, 'fail'];
      }
      case 'agent_start':
        return [`Hunter drone deployed: ${quote(ev.detail, 70)}.`, 'agent'];
      case 'idle': {
        const live = this.infested.size;
        const swept = model.visited.size; const sealed = model.modified.size;
        return [`${live ? `Perimeter holds, but nests remain on ${live} world${live > 1 ? 's' : ''}.` : 'Perimeter secure. No movement on the tracker.'} ${swept} swept, ${sealed} sealed${this.popped ? `, ${this.popped} nest${this.popped > 1 ? 's' : ''} popped` : ''}. Awaiting orders.`, live ? 'fail' : 'plain'];
      }
      default:
        return null;
    }
  }
}
