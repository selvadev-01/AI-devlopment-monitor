// The nemesis on screen: a dark core with a glowing rim, a crown of spikes in its story's shape and
// colour, one burning eye, and a name plate with its level and health. It hovers over the failing
// worlds, and every few seconds a tendril reaches down to feed on one. Driven by game.js with the
// moments from nemesis.js: rise, return, grow, wound, fall, escape.
import * as THREE from 'three';
import { glowSprite, makeLabel, ease } from '../fx.js';
import { nemesisOf } from './nemesis.js';

const RIM_VERT = /* glsl */`
  varying vec3 vN; varying vec3 vV;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;
const RIM_FRAG = /* glsl */`
  uniform vec3 uCol; uniform float uHot; uniform float uTime;
  varying vec3 vN; varying vec3 vV;
  void main() {
    float rim = pow(clamp(1.0 - dot(vN, vV), 0.0, 1.0), 2.6); // clamped: a NaN here would bloom the whole screen black
    float vein = 0.5 + 0.5 * sin(vN.y * 18.0 + uTime * 1.7) * sin(vN.x * 14.0 - uTime * 1.1);
    vec3 c = vec3(0.012, 0.01, 0.016) + uCol * (rim * 1.4 + vein * rim * 0.6) + vec3(1.0) * uHot * rim;
    gl_FragColor = vec4(c, 1.0);
  }`;
const UP_AWAY = new THREE.Vector3(0, 1, -0.4);

export class Villain {
  constructor(theme, story) {
    this.t = theme;
    this.spec = nemesisOf(story);
    this.color = new THREE.Color(this.spec.color);
    this.g = new THREE.Group();
    this.mat = new THREE.ShaderMaterial({ vertexShader: RIM_VERT, fragmentShader: RIM_FRAG, uniforms: { uCol: { value: this.color.clone() }, uHot: { value: 0 }, uTime: { value: 0 } } });
    this.core = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), this.mat);
    this.g.add(this.core);
    // the crown: spikes around the equator, a few above and below
    this.spikes = new THREE.Group();
    this.spikeGeo = new THREE.ConeGeometry(0.16, this.spec.spikeLen, 6);
    this.spikeGeo.translate(0, 0.5 + this.spec.spikeLen / 2, 0);
    this.spikeMat = new THREE.MeshBasicMaterial({ color: this.color.clone().multiplyScalar(0.55) });
    const n = this.spec.spikes;
    for (let i = 0; i < n; i++) {
      const s = new THREE.Mesh(this.spikeGeo, this.spikeMat);
      const tilt = i % 3 === 0 ? 0.55 : i % 3 === 1 ? -0.35 : 0;
      s.rotation.set(0, (i / n) * Math.PI * 2, Math.PI / 2 + tilt);
      this.spikes.add(s);
    }
    this.g.add(this.spikes);
    this.eye = glowSprite(this.color.clone().lerp(new THREE.Color('#ffffff'), 0.35), 0.9, 1);
    this.eye.position.set(0, 0.15, 0.95);
    this.aura = glowSprite(this.color, 6, 0.18);
    this.g.add(this.eye, this.aura);
    this.label = makeLabel('', '#' + this.color.getHexString(), 'module-label nemesis-label');
    this.label.position.set(0, 2.6, 0);
    this.g.add(this.label);
    this.g.visible = false;
    theme.root.add(this.g);

    this.pos = new THREE.Vector3();
    this.goal = new THREE.Vector3();
    this.jit = new THREE.Vector3();
    this.size = 0;       // current scale factor (appears / falls)
    this.want = 0;       // 1 while present
    this.level = 1;
    this.hp = 100;
    this.hot = 0;        // white flash on a hit
    this.jolt = 0;       // flinch
    this.leaving = 0;    // escape: drifts up and away
    this.feedT = 2;
  }

  get present() { return this.g.visible && this.want > 0; }

  /** Where it hovers: above the failing worlds, else above the core of the galaxy. */
  aim() {
    const t = this.t;
    const recs = [...t.model.failing].map((id) => t.records.get(id)).filter(Boolean);
    this.goal.set(0, 0, 0);
    if (recs.length) {
      for (const r of recs) this.goal.add(r.world);
      this.goal.divideScalar(recs.length);
    }
    this.goal.y += this.radius() * 1.6 + 6; // close over its prey, so the usual views catch it
    return recs;
  }

  /**
   * Turn the camera to it for a few seconds (its rise, its fall): from below and to the side, so it
   * looms. Not while the user flies, or while another shot (a warp) has the camera.
   */
  frame(seconds, at = null) {
    const t = this.t;
    if (t.piloting || t.warp || (t.shot && !t.shot.villain)) return;
    const side = new THREE.Vector3();
    t.shot = {
      t: 0, dur: seconds, villain: true, hold: true,
      fn: (s, dt, c, ctl) => {
        const p = at || this.pos; const r = this.radius();
        side.set(c.position.x - p.x, 0, c.position.z - p.z);
        if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
        side.normalize().multiplyScalar(r * 6.5);
        const want = side.add(p); want.y = p.y - r * 0.8;
        c.position.lerp(want, 1 - Math.exp(-dt * 1.6));
        ctl.target.lerp(p, 1 - Math.exp(-dt * 2.2));
        side.set(0, 0, 0);
        return true;
      },
    };
  }

  radius() { return Math.max(6, this.t.galaxyR * 0.022) * (1 + Math.min(6, this.level - 1) * 0.18); }

  renderLabel() {
    const el = this.label.element;
    const name = document.createElement('b'); name.textContent = `${this.spec.name} · Lv ${this.level}`;
    const bar = document.createElement('i'); const fill = document.createElement('u');
    fill.style.width = `${Math.max(0, Math.min(100, this.hp))}%`;
    bar.append(fill);
    el.replaceChildren(name, bar);
  }

  /** A moment from nemesis.js. */
  play(mo) {
    const t = this.t;
    this.level = Math.max(1, mo.level || this.level); this.hp = mo.hp;
    switch (mo.kind) {
      case 'rise': case 'return':
        this.aim();
        this.pos.copy(this.goal).y += this.radius() * 4; // it descends into place
        this.want = 1; this.leaving = 0; this.size = 0; this.g.visible = true;
        t.shake = Math.max(t.shake, 0.45);
        t.ring(() => this.pos, this.color, 2, this.radius() * 10, 2.2);
        t.ring(() => this.pos, this.color, 2, this.radius() * 16, 3, true);
        this.frame(5);
        break;
      case 'show': // already in the fight (a reload, a story switch): just be there
        this.aim(); this.pos.copy(this.goal); this.size = 0.6; this.want = 1; this.leaving = 0; this.g.visible = true;
        break;
      case 'grow':
        if (!this.g.visible) { this.aim(); this.pos.copy(this.goal); this.size = 0; } // a reload mid-fight
        this.want = 1; this.leaving = 0; this.g.visible = true;
        t.ring(() => this.pos, this.color, this.radius() * 2, this.radius() * 9, 1.6);
        t.shake = Math.max(t.shake, 0.25);
        break;
      case 'wound':
        if (!this.present) break;
        this.hot = 1; this.jolt = 1;
        t.laserBolt(() => t.ship.position, () => this.pos, this.color.clone().lerp(new THREE.Color('#ffffff'), 0.6), 0.35);
        t.burst(() => this.pos, this.color, { count: 60, reach: this.radius() * 0.8, seconds: 0.9, size: 0.5 });
        break;
      case 'fall': {
        if (!this.g.visible) break;
        this.hot = 1; this.want = 0;
        const at = this.pos.clone();
        t.burst(() => at, this.color, { count: 320, reach: this.radius() * 3, seconds: 2.2, size: 0.8 });
        t.burst(() => at, new THREE.Color('#ffffff'), { count: 120, reach: this.radius() * 1.6, seconds: 1.2, size: 0.6 });
        t.ring(() => at, new THREE.Color('#ffffff'), this.radius(), this.radius() * 20, 2.4, true);
        t.shake = Math.max(t.shake, 0.6);
        t.hitStop = 0.25; // the world holds its breath
        this.frame(3.5, at);
        break;
      }
      case 'escape':
        if (this.g.visible) { this.leaving = 0.001; this.want = 0; }
        break;
      default: break;
    }
    this.renderLabel();
  }

  update(dt, time) {
    if (!this.g.visible) return;
    const t = this.t;
    const recs = this.aim();
    if (this.leaving > 0) { // it flees up and out of the galaxy
      this.leaving += dt;
      this.goal.copy(this.pos).addScaledVector(UP_AWAY, this.radius() * 6);
    }
    this.pos.lerp(this.goal, Math.min(1, dt * (this.leaving ? 0.9 : 0.6)));
    const rate = this.want ? 0.7 : this.leaving ? 0.35 : 1.6;
    this.size += (this.want - this.size) * Math.min(1, dt * rate);
    if (this.size < 0.01 && !this.want) { this.g.visible = false; this.leaving = 0; return; }
    // like the ships, it keeps a readable size on screen from far away
    const seen = Math.max(this.radius(), t.engine.camera.position.distanceTo(this.pos) * 0.035);
    const r = seen * ease.outCubic(Math.max(0, Math.min(1, this.size)));
    this.hot = Math.max(0, this.hot - dt * 2.5);
    this.jolt = Math.max(0, this.jolt - dt * 3);
    this.g.position.copy(this.pos);
    if (this.jolt) this.g.position.add(this.jit.set(Math.sin(time * 70), Math.cos(time * 53), 0).multiplyScalar(this.jolt * r * 0.12));
    this.g.scale.setScalar(r * (1 + Math.sin(time * 1.3) * 0.03));
    const cam = t.engine.camera.position;
    this.g.lookAt(cam.x, this.pos.y, cam.z); // the eye watches you
    this.spikes.rotation.y += dt * 0.25;
    this.spikes.rotation.z = Math.sin(time * 0.4) * 0.12;
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uHot.value = this.hot;
    this.eye.material.opacity = 0.7 + 0.3 * Math.sin(time * 2.4);
    this.aura.material.opacity = 0.14 + 0.06 * Math.sin(time * 1.1);
    this.label.visible = this.want > 0 && !this.leaving;
    // it feeds: a tendril reaches down to a failing world every few seconds
    if (this.want && recs.length && (this.feedT -= dt) <= 0) {
      this.feedT = 3 + Math.random() * 3;
      const rec = recs[Math.floor(Math.random() * recs.length)];
      t.laserBolt(() => this.pos, () => rec.world, this.color.clone().multiplyScalar(0.7), 0.9);
    }
  }

  dispose() {
    this.label.element.remove();
    this.g.removeFromParent();
    this.core.geometry.dispose(); this.mat.dispose(); this.spikeGeo.dispose(); this.spikeMat.dispose();
    this.eye.material.dispose(); this.aura.material.dispose();
  }
}
