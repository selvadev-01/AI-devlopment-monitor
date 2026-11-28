// Weaver: a calm myth. Claude is a star-weaver at the loom of the sky. Reading a file wakes its
// star, editing weaves golden threads from it to the stars that depend on it, a new file is a star
// being born, failing tests cast an eclipse over their stars, and a passing run reveals the whole
// constellation. Slow camera, no shaking: an ambient story for a screen left running.
import * as THREE from 'three';
import { glowSprite, ringTexture, hash, ease } from '../../fx.js';
import { quote, baseName, systemName } from '../story.js';

const C = (hex) => new THREE.Color(hex);
const LOOM = {
  gold: C('#ffd98a'),
  pale: C('#fff1cf'),
  silver: C('#cfe0ff'),
  shadow: C('#8a5cff'),   // eclipse corona
  ember: C('#ff8a6a'),    // a thread touching an eclipsed star
};
const MAX_THREADS = 320;  // golden threads drawn at once

export class WeaverStory {
  static id = 'weaver';
  static title = 'Weaver';
  static blurb = 'A calm myth: reads wake stars, edits weave golden threads, an eclipse on failure, a constellation on a pass.';

  constructor(theme) {
    this.t = theme;
    this.stars = new Map();    // planet id -> { glow, eclipse, corona, lit (target), now }
    this.pairs = [];           // [fromId, toId] threads
    this.glow = 0;             // constellation reveal (0..1)
  }

