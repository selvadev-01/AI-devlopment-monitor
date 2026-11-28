// The flight plan of pilot mode: START at the station, a waypoint for every star system Claude works
// in (in the order it gets there), and the END: the Front, where the tests live (or the failing
// worlds). Clear the waypoints in order; at the Front the final battle is fought against the
// story's nemesis, and the real test result decides it. Then fly home to close the route.
// The path is drawn as a glowing line through the stops: flown part dim, the way ahead gold with
// dashes flowing forward, the last leg to the Front red.
import * as THREE from 'three';
import { makeLabel, ringTexture } from '../fx.js';

export const MAX_WAYPOINTS = 6;
const DIV = 240; // samples along the path

const VERT = /* glsl */`
  varying float vT; varying float vRim;
  void main() {
    vT = uv.x;                                   // a tube's u runs along the path
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vRim = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = /* glsl */`
  uniform float uTime; uniform float uDone; uniform float uRed; uniform float uLen;
  varying float vT; varying float vRim;
  void main() {
    float core = 0.35 + 0.65 * vRim;                                                      // brighter down the middle
    if (vT < uDone) { gl_FragColor = vec4(vec3(0.55, 0.6, 0.7) * 0.25 * core, 0.3); return; }   // flown
    float dash = step(0.45, fract(vT * uLen - uTime * 0.9));                              // flowing forward
    vec3 gold = vec3(1.0, 0.82, 0.45); vec3 red = vec3(1.0, 0.3, 0.24);
    vec3 c = mix(gold, red, step(uRed, vT));
    gl_FragColor = vec4(c * (0.35 + 0.8 * dash) * core, 0.5 + 0.4 * dash);
  }`;

const nameOf = (s) => String(s || '').split('/').slice(-2).join(' / ');

export class Route {
  constructor(campaign) {
    this.c = campaign;
    this.t = campaign.t;
    this.stops = [];       // { kind: start|way|end, sys?, name, pos: Vector3, done, label }
    this.line = null;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      uniforms: { uTime: { value: 0 }, uDone: { value: 0 }, uRed: { value: 1 }, uLen: { value: 40 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.beacon = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(), color: 0xffd27a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.t.root.add(this.beacon);
    this.finished = false;
  }

  get s() { return Math.min(3, this.c.s); } // the ship's on-screen scale is huge while the camera is far: not for distances

  /** The Front: the failing worlds' system, else the tests' system, else the galactic core. */
  front() {
    const t = this.t;
    const failing = [...t.model.failing].map((id) => t.records.get(id)).find(Boolean);
    if (failing) return { pos: failing.sys.pos.clone(), name: `The Front · ${nameOf(failing.sys.name)}` };
    const a = t.testAnchor();
    if (a.lengthSq() > 1) return { pos: a.clone(), name: 'The Front · tests' };
    return { pos: new THREE.Vector3(), name: 'The Front · galactic core' };
  }

  /**
   * A new flight plan: the systems Claude has already worked in this mission, then the Front.
   * fromShip: start where the ship is (a new mission mid-flight), else at the station.
   */
  build(fromShip = false) {
    this.clear();
    this.finished = false;
    const t = this.t;
    this.stops.push({ kind: 'start', name: fromShip ? 'Start' : 'Start · Station', pos: (fromShip ? t.ship.position : t.dockPoint()).clone(), done: true });
    const seen = [];
    for (const id of [...t.model.visited, ...t.model.modified.keys(), ...t.model.created]) {
      const sys = t.records.get(id)?.sys;
      if (sys && !seen.includes(sys)) seen.push(sys);
    }
    for (const sys of seen.slice(-MAX_WAYPOINTS)) this.addWay(sys);
    const f = this.front();
    this.stops.push({ kind: 'end', name: f.name, pos: f.pos, done: false });
    this.redraw();
  }

  addWay(sys) {
    const at = this.stops.findIndex((x) => x.kind === 'end');
    const stop = { kind: 'way', sys, name: nameOf(sys.name), pos: sys.pos.clone(), done: false };
    if (at < 0) this.stops.push(stop); else this.stops.splice(at, 0, stop);
  }

  /** Claude moved into a system: it joins the route (before the Front) if it is new. */
  extend(sys) {
    if (!sys || this.finished) return false;
    if (this.stops.some((x) => x.sys === sys)) return false;
    if (this.ways.length >= MAX_WAYPOINTS) return false;
    this.addWay(sys);
    this.redraw();
    return true;
  }

  /** The stop to fly to now (null when the route is flown). */
  next() { return this.stops.find((x) => !x.done) || null; }
  get ways() { return this.stops.filter((x) => x.kind === 'way'); }
  get waysDone() { return this.ways.filter((x) => x.done).length; }
  radius(stop) { return stop.kind === 'way' ? Math.max(16 * this.s, stop.sys.extent * 0.7) : 22 * this.s; }

  /** Rebuild the path line and the stop labels. */
  redraw() {
    this.line?.removeFromParent(); this.line?.geometry.dispose(); this.line = null;
    for (const st of this.stops) { st.label?.element.remove(); st.label?.removeFromParent(); }
    const lift = new THREE.Vector3(0, 10, 0);
    const pts = this.stops.map((x) => x.pos.clone().add(lift));
    if (pts.length < 2) return;
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    // a tube, not a 1px line: the pilot has to see it from the cockpit
    const g = new THREE.TubeGeometry(curve, DIV, 1.1, 6, false);
    this.line = new THREE.Mesh(g, this.mat);
    this.line.frustumCulled = false;
    this.t.root.add(this.line);
    // the tube's u is arc length; a stop sits at curve parameter i/n: map one to the other
    const lengths = curve.getLengths(DIV);
    const len = lengths[DIV] || 1;
    const n = this.stops.length - 1;
    const at = (i) => lengths[Math.round((i / n) * DIV)] / len;
    this.mat.uniforms.uLen.value = Math.max(10, len / 24); // a dash every ~24 units
    this.mat.uniforms.uRed.value = at(n - 1); // the last leg, into the Front
    let w = 0;
    this.stops.forEach((st, i) => {
      st.t = at(i);
      const text = st.kind === 'start' ? 'START' : st.kind === 'end' ? 'FINAL BATTLE' : `${++w} · ${st.name}`;
      const color = st.kind === 'end' ? '#ff5a4a' : st.kind === 'start' ? '#bff3ff' : '#ffd27a';
      st.label = makeLabel(text, color, `module-label route-label route-${st.kind}`);
      st.label.position.copy(st.pos).add(lift).y += 6 * this.s;
      st.label.userData = { always: true };
      this.t.root.add(st.label);
    });
    this.progress();
  }

  progress() {
    const last = [...this.stops].reverse().find((x) => x.done);
    this.mat.uniforms.uDone.value = last ? last.t : 0;
    for (const st of this.stops) st.label?.element.classList.toggle('done', Boolean(st.done) && st.kind !== 'start');
  }

  /**
   * Per frame: the beacon on the next stop, and clearing a stop when the pilot flies through.
   * Returns 'way' (a waypoint cleared) or 'front' (arrived at the Front) once, else null.
   */
  update(dt) {
    this.mat.uniforms.uTime.value += dt;
    const nx = this.next();
    if (!nx) { this.beacon.material.opacity = 0; return null; }
    if (nx.kind === 'end' && (this.frontT = (this.frontT || 0) + dt) > 1) { // the Front moves to the failing worlds
      this.frontT = 0;
      const f = this.front();
      if (f.pos.distanceTo(nx.pos) > 1) { nx.pos.copy(f.pos); nx.name = f.name; this.redraw(); }
    }
    const r = this.radius(nx);
    this.beacon.position.copy(nx.pos).y += 10;
    this.beacon.scale.setScalar(r * 2);
    this.beacon.material.color.set(nx.kind === 'end' ? 0xff5a4a : 0xffd27a);
    this.beacon.material.opacity = 0.3 + 0.2 * Math.sin(this.t.engine.now * 3);
    if (this.t.ship.position.distanceTo(nx.pos) > r + 10 * this.s) return null;
    nx.done = true;
    this.progress();
    this.t.ring(() => nx.pos, this.beacon.material.color.clone(), r * 0.5, r * 3, 1.2, true);
    return nx.kind === 'end' ? 'front' : 'way';
  }

  /** The final battle is won: the route is flown. */
  finish() {
    this.finished = true;
    for (const st of this.stops) st.done = true;
    this.progress();
  }

  /** One line for the objective panel. */
  summary() {
    const nx = this.next();
    const ways = this.ways.length;
    if (this.finished) return 'Route flown. Final battle won.';
    if (!nx) return 'At the Front. The final battle comes with the tests.';
    if (nx.kind === 'end') return `Waypoints ${ways}/${ways} · next: ${nx.name}`;
    return `Waypoint ${this.waysDone + 1}/${ways} · next: ${nx.name}`;
  }

  clear() {
    this.line?.removeFromParent(); this.line?.geometry.dispose(); this.line = null;
    for (const st of this.stops) { st.label?.element.remove(); st.label?.removeFromParent(); }
    this.stops = [];
  }

  dispose() {
    this.clear();
    this.mat.dispose();
    this.beacon.removeFromParent(); this.beacon.material.dispose();
  }
}
