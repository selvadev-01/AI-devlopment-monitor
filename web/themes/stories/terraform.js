// Terraform: bringing a dead galaxy to life. Every world starts as barren grey rock; edits seed it
// with seas, green land, clouds and air (more lines, more life), life drifts to the worlds that
// depend on it, failing tests bring drought and dust storms, a passing run turns the seasons with
// auroras, and when Claude rests night falls over glowing cities. Built on the galaxy primitives.
import * as THREE from 'three';
import { glowSprite, ease } from '../../fx.js';
import { quote, baseName, systemName } from '../story.js';

const C = (hex) => new THREE.Color(hex);
const GAIA = {
  life: C('#5bea7a'),    // growth
  rain: C('#7fd8ff'),    // the terraforming beam / rain
  seed: C('#c8ff8a'),
  dust: C('#d9a066'),    // drought, dust storms
  aurora: C('#7dffb8'),
  aurora2: C('#b98cff'),
};
const SEEDED = 0.22;   // life drifted in from a changed world this one depends on
const SAMPLED = 0.06;  // a world Claude only took samples from

export class TerraformStory {
  static id = 'terraform';
  static title = 'Terraform';
  static blurb = 'A dead galaxy comes alive: edits seed seas and green land, droughts on failing worlds, seasons on a pass.';

  constructor(theme) {
    this.t = theme;
    this.life = new Map(); // planet id -> { now, want }
    this.night = 0;        // 0 day .. 1 night (Claude idle): city lights on the living worlds
    this.nightWant = 0;
  }

  // ------------------------------------------------------------------ lifecycle
  attach() {
    this.prevSky = this.t.sky.material.color.clone();
    this.barren = 0; // fades the whole galaxy to rock over a second
    this.tick = 1;
  }

  detach() {
    const t = this.t;
    t.sky.material.color.copy(this.prevSky);
    for (const rec of t.records.values()) {
      const u = rec.mat.uniforms;
      u.uBarren.value = 0; u.uLife.value = 0; u.uCity.value = 0;
    }
  }

  /** How alive a world is (0 barren .. 1 thriving), from what Claude did to it. */
  lifeOf(id, seeded) {
    const m = this.t.model;
    let l = 0;
    const mod = m.modified.get(id);
    if (mod) l = 0.45 + Math.min(0.55, Math.log2(1 + mod.added + mod.removed) / 9);
    if (m.created.has(id)) l = 1;
    if (seeded.has(id)) l = Math.max(l, SEEDED);
    if (m.visited.has(id)) l = Math.max(l, SAMPLED);
    if (m.failing.has(id)) l *= 0.3; // drought
    return l;
  }

  // ------------------------------------------------------------------ beats
  onEvent(ev, meta, { scout, actor, rec }) {
    const t = this.t; const COL = t.COL;
    const ridden = !scout || t.engine.follow === scout.key;
    if (!ev.agent && ev.kind !== 'idle') this.nightWant = 0; // Claude is at work: day again
    switch (ev.kind) {
      case 'prompt':
        if (scout) break;
        t.ring(() => actor.position, GAIA.life, 3, 110, 2.4, true);
        t.flash(GAIA.life);
        break;
      case 'read':
        if (!rec) break;
        // a sample probe drops to the surface and back
        t.boost(rec, GAIA.dust, 0.5, 2);
        this.probe(actor, rec);
        break;
      case 'search':
        t.ring(() => actor.position, GAIA.rain, 3, scout ? 50 : 100, 2, true);
        break;
      case 'edit': {
        if (!rec) break;
        // the terraforming beam: rain and green spreading
        t.anim.add(0.4, () => {}, () => {
          t.scanBeam(rec, GAIA.rain, 2.4, actor);
          t.burst(() => rec.world, GAIA.rain, { count: 120, reach: rec.size * 2.4, seconds: 1.6, size: 0.25 });
        });
        t.anim.add(1.2, () => {}, () => { t.burst(() => rec.world, GAIA.life, { count: 90, reach: rec.size * 2, seconds: 1.4 }); t.boost(rec, GAIA.life, 0.9, 3); });
        // seeds drift on to the worlds that depend on it
        (meta.dependents || []).slice(0, 12).forEach((dep, i) => {
          const d = t.records.get(dep);
          if (d) t.hyperlane(rec, d, GAIA.seed, 0.6 + i * 0.12);
        });
        this.tick = 1;
        break;
      }
      case 'create':
        if (!rec) break;
        this.seedPod(actor, rec);
        this.tick = 1;
        break;
      case 'bash':
        t.flash(ev.isTest ? GAIA.aurora : GAIA.rain, actor); // the weather machine
        break;
      case 'bash_result':
        if (!ev.ok) {
          t.flash(COL.fail, actor);
          t.shipStorm(actor, 1.2, 0.4);
          if (ridden) t.shake = Math.max(t.shake, 0.35);
        }
        break;
      case 'test_result':
        if (ev.ok) this.seasons();
        else this.drought(meta.failing || []);
        break;
      case 'idle':
        this.nightWant = 1; // night falls; the cities light up
        break;
      default:
        break;
    }
  }

