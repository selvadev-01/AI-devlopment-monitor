// Neural theme: files are neurons, imports are axons. Edits send pulses to dependents.
import * as THREE from 'three';
import {
  Animator, KIND_COLORS, ease, glowSprite, dotTexture, ringTexture, starfield, makeLabel, hash, rng, disposeTree, loadTex, skySphere, declutterLabels,
} from '../fx.js';
import { ScoutManager } from '../scouts.js';
import { displayName } from '../model.js';

const TEST_MODULES = ['tests', 'test', '__tests__', 'spec', 'specs', 'e2e'];
const HALO = 3.6; // halo sprite size relative to the neuron core
const C = (hex) => new THREE.Color(hex);
const COL = {
  read: C(KIND_COLORS.read), edit: C(KIND_COLORS.edit), create: C(KIND_COLORS.create), bash: C(KIND_COLORS.bash),
  ok: C(KIND_COLORS.ok), fail: C(KIND_COLORS.fail), search: C(KIND_COLORS.search), white: C('#ffffff'),
};

export class NeuralTheme {
  constructor(engine) {
    this.engine = engine;
    this.root = new THREE.Group();
    this.anim = new Animator();
    this.records = new Map();
    this.labels = [];
    this.centers = new Map();
    this.focusDistance = 42;
    this.bloom = { strength: 0.8, radius: 0.45, threshold: 0.42 }; // halos give the glow; keeps the membrane crisp
    this.fog = new THREE.FogExp2(0x05070a, 0.0026);
    this.home = { position: new THREE.Vector3(0, 40, 170) };
    this.sphereGeo = new THREE.SphereGeometry(1, 20, 14);
    this.tmp = new THREE.Vector3();
    this.agentGoal = new THREE.Vector3();
    this.zero = new THREE.Vector3();
    this.tmpC = new THREE.Color();
  }

  // ------------------------------------------------------------------ build
  build(model) {
    this.model = model;
    const positions = layout(model);
    this.radius = Math.max(22, layout.extent * 0.85); // camera distance, labels and effects follow the real size
    this.home.position.set(0, this.radius * 1.7, this.radius * 1.6); // high angle: regions read like a map

    this.sky = skySphere('sky_neural', 5200, 0x1a1e26); // dim: big bokeh blobs must not compete with the nodes; follows the camera
    this.root.add(this.sky);
    this.stars = starfield(1200, this.radius * 9, 0.5);
    this.root.add(this.stars);
    this.dust = this.makeDust(700, this.radius * 1.5);
    this.root.add(this.dust);
    this.root.add(this.makeBokeh(model, 46));

    this.nodeGroup = new THREE.Group();
    this.root.add(this.nodeGroup);
    for (const node of model.nodes.values()) this.addRecord(node, positions.get(node.id));
    this.buildEdges();
    this.buildDendrites();
    this.buildLabels();
    this.buildAgent();
    this.scouts = new ScoutManager(this, {
      make: (color) => {
        const spr = glowSprite(color, 4, 0.95);
        const trail = makeTrail(36, color);
        return { obj: spr, trail, dispose: () => { spr.material.dispose(); trail.line.geometry.dispose(); trail.line.material.dispose(); } };
      },
      move: (s, goal, dt) => s.obj.position.lerp(goal, 1 - Math.exp(-dt * 3)),
      lift: 3.2,
    });
    this.scouts.sync(model);
  }

  /** Out-of-focus cells far behind the network, in the module colours: depth like a microscope shot. */
  makeBokeh(model, count) {
    const g = new THREE.Group();
    const colors = [...model.modules.values()].map((m) => m.color).filter(Boolean);
    if (!colors.length) colors.push('#3fd4ff');
    const r = rng(0.42);
    for (let i = 0; i < count; i++) {
      const dir = new THREE.Vector3(r() - 0.5, (r() - 0.5) * 0.7, r() - 0.5).normalize();
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTexture(), color: C(colors[i % colors.length]), transparent: true, opacity: 0.025 + r() * 0.045, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      s.scale.setScalar(this.radius * (0.05 + r() * 0.13));
      s.position.copy(dir.multiplyScalar(this.radius * (1.8 + r() * 1.6)));
      s.raycast = () => {};
      g.add(s);
    }
    return g;
  }

