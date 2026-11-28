// Explorer: the captain's log. Each session is a voyage: orders arrive from the galactic core, the
// ship surveys worlds (reads) and colonises the ones it changes (edits), storms hit failing worlds,
// a passing run joins the colonies into a constellation, and the voyage is retraced on the way home.
// This is the default galaxy story; it draws only on the theme's primitives (see GalaxyTheme).
import * as THREE from 'three';
import { ease, glowSprite, hash } from '../../fx.js';
import { quote, baseName, systemName } from '../story.js';

const TOUCHED_MAX = 40; // planets joined by the victory constellation

export class ExplorerStory {
  static id = 'explorer';
  static title = 'Explorer';
  static blurb = "Captain's log: survey worlds, colonise the ones you change, retrace the voyage home.";

  constructor(theme) { this.t = theme; }

  // ------------------------------------------------------------------ lifecycle
  attach() {
    const N = 201;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    g.setDrawRange(0, 0);
    this.route = new THREE.Line(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.route.frustumCulled = false;
    this.routeLen = -1;
    this.routePts = 0;
    this.routeGlow = 0;
    this.t.root.add(this.route);
    this.tick = 1; // apply the marks from the model on the first frame
  }

  /** Remove everything this story added, so another story starts from the bare galaxy. */
  detach() {
    this.route.removeFromParent(); this.route.geometry.dispose(); this.route.material.dispose();
    for (const rec of this.t.records.values()) {
      for (const s of rec.sats) { s.removeFromParent(); s.material.dispose(); }
      rec.sats.length = 0;
      rec.city = 0; rec.cityWant = 0; rec.visited = false;
      rec.mat.uniforms.uCity.value = 0;
    }
  }

  // ------------------------------------------------------------------ beats
  onEvent(ev, meta, { scout, actor, rec }) {
    const t = this.t; const COL = t.COL;
    switch (ev.kind) {
      case 'prompt':
        if (!scout) this.transmission();
        else t.ring(() => actor.position, COL.white, 2, 30, 1.4);
        break;
      case 'read':
        if (!rec) break;
        t.boost(rec, COL.read, 0.8, 2.6);
        t.anim.add(0.7, () => {}, () => t.scanBeam(rec, COL.read, 2.4, actor));
        break;
      case 'search':
        t.ring(() => actor.position, COL.search, 3, scout ? 45 : 90, 2, true);
        break;
      case 'edit':
        if (!rec) break;
        t.boost(rec, COL.edit, 1, 3.2);
        t.constructionRing(rec);
        (meta.dependents || []).slice(0, 12).forEach((dep, i) => { // a hub file can have hundreds: lanes to the first dozen tell it
          const d = t.records.get(dep);
          if (d) t.hyperlane(rec, d, COL.edit, 0.5 + i * 0.15);
        });
        break;
      case 'create':
        if (!rec) break;
        t.accretion(rec, COL.create);
        t.boost(rec, COL.create, 1, 4);
        t.anim.add(1.4, () => {}, () => t.ring(() => rec.world, COL.create, rec.size * 2, rec.size * 9, 1.4));
        break;
      case 'bash':
        t.flash(COL.bash, actor);
        break;
      case 'bash_result':
        if (!ev.ok) {
          t.flash(COL.fail, actor);
          t.shipStorm(actor, 1.3, 0.45);
          if (!scout || t.engine.follow === scout.key) t.shake = Math.max(t.shake, 0.4);
        }
        break;
      case 'test_result':
        t.pulsar(t.testAnchor(), ev.ok ? COL.ok : COL.fail);
        for (const r of t.records.values()) if (r.sys.fk > 0.5) t.boost(r, COL.ok, ev.ok ? 0.35 : 0.2, 2);
        for (const id of meta.failing || []) {
          const fr = t.records.get(id);
          if (fr) t.anim.add(0.8, () => {}, () => t.boost(fr, COL.fail, 1, 4));
        }
        if (ev.ok) {
          this.victory();
          t.log.alert('ok');
          for (const ship of t.fleet()) { t.shield(ship, COL.ok, 1.6); t.barrelRoll(ship); }
        } else {
          t.shake = 1;
          t.fleet().forEach((ship, i) => t.anim.add(0.15 * i, () => {}, () => t.shipStorm(ship, i ? 3.2 : 4.2)));
          (meta.failing || []).slice(0, 12).forEach((id, i) => { const fr = t.records.get(id); if (fr) t.anim.add(0.3 + i * 0.12, () => {}, () => t.storm(fr)); });
          t.log.alert('fail');
        }
        break;
      case 'idle':
        this.routeSweep();
        break;
      default:
        break;
    }
  }

  /** New orders: a transmission travels from the galactic core to the ship. */
  transmission() {
    const t = this.t; const COL = t.COL;
    const from = new THREE.Vector3(0, 12, 0);
    const geo = new THREE.BufferGeometry().setFromPoints([from, from.clone()]);
    const mat = new THREE.LineBasicMaterial({ color: COL.white, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    const spark = glowSprite(new THREE.Color('#fff4e0'), 6, 0);
    t.root.add(line, spark);
    t.anim.add(1.6, (k) => {
      const p = t.ship.position;
      geo.attributes.position.array.set([from.x, from.y, from.z, p.x, p.y, p.z], 0);
      geo.attributes.position.needsUpdate = true;
      mat.opacity = 0.55 * Math.sin(k * Math.PI);
      spark.position.lerpVectors(from, p, ease.inOutCubic(Math.min(1, k * 1.25)));
      spark.material.opacity = k < 0.8 ? 1 : (1 - k) * 5;
    }, () => {
      line.removeFromParent(); geo.dispose(); mat.dispose(); spark.removeFromParent(); spark.material.dispose();
      t.ring(() => t.ship.position, COL.white, 2, 30, 1.4);
      t.flash(COL.white);
    });
  }

  /** Tests passed: the worlds changed this voyage join up as a constellation, seen from a crane shot. */
  victory() {
    const t = this.t; const COL = t.COL;
    // the reshaped worlds, in the order Claude changed them; surveyed ones only when nothing changed
    const pick = (list) => [...list].filter((id) => t.records.has(id)).slice(-TOUCHED_MAX);
    let ids = pick(t.model.modified.keys());
    if (ids.length < 2) ids = pick(t.model.visited);
    if (ids.length > 1) {
      const recs = ids.map((id) => t.records.get(id));
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(recs.length * 3), 3));
      const mat = new THREE.LineBasicMaterial({ color: COL.ok, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const line = new THREE.Line(g, mat);
      line.frustumCulled = false;
      t.root.add(line);
      let lit = 0;
      t.anim.add(9, (k) => {
        const a = g.attributes.position.array;
        recs.forEach((r, i) => a.set([r.world.x, r.world.y, r.world.z], i * 3));
        g.attributes.position.needsUpdate = true;
        const n = Math.min(recs.length, Math.ceil((k / 0.35) * recs.length));
        g.setDrawRange(0, n);
        while (lit < n) t.boost(recs[lit++], COL.ok, 0.9, 2.5);
        mat.opacity = 0.75 * Math.min(1, k * 8) * Math.min(1, (1 - k) * 4);
      }, () => { line.removeFromParent(); g.dispose(); mat.dispose(); });
      t.craneOver(recs.map((r) => r.world));
    }
    t.ring(() => t.ship.position, COL.ok, 3, 60, 1.8);
  }

  /** The route through the systems the main Claude worked in, in order. */
  refreshRoute() {
    const t = this.t;
    const mods = t.model.route.filter((m) => t.systems.has(m));
    if (mods.length === this.routeLen) return;
    this.routeLen = mods.length;
    const g = this.route.geometry;
    const pa = g.attributes.position.array; const ca = g.attributes.color.array;
    const pts = [t.stationPos, ...mods.map((m) => t.systems.get(m).pos)].slice(-200);
    const cols = [t.COL.engine, ...mods.map((m) => t.systems.get(m).color)].slice(-200);
    pts.forEach((p, i) => { pa.set([p.x, p.y + 4, p.z], i * 3); ca.set([cols[i].r, cols[i].g, cols[i].b], i * 3); });
    g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
    this.routePts = pts.length > 1 ? pts.length : 0;
    g.setDrawRange(0, this.routePts);
  }

  /** Idle: the route lights up and a spark retraces the voyage back to the station. */
  routeSweep() {
    const t = this.t;
    this.refreshRoute();
    const n = this.routePts;
    if (n < 2) return;
    const pa = this.route.geometry.attributes.position.array;
    const spark = glowSprite(t.COL.white, 5, 0);
    t.root.add(spark);
    const a = new THREE.Vector3(); const b = new THREE.Vector3();
    t.anim.add(5, (k) => {
      this.routeGlow = Math.sin(k * Math.PI);
      const f = (1 - ease.inOutCubic(k)) * (n - 1); // from the last system back to the station
      const i = Math.min(n - 2, Math.floor(f));
      a.fromArray(pa, i * 3); b.fromArray(pa, (i + 1) * 3);
      spark.position.lerpVectors(a, b, f - i);
      spark.material.opacity = Math.min(1, k * 6) * Math.min(1, (1 - k) * 6);
    }, () => { this.routeGlow = 0; spark.removeFromParent(); spark.material.dispose(); });
  }

  // ------------------------------------------------------------------ per frame: colonies, surveys, route
  update(dt) {
    const t = this.t;
    if ((this.tick += dt) > 0.5) {
      this.tick = 0;
      for (const rec of t.records.values()) {
        const mod = t.model.modified.get(rec.id);
        const created = t.model.created.has(rec.id);
        rec.cityWant = mod || created ? 1 : 0;
        rec.visited = t.model.visited.has(rec.id);
        const lines = mod ? mod.added + mod.removed : 0;
        const want = mod || created ? Math.min(5, 1 + Math.floor(Math.log2(1 + lines) / 1.6)) : 0;
        while (rec.sats.length < want) this.addSatellite(rec);
        while (rec.sats.length > want) { const s = rec.sats.pop(); s.removeFromParent(); s.material.dispose(); }
      }
      this.refreshRoute();
    }
    for (const rec of t.records.values()) {
      if (rec.city !== rec.cityWant) {
        rec.city += Math.sign(rec.cityWant - rec.city) * Math.min(Math.abs(rec.cityWant - rec.city), dt * 0.6);
        rec.mat.uniforms.uCity.value = rec.city;
      }
      for (const s of rec.sats) {
        const u = s.userData; u.a += dt * u.w;
        s.position.set(Math.cos(u.a) * u.r, Math.sin(u.a) * u.r * u.tilt, Math.sin(u.a) * u.r);
      }
      if (rec.visited) rec.ring.material.opacity = Math.max(rec.ring.material.opacity, 0.16 * (0.25 + 0.75 * rec.sys.fk));
    }
    this.route.material.opacity = 0.2 + this.routeGlow * 0.6;
  }

  addSatellite(rec) {
    const i = rec.sats.length;
    const s = glowSprite(i % 2 ? this.t.COL.engine : new THREE.Color('#ffd9a0'), 0.38, 1);
    s.userData = { a: hash(rec.id + 'sat' + i) * Math.PI * 2, r: 1.7 + i * 0.32, w: 0.9 + hash(rec.id + 'w' + i) * 0.8, tilt: (hash(rec.id + 'k' + i) - 0.5) * 1.2 };
    rec.mesh.add(s); // child: follows the planet and its scale
    rec.sats.push(s);
  }

  // ------------------------------------------------------------------ captain's log
  /** The narration for one event, as [text, tone, low]; null when the beat should stay quiet. */
  narrate(ev, meta, ctx) {
    const model = this.t.model;
    const sys = (file) => systemName(model, file);
    const name = baseName(ev.file);
    if (ev.agent && ev.kind !== 'agent_start') { // escorts: a quieter line, only when the main ship is not talking
      const who = ev.agentType || 'Escort';
      if (ev.kind === 'read' && name) return [`Escort ${who} surveys ${name} in ${sys(ev.file)}.`, 'agent', true];
      if ((ev.kind === 'edit' || ev.kind === 'create') && name) return [`Escort ${who} ${ev.kind === 'create' ? 'builds' : 'reshapes'} ${name}.`, 'agent', true];
      if (ev.kind === 'agent_stop') return [`Escort ${who} heads home and docks with the mothership.`, 'agent', true];
      return null;
    }
    switch (ev.kind) {
      case 'session':
        return [`New voyage. ${model.nodes.size} worlds across ${model.modules.size} star systems charted.`, 'plain'];
      case 'prompt':
        return [`Orders from command: “${quote(ev.detail)}”`, 'plain'];
      case 'read':
        if (!name) return null;
        return [ctx.warp ? `Jumping to the ${sys(ev.file)} system. Surveying ${name}.` : `Surveying ${name} in the ${sys(ev.file)} system.`, 'read'];
      case 'search':
        return [`Long-range scan: ${quote(String(ev.detail || '').replace(/^(Grep|Glob)\s*/, ''), 70)}`, 'read'];
      case 'edit': {
        if (!name) return null;
        const n = meta.dependents?.length || 0;
        const d = ev.stats ? ` (+${ev.stats.added} −${ev.stats.removed})` : '';
        return [`${ctx.warp ? `Arriving in ${sys(ev.file)}. ` : ''}Reshaping ${name}${d}.${n ? ` ${n} neighbouring world${n > 1 ? 's feel' : ' feels'} the shockwave.` : ''}`, 'edit'];
      }
      case 'create':
        return name ? [`A new world forms in ${sys(ev.file)}: ${name}.`, 'create'] : null;
      case 'bash':
        return ev.isTest ? ['Battle stations. Running the tests.', 'bash'] : [`Engine room: ${quote(ev.detail, 70)}`, 'bash'];
      case 'bash_result':
        return ev.ok ? null : ['Engine misfire. The command failed.', 'fail'];
      case 'test_result': {
        const touched = model.modified.size;
        if (ev.ok) return [`Victory. ${quote(ev.detail, 60)}.${touched ? ` ${touched} reshaped world${touched > 1 ? 's hold' : ' holds'} steady.` : ''} The fleet rolls in salute.`, 'ok'];
        const k = meta.failing?.length || 0;
        return [`Red alert. ${quote(ev.detail, 60)}.${k ? ` Storms over ${k} world${k > 1 ? 's' : ''}.` : ''} Shields up, the fleet is taking hits.`, 'fail'];
      }
      case 'agent_start':
        return [`Escort ship launched: ${quote(ev.detail, 70)}.`, 'agent'];
      case 'idle': {
        const systems = new Set(model.route).size;
        const ch = model.modified.size;
        const sv = model.visited.size;
        if (!systems && !ch && !sv) return ['Docked at the station. Awaiting orders.', 'plain'];
        return [`Returning to station. ${systems} system${systems === 1 ? '' : 's'} visited, ${sv} world${sv === 1 ? '' : 's'} surveyed, ${ch} reshaped. Awaiting orders.`, 'plain'];
      }
      default:
        return null;
    }
  }
}