  /** A sample probe: a light drops from the ship to the surface and back up. */
  probe(actor, rec) {
    const t = this.t;
    const p = glowSprite(GAIA.dust, 1.2, 0);
    t.root.add(p);
    const from = new THREE.Vector3();
    t.anim.add(2.2, (k) => {
      from.copy(actor.position);
      const go = k < 0.4 ? ease.inOutCubic(k / 0.4) : k > 0.65 ? 1 - ease.inOutCubic((k - 0.65) / 0.35) : 1;
      p.position.lerpVectors(from, rec.world, go * 0.92);
      p.material.opacity = Math.min(1, k * 8) * Math.min(1, (1 - k) * 8);
      p.scale.setScalar(1.2 * Math.max(1, actor.scale.x * 0.6));
    }, () => { p.removeFromParent(); p.material.dispose(); });
    t.anim.add(0.95, () => {}, () => t.ring(() => rec.world, GAIA.dust, rec.size * 1.2, rec.size * 3.5, 1.1, true));
  }

  /** A new world: a seed pod falls from the ship, the world blooms. */
  seedPod(actor, rec) {
    const t = this.t;
    const pod = glowSprite(GAIA.seed, 1.6, 0);
    t.root.add(pod);
    const from = actor.position.clone();
    t.anim.add(1.3, (k) => {
      pod.position.lerpVectors(from, rec.world, ease.inOutCubic(k));
      pod.material.opacity = Math.min(1, k * 6);
    }, () => {
      pod.removeFromParent(); pod.material.dispose();
      t.accretion(rec, GAIA.life);
      t.burst(() => rec.world, GAIA.seed, { count: 160, reach: rec.size * 4, seconds: 1.8 });
      t.boost(rec, GAIA.life, 1, 4);
    });
  }

  /** Tests failed: drought and dust storms over the failing worlds; their life withers. */
  drought(failing) {
    const t = this.t;
    t.shake = 0.8;
    t.log.alert('fail');
    failing.slice(0, 16).forEach((id, i) => {
      const rec = t.records.get(id);
      if (!rec) return;
      t.anim.add(0.2 + i * 0.12, () => {}, () => {
        t.storm(rec, 4, GAIA.dust, '#ffd2a0');
        t.burst(() => rec.world, GAIA.dust, { count: 200, reach: rec.size * 4, seconds: 2.4 });
        t.boost(rec, GAIA.dust, 1, 4);
      });
    });
    t.fleet().forEach((ship, i) => t.anim.add(0.5 + 0.15 * i, () => {}, () => t.shipStorm(ship, i ? 2 : 2.6, 0.5)));
    this.tick = 1;
  }

  /** Tests passed: the seasons turn. Auroras over every living world, a bloom, a crane shot. */
  seasons() {
    const t = this.t;
    t.log.alert('ok');
    const living = [...this.life].filter(([, l]) => l.want > 0.4).map(([id]) => t.records.get(id)).filter(Boolean).slice(-30);
    living.forEach((rec, i) => t.anim.add(0.15 * i, () => {}, () => {
      this.aurora(rec);
      t.burst(() => rec.world, i % 2 ? GAIA.life : GAIA.seed, { count: 110, reach: rec.size * 3.5, seconds: 1.8 });
    }));
    if (living.length > 1) t.craneOver(living.map((r) => r.world));
    for (const ship of t.fleet()) { t.shield(ship, GAIA.life, 1.6); t.barrelRoll(ship); }
    t.ring(() => t.ship.position, GAIA.life, 3, 80, 2);
  }