  makeDust(count, radius) {
    const pos = new Float32Array(count * 3);
    const r = rng(0.77);
    for (let i = 0; i < count; i++) {
      const v = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(radius * Math.cbrt(r()));
      pos.set([v.x, v.y, v.z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return new THREE.Points(g, new THREE.PointsMaterial({ size: 0.5, map: dotTexture(), color: 0x6f86a8, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
  }

  addRecord(node, pos) {
    const color = C(this.model.colorOf.get(node.module) || '#ffffff');
    const size = 0.55 + Math.log2(node.loc + 1) * 0.17;
    const group = new THREE.Group();
    group.position.copy(pos);
    const core = new THREE.Mesh(this.sphereGeo, somaMaterial(color));
    core.scale.setScalar(size);
    const halo = glowSprite(color, size * HALO, 0.3);
    halo.userData.id = node.id;
    group.add(core, halo);
    this.nodeGroup.add(group);
    const rec = { id: node.id, module: node.module, group, core, halo, base: color, size, boost: 0, fk: 1, boostColor: COL.white.clone(), decay: 1, scale: 1, phase: hash(node.id) * Math.PI * 2 };
    this.records.set(node.id, rec);
    return rec;
  }

  edgeCurve(a, b, key) {
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const off = new THREE.Vector3(hash(key + 'x') - 0.5, hash(key + 'y') - 0.5, hash(key + 'z') - 0.5).multiplyScalar(a.distanceTo(b) * 0.35);
    return new THREE.QuadraticBezierCurve3(a.clone(), mid.add(off), b.clone());
  }

  buildEdges() {
    if (this.edgeLines) { this.edgeLines.removeFromParent(); this.edgeLines.geometry.dispose(); this.edgeLines.material.dispose(); }
    const SEG = 10;
    const edges = this.model.edges.filter((e) => this.records.has(e.source) && this.records.has(e.target));
    const pos = new Float32Array(edges.length * SEG * 6);
    const col = new Float32Array(edges.length * SEG * 6);
    this.curves = new Map();
    const c0 = new THREE.Color(); const c1 = new THREE.Color();
    edges.forEach((e, i) => {
      const a = this.records.get(e.source); const b = this.records.get(e.target);
      const curve = this.edgeCurve(a.group.position, b.group.position, e.source + e.target);
      this.curves.set(e.source + '->' + e.target, { curve, index: i });
      const pts = curve.getPoints(SEG);
      for (let s = 0; s < SEG; s++) {
        const o = (i * SEG + s) * 6;
        pos.set([pts[s].x, pts[s].y, pts[s].z, pts[s + 1].x, pts[s + 1].y, pts[s + 1].z], o);
        const dim = a.module === b.module ? (this.model.large ? 0.16 : 0.32) : 0.06; // cross-module links stay faint
        c0.copy(a.base).lerp(b.base, s / SEG).multiplyScalar(dim);
        c1.copy(a.base).lerp(b.base, (s + 1) / SEG).multiplyScalar(dim);
        col.set([c0.r, c0.g, c0.b, c1.r, c1.g, c1.b], o);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.edgeBaseColors = col.slice();
    this.edgeSeg = SEG;
    this.edgeLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.root.add(this.edgeLines);
  }

  tintEdge(source, target, color, strength) {
    const e = this.curves?.get(source + '->' + target);
    if (!e) return;
    const attr = this.edgeLines.geometry.attributes.color;
    const start = e.index * this.edgeSeg * 6;
    for (let k = 0; k < this.edgeSeg * 2; k++) {
      const o = start + k * 3;
      attr.array[o] = this.edgeBaseColors[o] * (1 - strength) + color.r * strength * 0.9;
      attr.array[o + 1] = this.edgeBaseColors[o + 1] * (1 - strength) + color.g * strength * 0.9;
      attr.array[o + 2] = this.edgeBaseColors[o + 2] * (1 - strength) + color.b * strength * 0.9;
    }
    attr.needsUpdate = true;
  }

  buildDendrites() {
    for (const o of [this.dendrites, this.tips]) if (o) { o.removeFromParent(); o.geometry.dispose(); o.material.dispose(); }
    const pos = []; const col = [];
    const tipPos = []; const tipCol = []; const tipSize = [];
    const rand3 = (r, s) => new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(s);
    for (const rec of this.records.values()) {
      const r = rng(hash(rec.id) + 0.01);
      const count = 4 + Math.floor(r() * 4);
      const c = rec.base.clone().multiplyScalar(this.model.large ? 0.22 : 0.45);
      const seg = (a, b, fa, fb) => { pos.push(a.x, a.y, a.z, b.x, b.y, b.z); col.push(c.r * fa, c.g * fa, c.b * fa, c.r * fb, c.g * fb, c.b * fb); };
      // a bulb at each dendrite end, like the synaptic boutons in the concept art
      const tip = (p, s) => { tipPos.push(p.x, p.y, p.z); tipCol.push(rec.base.r, rec.base.g, rec.base.b); tipSize.push(s); };
      for (let i = 0; i < count; i++) {
        const dir = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
        const len = rec.size * (1.6 + r() * 2.2);
        const p0 = rec.group.position.clone().addScaledVector(dir, rec.size * 0.8);
        const p1 = rec.group.position.clone().addScaledVector(dir, len);
        const p2 = p1.clone().add(rand3(r, len * 0.5));
        seg(p0, p1, 1, 0.8); seg(p1, p2, 0.8, 0.45);
        tip(p2, rec.size * 0.42);
        if (r() < 0.6) { // a side branch from the fork
          const p3 = p1.clone().addScaledVector(dir, len * 0.35).add(rand3(r, len * 0.55));
          seg(p1, p3, 0.8, 0.4);
          tip(p3, rec.size * 0.32);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.dendrites = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.root.add(this.dendrites);

    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(tipPos, 3));
    tg.setAttribute('color', new THREE.Float32BufferAttribute(tipCol, 3));
    tg.setAttribute('size', new THREE.Float32BufferAttribute(tipSize, 1));
    this.tips = new THREE.Points(tg, new THREE.ShaderMaterial({
      uniforms: { uMap: { value: dotTexture() }, uScale: { value: 1 }, uAlpha: { value: this.model.large ? 0.35 : 0.75 } },
      vertexShader: /* glsl */`
        attribute float size; attribute vec3 color; uniform float uScale; varying vec3 vC;
        void main() {
          vC = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(size * uScale / -mv.z, 1.0, 64.0); // world-sized bulbs
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMap; uniform float uAlpha; varying vec3 vC;
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a;
          float core = smoothstep(0.55, 1.0, a);
          gl_FragColor = vec4(mix(vC, vec3(1.0), core * 0.35) * a * uAlpha, 1.0);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.root.add(this.tips);
  }

  buildLabels() {
    for (const l of this.labels) l.removeFromParent();
    this.labels = [];
    this.centers = new Map();
    for (const [name, mod] of this.model.modules) {
      const c = new THREE.Vector3(); let top = -Infinity; let k = 0;
      for (const id of mod.files) {
        const r = this.records.get(id);
        if (r) { c.add(r.group.position); top = Math.max(top, r.group.position.y); k++; }
      }
      if (!k) continue;
      c.divideScalar(k);
      this.centers.set(name, c);
      const label = makeLabel(displayName(name), mod.color);
      label.position.set(c.x, top + 4, c.z);
      label.userData = { module: name };
      this.root.add(label);
      this.labels.push(label);
    }
    // Big projects: one label per top folder for the far view; module labels appear when zoomed in.
    const tops = new Map();
    for (const [name, c] of this.centers) {
      const t = name.split('/')[0];
      if (!tops.has(t)) tops.set(t, { sum: new THREE.Vector3(), n: 0, color: this.model.modules.get(name).color });
      tops.get(t).sum.add(c); tops.get(t).n++;
    }
    this.grouped = tops.size < this.centers.size;
    if (this.grouped) {
      for (const [t, v] of tops) {
        const label = makeLabel(t, v.color, 'module-label top');
        label.position.copy(v.sum.divideScalar(v.n)).setY(26);
        label.userData = { top: true };
        this.root.add(label);
        this.labels.push(label);
      }
    }
  }

  /** Label level of detail: far = top folders only; near = module labels; active modules always. */
  updateLabels() {
    const active = this.focusSet || new Set();
    if (this.grouped) {
      const cam = this.engine.camera.position;
      const far = cam.distanceTo(this.engine.controls.target) > this.radius * 1.3;
      for (const l of this.labels) {
        if (l.userData.top) l.visible = far;
        else l.visible = !far && (active.has(l.userData.module) || cam.distanceTo(l.position) < this.radius * 0.9);
      }
    }
    else for (const l of this.labels) l.visible = true; // small project: every label, minus overlaps
    for (const tag of this.scouts.tags) tag.visible = true;
    // subagent tags win over folder/module labels (and collapse to dots when they crowd each other)
    const rank = (l) => (l.userData.scout ? 3 : l.userData.top ? 2 : active.has(l.userData.module) ? 1 : 0);
    declutterLabels([...this.labels, ...this.scouts.tags].sort((a, b) => rank(b) - rank(a)), this.engine.camera, this.engine.container.clientWidth, this.engine.container.clientHeight);
  }

  buildAgent() {
    this.agent = new THREE.Group();
    this.agentGlow = glowSprite(0xffffff, 5.5, 0.8);
    this.agentCore = glowSprite(0xbff3ff, 2.2, 1);
    this.agent.add(this.agentGlow, this.agentCore);
    this.agent.position.set(0, this.radius * 0.6, 0);
    this.root.add(this.agent);
    this.agentTarget = null;
    this.agentTrail = makeTrail(48, C('#bff3ff'));
    this.root.add(this.agentTrail.line);
  }

  // ------------------------------------------------------------------ sync
  sync(model) {
    this.model = model;
    let changed = false;
    for (const node of model.nodes.values()) {
      if (!this.records.has(node.id)) { this.addRecord(node, this.placeNear(node)); changed = true; }
    }
    for (const [id, rec] of this.records) {
      if (!model.nodes.has(id)) { rec.group.removeFromParent(); disposeTree(rec.group); this.records.delete(id); changed = true; }
    }
    this.buildEdges();
    if (changed) { this.buildDendrites(); this.buildLabels(); }
    this.scouts.sync(model);
  }

  placeNear(node) {
    const near = [...this.model.importsOf(node.id), ...this.model.dependentsOf(node.id)].map((id) => this.records.get(id)).filter(Boolean);
    const r = rng(hash(node.id));
    const jitter = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(10);
    if (near.length) return near.reduce((a, rec) => a.add(rec.group.position), new THREE.Vector3()).divideScalar(near.length).add(jitter);
    const c = this.centers.get(node.module);
    return (c ? c.clone() : new THREE.Vector3()).add(jitter);
  }

  // ------------------------------------------------------------------ queries
  positionOf(id) { return this.records.get(id)?.group.position || null; }
  agentPosition() { return this.agent.position; }
  moduleCenter(name) { return this.centers.get(name) || null; }
  testAnchor() {
    for (const m of TEST_MODULES) if (this.centers.has(m)) return this.centers.get(m);
    return this.zero;
  }
  pick(raycaster) {
    const hits = raycaster.intersectObjects([...this.records.values()].map((r) => r.halo), false);
    return hits.length ? hits[0].object.userData.id : null;
  }

  // ------------------------------------------------------------------ effects
  boost(rec, color, amount = 1, seconds = 2) {
    if (!rec) return;
    rec.boost = Math.max(rec.boost, amount);
    rec.boostColor.copy(color);
    rec.decay = seconds;
  }

  ring(pos, color, from, to, seconds = 1.2, delay = 0) {
    const mat = new THREE.SpriteMaterial({ map: ringTexture(), color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const s = new THREE.Sprite(mat);
    s.position.copy(pos);
    s.scale.setScalar(from);
    this.root.add(s);
    const total = seconds + delay;
    this.anim.add(total, (k) => {
      const t = k * total;
      if (t < delay) return;
      const q = (t - delay) / seconds;
      s.scale.setScalar(from + (to - from) * ease.outCubic(q));
      mat.opacity = (1 - q) * 0.9;
    }, () => { s.removeFromParent(); mat.dispose(); });
  }

  pulse(fromId, toId, color, delay = 0, onArrive) {
    const key1 = toId + '->' + fromId; const key2 = fromId + '->' + toId;
    const entry = this.curves.get(key1) || this.curves.get(key2);
    if (!entry) return;
    const reverse = this.curves.has(key1);
    const spr = glowSprite(color, 2.6, 0);
    this.root.add(spr);
    const total = 0.9 + delay;
    this.anim.add(total, (k) => {
      const t = k * total;
      if (t < delay) return;
      const q = ease.inOutCubic((t - delay) / 0.9);
      entry.curve.getPoint(reverse ? 1 - q : q, spr.position);
      spr.material.opacity = Math.sin(q * Math.PI) * 0.4 + 0.6;
    }, () => { spr.removeFromParent(); spr.material.dispose(); onArrive?.(); });
  }

  burst(pos, color, count = 70) {
    const p = new Float32Array(count * 3); const v = [];
    for (let i = 0; i < count; i++) {
      p.set([pos.x, pos.y, pos.z], i * 3);
      v.push(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(4 + Math.random() * 10));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const m = new THREE.PointsMaterial({ color, size: 0.7, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    const pts = new THREE.Points(g, m);
    const origin = pos.clone();
    this.root.add(pts);
    this.anim.add(1.6, (k) => {
      const a = g.attributes.position.array;
      const q = ease.outCubic(k);
      for (let i = 0; i < count; i++) {
        a[i * 3] = origin.x + v[i].x * q; a[i * 3 + 1] = origin.y + v[i].y * q; a[i * 3 + 2] = origin.z + v[i].z * q;
      }
      g.attributes.position.needsUpdate = true;
      m.opacity = 1 - k;
    }, () => { pts.removeFromParent(); g.dispose(); m.dispose(); });
  }

  moveAgentTo(id) {
    const rec = this.records.get(id);
    if (rec) this.agentTarget = () => this.agentGoal.copy(rec.group.position).setY(rec.group.position.y + rec.size * 2.2 + 1.5);
  }

  setAgentColor(color, seconds = 1.5) {
    this.anim.add(seconds, (k) => { this.agentGlow.material.color.copy(color).lerp(COL.white, k); });
  }

  onEvent(ev, meta) {
    // Subagent events are acted out by that subagent's scout; the main orb stays where it is.
    const scout = this.scouts.handle(ev, meta);
    if (ev.kind === 'agent_start' || ev.kind === 'agent_stop') return;
    const actorPos = scout ? scout.obj.position : this.agent.position;
    const rec = ev.file ? this.records.get(ev.file) : null;
    switch (ev.kind) {
      case 'prompt':
        this.ring(actorPos, COL.white, 2, 24, 1.4);
        break;
      case 'read':
        if (!rec) break;
        if (!scout) this.moveAgentTo(ev.file);
        this.boost(rec, COL.read, 1, 2.6);
        this.ring(rec.group.position, COL.read, rec.size * 2, rec.size * 12, 1.3, 0.3);
        this.ring(rec.group.position, COL.read, rec.size * 2, rec.size * 12, 1.3, 0.9);
        break;
      case 'search':
        if (!scout) this.setAgentColor(COL.search);
        this.ring(actorPos, COL.search, 3, scout ? 30 : 60, 1.8);
        break;
      case 'edit':
        if (!rec) break;
        if (!scout) this.moveAgentTo(ev.file);
        this.boost(rec, COL.edit, 1, 3.2);
        this.popScale(rec, 1.6);
        (meta.dependents || []).forEach((dep, i) => {
          // a hub file can have hundreds of dependents: pulses to the first 30, a tint on every edge
          if (i < 30) this.pulse(ev.file, dep, COL.edit, 0.35 + i * 0.12, () => this.boost(this.records.get(dep), COL.edit, 0.75, 1.8));
          this.tintEdgeFor(dep, ev.file, COL.edit, 2.4);
        });
        break;
      case 'create': {
        const node = ev.file && this.model.nodes.get(ev.file);
        const r = rec || (node && this.addRecord(node, this.placeNear(node)));
        if (!r) break;
        if (!scout) this.moveAgentTo(ev.file);
        r.scale = 0;
        this.anim.add(1.6, (k) => { r.scale = ease.outBack(k); });
        this.boost(r, COL.create, 1, 3.5);
        this.burst(r.group.position, COL.create);
        this.ring(r.group.position, COL.create, 1, r.size * 14, 1.6, 0.2);
        break;
      }
      case 'bash':
        if (!scout) this.setAgentColor(COL.bash, 2);
        this.ring(actorPos, COL.bash, 2, 14, 1);
        break;
      case 'bash_result':
        if (!ev.ok) { if (!scout) this.setAgentColor(COL.fail, 2); this.ring(actorPos, COL.fail, 2, 18, 1.2); }
        break;
      case 'test_result': {
        const origin = this.testAnchor().clone();
        this.ring(origin, ev.ok ? COL.ok : COL.fail, 4, this.radius * 3, 2.4);
        for (const r of this.records.values()) {
          const delay = r.group.position.distanceTo(origin) / (this.radius * 1.6);
          this.anim.add(delay + 0.01, () => {}, () => this.boost(r, COL.ok, 0.55, 1.6));
        }
        for (const id of meta.failing || []) {
          const fr = this.records.get(id);
          if (!fr) continue;
          this.anim.add(0.6, () => {}, () => this.boost(fr, COL.fail, 1, 4));
          for (const imp of this.model.importsOf(id)) {
            this.pulse(id, imp, COL.fail, 0.6);
            this.tintEdgeFor(id, imp, COL.fail, 6);
          }
        }
        break;
      }
      case 'idle':
        this.agentTarget = null; // background subagents may keep working, so scouts stay
        break;
      default:
        break;
    }
  }

  tintEdgeFor(a, b, color, seconds) {
    this.anim.add(seconds, (k) => {
      const s = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85;
      this.tintEdge(a, b, color, s); this.tintEdge(b, a, color, s);
    });
  }

  popScale(rec, peak) {
    this.anim.add(0.8, (k) => { rec.scale = 1 + (peak - 1) * Math.sin(k * Math.PI); }, () => { rec.scale = 1; });
  }

  // ------------------------------------------------------------------ frame
  update(dt, t) {
    this.anim.update(dt);
    const model = this.model;
    const hoverId = this.engine.hoverId;
    const cam = this.engine.camera.position;
    // Focus mode (big projects): modules Claude is not working in fade back and shrink.
    const large = model.large;
    if (large && (!this.focusSet || (this.focusTick = (this.focusTick || 0) + dt) > 0.25)) { this.focusTick = 0; this.focusSet = model.focusModules(); }
    for (const rec of this.records.values()) {
      rec.boost = Math.max(0, rec.boost - dt / rec.decay);
      const want = !large || this.focusSet.has(rec.module) || model.modified.has(rec.id) ? 1 : 0;
      if (rec.fk !== want) rec.fk = want > rec.fk ? Math.min(1, rec.fk + dt * 1.5) : Math.max(0, rec.fk - dt * 0.8);
      const fade = 0.22 + 0.78 * Math.max(rec.fk, rec.boost);
      const c = rec.core.material.color.copy(rec.base);
      let stateGlow = 0;
      if (model.failing.has(rec.id)) { c.lerp(COL.fail, 0.85); stateGlow = 0.35; }
      else if (model.created.has(rec.id)) { c.lerp(COL.create, 0.6); stateGlow = 0.25; }
      else if (model.modified.has(rec.id)) { c.lerp(COL.edit, 0.5); stateGlow = 0.2; }
      if (hoverId === rec.id) c.lerp(COL.white, 0.4);
      c.lerp(rec.boostColor, rec.boost);
      c.multiplyScalar(fade);
      rec.halo.material.color.copy(c);
      // Fade the halo when the camera is close so the membrane texture of the cell body shows.
      const dist = cam.distanceTo(rec.group.position);
      const near = Math.min(1, Math.max(0, (dist - rec.size * 6) / (rec.size * 28)));
      rec.halo.material.opacity = (0.26 + stateGlow * 0.8 + rec.boost * 0.4 + 0.04 * Math.sin(t * 1.3 + rec.phase)) * (0.15 + 0.85 * near) * fade;
      const s = Math.max(0.001, rec.size * rec.scale * (1 + rec.boost * 0.35) * (0.6 + 0.4 * fade));
      rec.core.scale.setScalar(s);
      rec.halo.scale.setScalar(s * HALO * (1 + rec.boost * 0.35));
    }

    const goal = this.agentTarget
      ? this.agentTarget()
      : this.agentGoal.set(Math.cos(t * 0.15) * this.radius * 0.45, this.radius * 0.35 + Math.sin(t * 0.4) * 3, Math.sin(t * 0.15) * this.radius * 0.45);
    this.agent.position.lerp(goal, 1 - Math.exp(-dt * 2.4));
    this.agentCore.scale.setScalar(2.2 + Math.sin(t * 6) * 0.2);
    this.agentTrail.push(this.agent.position);

    this.scouts.update(dt, t);

    if ((this.labelTick = (this.labelTick || 0) + dt) > 0.25) { this.labelTick = 0; this.updateLabels(); }
    this.sky.position.copy(this.engine.camera.position);
    if (this.tips) { // pixels per world unit at distance 1, so bulbs keep their world size
      const h = this.engine.renderer.getDrawingBufferSize(this.tmpV2 ||= new THREE.Vector2()).y;
      this.tips.material.uniforms.uScale.value = (h * this.engine.camera.projectionMatrix.elements[5]) / 2;
    }
    this.dust.rotation.y += dt * 0.01;
    this.stars.rotation.y += dt * 0.002;
  }

  dispose() {
    this.anim.clear();
    this.scouts?.dispose();
    for (const l of this.labels) l.removeFromParent();
    disposeTree(this.root);
  }
}

// --------------------------------------------------------------------- helpers
const SOMA_VERT = /* glsl */`
  varying vec3 vN; varying vec3 vW; varying vec2 vUv; varying vec3 vP;
  void main() {
    vUv = uv;
    vP = position; // unit sphere: object position = direction, seamless for the 3D cell pattern
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    vN = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

// Electron-microscopy membrane texture on the cell body, with a bright translucent rim.
// Plus a glowing web of cell walls (3D Voronoi edges) and a bright nucleus seen through the middle.
const SOMA_FRAG = /* glsl */`
  uniform vec3 uColor; uniform sampler2D uMap;
  varying vec3 vN; varying vec3 vW; varying vec2 vUv; varying vec3 vP;
  vec3 h3(vec3 p) {
    p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
    return fract(sin(p) * 43758.5453);
  }
  // distance to the nearest cell wall (F2 - F1 of a 3D Voronoi)
  float walls(vec3 p) {
    vec3 i = floor(p); vec3 f = fract(p);
    float d1 = 8.0; float d2 = 8.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
      vec3 g = vec3(float(x), float(y), float(z));
      vec3 o = g + h3(i + g) * 0.85 - f;
      float d = dot(o, o);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
    return sqrt(d2) - sqrt(d1);
  }
  void main() {
    float m = pow(texture2D(uMap, vUv * vec2(2.0, 1.0)).r, 1.6);
    vec3 V = normalize(cameraPosition - vW);
    float facing = max(dot(normalize(vN), V), 0.0);
    float f = 1.0 - facing;
    vec3 p = normalize(vP) * 3.2;
    float web = 1.0 - smoothstep(0.02, 0.16, walls(p));          // big cells
    float fine = 1.0 - smoothstep(0.02, 0.12, walls(p * 2.3 + 7.1)); // small cells inside them
    float nucleus = pow(facing, 7.0);
    vec3 c = uColor * (0.05 + m * 0.3);
    c += uColor * (web * 0.42 + fine * 0.14) * (0.3 + 0.7 * facing);
    c += mix(uColor, vec3(1.0), 0.4) * nucleus * 0.4;
    c += uColor * pow(f, 2.4) * 1.0;
    gl_FragColor = vec4(c, 1.0);
  }`;

/** Neuron body material. `material.color` aliases the uniform so existing colour code keeps working. */
function somaMaterial(color) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: SOMA_VERT,
    fragmentShader: SOMA_FRAG,
    uniforms: { uColor: { value: color.clone() }, uMap: { value: loadTex('membrane', { color: false }) } },
  });
  mat.color = mat.uniforms.uColor.value;
  return mat;
}

export function makeTrail(n, color) {
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const c = new THREE.Color(color);
  for (let i = 0; i < n; i++) { const f = (1 - i / n) ** 2; col.set([c.r * f, c.g * f, c.b * f], i * 3); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const line = new THREE.Line(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }));
  line.frustumCulled = false;
  let filled = false;
  return {
    line,
    push(p) {
      const a = g.attributes.position.array;
      if (!filled) { for (let i = 0; i < n; i++) a.set([p.x, p.y, p.z], i * 3); filled = true; }
      a.copyWithin(3, 0, (n - 1) * 3);
      a[0] = p.x; a[1] = p.y; a[2] = p.z;
      g.attributes.position.needsUpdate = true;
    },
  };
}

/** Clustered force layout, deterministic per file id. */
function layout(model) {
  const ids = [...model.nodes.keys()];
  const N = ids.length;
  const pos = new Map();
  const mods = [...model.modules.keys()];
  const centers = new Map();
  // Two levels, packed by size so nothing overlaps: each top folder (frontend, backend…) is its
  // own region with a clear gap around it, and each module is a separate ball inside its region.
  const ballR = (files) => 4 + 3.2 * Math.cbrt(files);
  const groups = new Map();
  for (const m of mods) { const t = m.split('/')[0]; if (!groups.has(t)) groups.set(t, []); groups.get(t).push(m); }
  const regions = [];
  for (const [t, ms] of groups) {
    const items = ms.map((m) => ({ key: m, r: ballR(model.modules.get(m).files.length) }));
    const packed = shelfPack(items, 7);
    regions.push({ key: t, r: Math.max(packed.halfW, packed.halfD), packed });
  }
  // wide lanes only between real top-folder regions; when every module is its own top folder
  // (a small project) the modules sit close together like one brain
  const grouped = groups.size < mods.length;
  const pad = grouped ? 6 : 0;
  const top = shelfPack(regions.map((g) => ({ key: g.key, r: g.r, w: g.packed.halfW + pad, d: g.packed.halfD + pad })), grouped ? 26 : 9);
  for (const g of regions) {
    const c = top.pos.get(g.key);
    for (const [m, p] of g.packed.pos) {
      centers.set(m, new THREE.Vector3(c.x + p.x, (hash(m) - 0.5) * 14, c.y + p.y));
    }
  }
  layout.extent = Math.max(top.halfW, top.halfD);
  for (const id of ids) {
    const n = model.nodes.get(id);
    const r = rng(hash(id) + 0.003);
    const R = ballR(model.modules.get(n.module).files.length) * 0.8;
    const v = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(R * Math.cbrt(r()));
    pos.set(id, centers.get(n.module).clone().add(v));
  }
  if (N < 2) return pos;

  const P = ids.map((id) => pos.get(id));
  const CEN = ids.map((id) => centers.get(model.nodes.get(id).module));
  const RAD = ids.map((id) => ballR(model.modules.get(model.nodes.get(id).module).files.length));
  const idx = new Map(ids.map((id, i) => [id, i]));
  // [a, b, spring]: links inside a module pull hard, links across modules only gently, so shared
  // utilities imported everywhere do not drag every cluster into one ball.
  const E = model.edges.map((e) => [idx.get(e.source), idx.get(e.target),
    model.nodes.get(e.source)?.module === model.nodes.get(e.target)?.module ? 0.035 : 0.003])
    .filter(([a, b]) => a != null && b != null);
  const iters = Math.max(20, Math.min(160, Math.round(5e6 / (N * N))));
  const F = P.map(() => new THREE.Vector3());
  const d = new THREE.Vector3();
  for (let it = 0; it < iters; it++) {
    const cool = 1 - it / iters;
    for (const f of F) f.set(0, 0, 0);
    for (let i = 0; i < N; i++) {
      for (let j = i + 1; j < N; j++) {
        d.subVectors(P[i], P[j]);
        const dist2 = Math.max(d.lengthSq(), 0.5);
        if (dist2 > 100) continue;
        d.multiplyScalar(6 / dist2);
        F[i].add(d); F[j].sub(d);
      }
    }
    for (const [a, b, k] of E) {
      d.subVectors(P[b], P[a]);
      const dist = d.length() || 0.01;
      d.multiplyScalar(((dist - 4) * k) / dist);
      F[a].add(d); F[b].sub(d);
    }
    for (let i = 0; i < N; i++) {
      // Pull back toward the module centre, hard once a node drifts past the ball's edge.
      d.subVectors(CEN[i], P[i]);
      F[i].addScaledVector(d, d.length() > RAD[i] ? 0.25 : 0.04);
      const len = F[i].length();
      if (len > 2.5) F[i].multiplyScalar(2.5 / len);
      P[i].addScaledVector(F[i], cool);
    }
  }
  return pos;
}

/**
 * Pack circles (or w×d boxes) into rows on the XZ plane, biggest first, centred on the origin.
 * @returns {{ pos: Map<string, THREE.Vector2>, halfW: number, halfD: number }}
 */
export function shelfPack(items, gap) {
  const list = items.map((it) => ({ ...it, w: it.w ?? it.r, d: it.d ?? it.r })).sort((a, b) => b.w * b.d - a.w * a.d);
  const area = list.reduce((s, it) => s + (2 * it.w + gap) * (2 * it.d + gap), 0);
  const limit = Math.max(list[0] ? 2 * list[0].w : 0, Math.sqrt(area) * 1.5); // wider than deep: fits a 16:9 view
  const rows = []; let row = null;
  for (const it of list) {
    const need = 2 * it.w + (row?.items.length ? gap : 0);
    if (!row || row.width + need > limit) { row = { items: [], width: 0, depth: 0 }; rows.push(row); }
    it.x = row.width + (row.items.length ? gap : 0) + it.w;
    row.width += need;
    row.depth = Math.max(row.depth, 2 * it.d);
    row.items.push(it);
  }
  const totalD = rows.reduce((s, r) => s + r.depth, 0) + gap * Math.max(0, rows.length - 1);
  const pos = new Map(); let z = -totalD / 2; let halfW = 0;
  for (const r of rows) {
    for (const it of r.items) pos.set(it.key, new THREE.Vector2(it.x - r.width / 2, z + r.depth / 2));
    halfW = Math.max(halfW, r.width / 2);
    z += r.depth + gap;
  }
  return { pos, halfW, halfD: totalD / 2 };
}