  // ------------------------------------------------------------------ lifecycle
  attach() {
    const t = this.t;
    this.prevSky = t.sky.material.color.clone();
    this.prevDisc = t.disc.material.uniforms.uBright.value;
    this.prevSpin = t.engine.controls.autoRotateSpeed;
    t.sky.material.color.set(0x5f6890);                 // deep indigo night
    t.disc.material.uniforms.uBright.value = this.prevDisc * 0.6;
    t.engine.controls.autoRotateSpeed = 0.12;           // a slower drift
    t.shakeScale = 0;                                   // nothing shakes at the loom
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_THREADS * 6), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_THREADS * 6), 3));
    g.setDrawRange(0, 0);
    this.threads = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.threads.frustumCulled = false;
    t.root.add(this.threads);
    this.tick = 1;
  }

  detach() {
    const t = this.t;
    t.sky.material.color.copy(this.prevSky);
    t.disc.material.uniforms.uBright.value = this.prevDisc;
    t.engine.controls.autoRotateSpeed = this.prevSpin;
    t.shakeScale = 1;
    this.threads.removeFromParent(); this.threads.geometry.dispose(); this.threads.material.dispose();
    for (const s of this.stars.values()) this.dropStar(s);
    this.stars.clear();
  }

  dropStar(s) {
    for (const o of [s.glow, s.eclipse, s.corona]) {
      if (!o) continue;
      o.removeFromParent(); o.geometry?.dispose(); o.material.dispose();
    }
  }

  // ------------------------------------------------------------------ beats
  onEvent(ev, meta, { scout, actor, rec }) {
    const t = this.t;
    const tint = scout ? LOOM.silver : LOOM.gold; // apprentices weave in silver
    switch (ev.kind) {
      case 'prompt':
        if (scout) break;
        // a new pattern is asked of the loom: a slow golden ripple and a rising spark
        t.ring(() => actor.position, LOOM.gold, 3, 90, 3.2, true);
        this.rise(actor.position.clone(), LOOM.pale);
        break;
      case 'read':
        if (!rec) break;
        t.anim.add(0.5, () => {}, () => {
          t.scanBeam(rec, tint, 3, actor);
          t.boost(rec, LOOM.pale, 0.7, 3);
        });
        this.tick = 1;
        break;
      case 'search':
        t.ring(() => actor.position, LOOM.silver, 3, scout ? 40 : 80, 3, true);
        break;
      case 'edit':
        if (!rec) break;
        t.boost(rec, LOOM.gold, 0.9, 3);
        (meta.dependents || []).slice(0, 12).forEach((dep, i) => {
          const d = t.records.get(dep);
          if (d) t.hyperlane(rec, d, tint, 0.4 + i * 0.18);
        });
        t.anim.add(0.4, () => {}, () => t.ring(() => rec.world, tint, rec.size * 1.5, rec.size * 5, 2));
        this.tick = 1;
        break;
      case 'create':
        if (!rec) break;
        // a star is born
        t.accretion(rec, LOOM.gold, 3);
        t.anim.add(2.2, () => {}, () => { t.burst(() => rec.world, LOOM.pale, { count: 120, reach: rec.size * 3, seconds: 2.4, size: 0.3 }); t.boost(rec, LOOM.gold, 1, 4); });
        this.tick = 1;
        break;
      case 'bash':
        t.ring(() => actor.position, LOOM.silver, 2, scout ? 18 : 30, 1.8);
        break;
      case 'bash_result':
        if (!ev.ok) t.burst(() => actor.position, LOOM.ember, { count: 40, reach: 3 * actor.scale.x, seconds: 1.2 }); // a thread snaps
        break;
      case 'test_result':
        if (ev.ok) this.constellation();
        else this.eclipse(meta.failing || []);
        break;
      default:
        break;
    }
  }

  /** A spark that rises slowly from a point and fades: the loom answering. */
  rise(from, color) {
    const t = this.t;
    const s = glowSprite(color, 3, 0);
    t.root.add(s);
    t.anim.add(3, (k) => {
      s.position.copy(from).y += ease.outCubic(k) * 30;
      s.material.opacity = Math.sin(k * Math.PI);
    }, () => { s.removeFromParent(); s.material.dispose(); });
  }

  /** Tests failed: a slow shadow falls over the failing stars. */
  eclipse(failing) {
    const t = this.t;
    t.log.alert('fail');
    failing.slice(0, 16).forEach((id, i) => {
      const rec = t.records.get(id);
      if (!rec) return;
      t.anim.add(0.3 + i * 0.2, () => {}, () => {
        t.storm(rec, 5, LOOM.shadow, '#c9a8ff');
        t.ring(() => rec.world, LOOM.shadow, rec.size * 1.2, rec.size * 6, 3);
      });
    });
    this.tick = 1;
  }

  /** Tests passed: every thread blazes and the constellation is revealed from above. */
  constellation() {
    const t = this.t;
    t.log.alert('ok');
    t.anim.add(9, (k) => { this.glow = Math.sin(Math.min(1, k * 1.4) * Math.PI * 0.5) * Math.min(1, (1 - k) * 3); }, () => { this.glow = 0; });
    const woven = [...this.stars].filter(([, s]) => s.lit > 0.5).map(([id]) => t.records.get(id)).filter(Boolean).slice(-30);
    woven.forEach((rec, i) => t.anim.add(0.25 * i, () => {}, () => {
      t.burst(() => rec.world, i % 2 ? LOOM.gold : LOOM.pale, { count: 70, reach: rec.size * 3, seconds: 2.4, size: 0.3 });
      t.boost(rec, LOOM.gold, 1, 4);
    }));
    if (woven.length > 1) t.craneOver(woven.map((r) => r.world));
    for (const ship of t.fleet()) t.shield(ship, LOOM.gold, 2.4);
    t.ring(() => t.ship.position, LOOM.gold, 3, 100, 3.5, true);
  }

  // ------------------------------------------------------------------ per frame: stars, threads, eclipses
  update(dt, time) {
    const t = this.t;
    const m = t.model;
    if ((this.tick += dt) > 0.5) {
      this.tick = 0;
      for (const rec of t.records.values()) {
        const id = rec.id;
        const woven = m.modified.has(id) || m.created.has(id);
        const lit = woven ? 1 : m.visited.has(id) ? 0.55 : 0;
        const dark = m.failing.has(id);
        let s = this.stars.get(id);
        if (!s && !lit && !dark) continue;
        if (!s) { s = { now: 0 }; this.stars.set(id, s); }
        s.lit = lit;
        if (lit && !s.glow) {
          s.glow = glowSprite(LOOM.gold, 2.8, 0);
          rec.mesh.add(s.glow);
        }
        if (dark && !s.eclipse) {
          s.eclipse = new THREE.Mesh(new THREE.SphereGeometry(1.06, 32, 20), new THREE.MeshBasicMaterial({ color: 0x07060d, transparent: true, opacity: 0.8, depthWrite: false }));
          s.corona = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(), color: LOOM.shadow, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
          s.corona.scale.setScalar(2.7);
          rec.mesh.add(s.eclipse, s.corona);
        }
        if (!dark && s.eclipse) { this.dropStar({ eclipse: s.eclipse, corona: s.corona }); s.eclipse = null; s.corona = null; }
        s.dark = dark;
      }
      // threads: from every woven star to the stars that depend on it
      const pairs = [];
      for (const id of [...m.modified.keys(), ...m.created]) {
        if (!t.records.has(id)) continue;
        for (const d of m.dependentsOf(id).slice(0, 12)) if (t.records.has(d)) pairs.push([id, d]);
      }
      this.pairs = pairs.slice(-MAX_THREADS);
    }
    // stars twinkle; eclipses breathe
    for (const [id, s] of this.stars) {
      s.now += Math.sign(s.lit - s.now) * Math.min(Math.abs(s.lit - s.now), dt * 0.5);
      if (s.glow) s.glow.material.opacity = s.now * (0.32 + 0.12 * Math.sin(time * 1.3 + hash(id) * 9)) * (s.dark ? 0.3 : 1) + this.glow * 0.4 * s.now;
      if (s.corona) { s.corona.material.opacity = 0.35 + 0.15 * Math.sin(time * 0.8 + hash(id) * 5); s.corona.material.rotation += dt * 0.1; }
    }
    // the threads follow the orbiting stars and shimmer
    const g = this.threads.geometry;
    const pa = g.attributes.position.array; const ca = g.attributes.color.array;
    this.pairs.forEach(([a, b], i) => {
      const A = t.records.get(a)?.world; const B = t.records.get(b)?.world;
      if (!A || !B) return;
      pa.set([A.x, A.y, A.z, B.x, B.y, B.z], i * 6);
      const ember = m.failing.has(a) || m.failing.has(b);
      const c = ember ? LOOM.ember : LOOM.gold;
      const k = (ember ? 0.45 : 0.8) * (0.7 + 0.3 * Math.sin(time * 1.1 + i * 0.7));
      ca.set([c.r * k, c.g * k, c.b * k, c.r * k * 0.5, c.g * k * 0.5, c.b * k * 0.5], i * 6);
    });
    g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
    g.setDrawRange(0, this.pairs.length * 2);
    this.threads.material.opacity = 0.35 + 0.08 * Math.sin(time * 0.6) + this.glow * 0.6;
  }

  // ------------------------------------------------------------------ the weaver's song
  narrate(ev, meta, ctx) {
    const model = this.t.model;
    const sys = (file) => systemName(model, file);
    const name = baseName(ev.file);
    if (ev.agent && ev.kind !== 'agent_start') {
      const who = ev.agentType || 'Apprentice';
      if (ev.kind === 'read' && name) return [`Apprentice ${who} wakes the star ${name}.`, 'agent', true];
      if ((ev.kind === 'edit' || ev.kind === 'create') && name) return [`Apprentice ${who} weaves ${name} in silver.`, 'agent', true];
      if (ev.kind === 'agent_stop') return [`Apprentice ${who} returns to the loom.`, 'agent', true];
      return null;
    }
    switch (ev.kind) {
      case 'session':
        return [`The loom awaits. ${model.nodes.size} sleeping stars in ${model.modules.size} constellations.`, 'plain'];
      case 'prompt':
        return [`A new pattern is asked of the loom: “${quote(ev.detail)}”`, 'plain'];
      case 'read':
        if (!name) return null;
        return [ctx.warp ? `Drifting to ${sys(ev.file)}. A thread of light touches ${name}; the star wakes.` : `A thread of light touches ${name}; the star wakes.`, 'read'];
      case 'search':
        return [`Listening across the sky: ${quote(String(ev.detail || '').replace(/^(Grep|Glob)\s*/, ''), 70)}`, 'read'];
      case 'edit': {
        if (!name) return null;
        const d = ev.stats ? ` (+${ev.stats.added} −${ev.stats.removed})` : '';
        const n = Math.min(12, meta.dependents?.length || 0);
        return [`Weaving ${name}${d}${n ? `, golden threads to ${n} star${n > 1 ? 's' : ''}` : ''}.`, 'edit'];
      }
      case 'create':
        return name ? [`A new star is born in ${sys(ev.file)}: ${name}.`, 'create'] : null;
      case 'bash':
        return ev.isTest ? ['The loom tests its pattern (the tests).', 'bash'] : [`The loom hums: ${quote(ev.detail, 70)}`, 'bash'];
      case 'bash_result':
        return ev.ok ? null : ['A thread snaps. The command failed.', 'fail'];
      case 'test_result': {
        if (ev.ok) {
          const woven = [...this.stars.values()].filter((s) => s.lit > 0.5).length;
          return [`The pattern holds. ${quote(ev.detail, 60)}. A constellation of ${woven} star${woven === 1 ? '' : 's'} shines.`, 'ok'];
        }
        const k = meta.failing?.length || 0;
        return [`An eclipse. ${quote(ev.detail, 60)}.${k ? ` Shadow falls over ${k} star${k > 1 ? 's' : ''}.` : ''}`, 'fail'];
      }
      case 'agent_start':
        return [`An apprentice weaver joins: ${quote(ev.detail, 70)}.`, 'agent'];
      case 'idle': {
        const lit = [...this.stars.values()].filter((s) => s.lit > 0).length;
        const dark = [...this.stars.values()].filter((s) => s.dark).length;
        return [`The loom rests. ${lit} star${lit === 1 ? '' : 's'} awake, ${this.pairs.length} thread${this.pairs.length === 1 ? '' : 's'} woven${dark ? `, ${dark} still in shadow` : ''}.`, 'plain'];
      }
      default:
        return null;
    }
  }
}