  /** Aurora: two glowing bands circling the poles of a world for a few seconds. */
  aurora(rec) {
    const t = this.t;
    const bands = [GAIA.aurora, GAIA.aurora2].map((col, i) => {
      const m = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.06, 8, 64), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.rotation.x = Math.PI / 2;
      m.position.y = i ? -0.78 : 0.78;
      rec.mesh.add(m);
      return m;
    });
    t.anim.add(7, (k) => {
      const fade = Math.min(1, k * 4) * Math.min(1, (1 - k) * 3);
      bands.forEach((b, i) => {
        b.material.opacity = fade * (0.55 + 0.35 * Math.sin(k * 30 + i * 2));
        b.scale.setScalar(1 + 0.08 * Math.sin(k * 12 + i));
      });
    }, () => bands.forEach((b) => { b.removeFromParent(); b.geometry.dispose(); b.material.dispose(); }));
  }

  // ------------------------------------------------------------------ per frame: life, cities, night
  update(dt) {
    const t = this.t;
    this.barren = Math.min(1, this.barren + dt);
    if ((this.tick += dt) > 0.5) {
      this.tick = 0;
      const seeded = new Set();
      for (const id of [...t.model.modified.keys(), ...t.model.created]) for (const d of t.model.dependentsOf(id)) seeded.add(d);
      for (const rec of t.records.values()) {
        const want = this.lifeOf(rec.id, seeded);
        let l = this.life.get(rec.id);
        if (!l) { if (!want) continue; l = { now: 0, want }; this.life.set(rec.id, l); }
        l.want = want;
        rec.visited = t.model.visited.has(rec.id);
      }
    }
    this.night += Math.sign(this.nightWant - this.night) * Math.min(Math.abs(this.nightWant - this.night), dt * 0.3);
    // the sky dims a little at night
    t.sky.material.color.copy(this.prevSky).multiplyScalar(1 - this.night * 0.35);
    for (const rec of t.records.values()) {
      const u = rec.mat.uniforms;
      u.uBarren.value = this.barren;
      const l = this.life.get(rec.id);
      if (!l) { u.uLife.value = 0; u.uCity.value = 0; continue; }
      if (l.now !== l.want) l.now += Math.sign(l.want - l.now) * Math.min(Math.abs(l.want - l.now), dt * 0.25); // life spreads slowly
      u.uLife.value = l.now;
      // thriving worlds grow cities; at night every living world glows
      u.uCity.value = Math.max(THREE.MathUtils.smoothstep(l.now, 0.75, 1) * 0.6, this.night * THREE.MathUtils.smoothstep(l.now, 0.35, 0.7));
      if (rec.visited) rec.ring.material.opacity = Math.max(rec.ring.material.opacity, 0.13 * (0.25 + 0.75 * rec.sys.fk));
    }
  }

  // ------------------------------------------------------------------ the gardener's log
  narrate(ev, meta, ctx) {
    const model = this.t.model;
    const sys = (file) => systemName(model, file);
    const name = baseName(ev.file);
    if (ev.agent && ev.kind !== 'agent_start') {
      const who = ev.agentType || 'Gardener';
      if (ev.kind === 'read' && name) return [`Gardener drone ${who} samples ${name}.`, 'agent', true];
      if ((ev.kind === 'edit' || ev.kind === 'create') && name) return [`Gardener drone ${who} plants life on ${name}.`, 'agent', true];
      if (ev.kind === 'agent_stop') return [`Gardener drone ${who} returns to the ark.`, 'agent', true];
      return null;
    }
    switch (ev.kind) {
      case 'session':
        return [`A dead galaxy: ${model.nodes.size} barren worlds in ${model.modules.size} systems. Let's bring them to life.`, 'plain'];
      case 'prompt':
        return [`New terraforming brief: “${quote(ev.detail)}”`, 'plain'];
      case 'read': {
        if (!name) return null;
        const l = this.life.get(ev.file)?.want || 0;
        const state = l > 0.4 ? 'life is thriving' : l > SAMPLED ? 'the first green is taking hold' : 'still barren rock';
        return [ctx.warp ? `Landing in ${sys(ev.file)}. Soil samples from ${name}: ${state}.` : `Soil samples from ${name}: ${state}.`, 'read'];
      }
      case 'search':
        return [`Orbital survey: ${quote(String(ev.detail || '').replace(/^(Grep|Glob)\s*/, ''), 70)}`, 'read'];
      case 'edit': {
        if (!name) return null;
        const d = ev.stats ? ` (+${ev.stats.added} −${ev.stats.removed})` : '';
        const n = meta.dependents?.length || 0;
        const pct = Math.round(100 * this.lifeOf(ev.file, new Set()));
        return [`Terraforming ${name}${d}: seas and green land, ${pct}% alive.${n ? ` Seeds drift to ${n} neighbouring world${n > 1 ? 's' : ''}.` : ''}`, 'edit'];
      }
      case 'create':
        return name ? [`A seed pod lands in ${sys(ev.file)}: ${name} blooms.`, 'create'] : null;
      case 'bash':
        return ev.isTest ? ['Running the climate simulation (the tests).', 'bash'] : [`Weather control: ${quote(ev.detail, 70)}`, 'bash'];
      case 'bash_result':
        return ev.ok ? null : ['The reactor sputters. The command failed.', 'fail'];
      case 'test_result': {
        const alive = [...this.life.values()].filter((l) => l.want > 0.4).length;
        if (ev.ok) return [`The seasons turn. ${quote(ev.detail, 60)}. ${alive} world${alive === 1 ? '' : 's'} alive, auroras over the colonies.`, 'ok'];
        const k = meta.failing?.length || 0;
        return [`Climate collapse! ${quote(ev.detail, 60)}.${k ? ` Drought and dust storms over ${k} world${k > 1 ? 's' : ''}.` : ''}`, 'fail'];
      }
      case 'agent_start':
        return [`Gardener drone sent out: ${quote(ev.detail, 70)}.`, 'agent'];
      case 'idle': {
        const alive = [...this.life.values()].filter((l) => l.want > 0.4).length;
        const seeded = [...this.life.values()].filter((l) => l.want > SAMPLED && l.want <= 0.4).length;
        return [`Night falls. ${alive} world${alive === 1 ? '' : 's'} alive, ${seeded} seeded; their cities glow. Awaiting orders.`, 'plain'];
      }
      default:
        return null;
    }
  }
}
