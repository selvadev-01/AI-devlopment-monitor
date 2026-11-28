// Galaxy theme: modules are star systems, files are planets, Claude is a ship.
import * as THREE from 'three';
import {
  Animator, KIND_COLORS, AGENT_COLORS, ease, glowSprite, ringTexture, loadTex, dustTexture, skySphere, dotTexture, nebulaTexture, starfield, makeLabel, hash, rng, disposeTree, declutterLabels,
} from '../fx.js';
import { ScoutManager } from '../scouts.js';
import { displayName } from '../model.js';
import { makeTrail } from './neural.js';
import { CaptainsLog } from './story.js';
import { storyById, DEFAULT_STORY } from './stories/index.js';
import { SceneDirector } from './scenes.js';
import { AutoDirector, AUTO_ID } from './stories/auto.js';
import { GameLayer } from '../game/game.js';

const WARP_MIN = 70;          // a flight longer than this to another system is a warp jump
const STREAKS = 140;          // warp star streaks around the ship
const TEST_MODULES = ['tests', 'test', '__tests__', 'spec', 'specs', 'e2e'];
const SCALE = 1.7; // planet size + orbit radius multiplier, keeps planets readable from the overview
const LITE_FILES = 300; // Lite "auto": projects with more files than this draw idle files as stars
const LITE_ORBITS = 36;   // Lite mode: orbit rings drawn per star system at most
const HOVER_HOLD = 3;   // seconds a hovered star stays a planet after the pointer leaves

// Lite mode: every idle file is one point of light, all in a single draw call
const STAR_VERT = /* glsl */`
  uniform float uTime;
  attribute float size; attribute float phase; attribute vec3 color; varying vec3 vC; varying float vTw;
  void main() {
    vC = color;
    // every star twinkles at its own pace
    vTw = 0.75 + 0.25 * sin(uTime * (1.3 + fract(phase * 7.1) * 2.4) + phase * 6.283);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size > 0.0 ? clamp(size * 300.0 / -mv.z, 2.0, 18.0) : 0.0;
    gl_Position = projectionMatrix * mv;
  }`;
const STAR_FRAG = /* glsl */`
  varying vec3 vC; varying float vTw;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    if (d > 0.5) discard;
    float core = exp(-d * d * 180.0);            // a hot pin-point core
    float halo = exp(-d * d * 18.0) * 0.45;      // and the soft glow around it
    float spike = (exp(-abs(p.x) * 60.0) + exp(-abs(p.y) * 60.0)) * exp(-d * 9.0) * 0.18; // faint diffraction cross
    float a = (core + halo + spike) * vTw;
    gl_FragColor = vec4(mix(vC, vec3(1.0), core * 0.6) * a * 1.6, a);
  }`;
// star colours by temperature (blue giants .. orange dwarfs), most of them white-yellow like the real sky
const STAR_TEMPS = ['#9bb0ff', '#aabfff', '#cad7ff', '#f8f7ff', '#fff4ea', '#fff4ea', '#ffe8c8', '#ffd2a1', '#ffbd6f'].map((h) => new THREE.Color(h));
const C = (hex) => new THREE.Color(hex);
const COL = {
  read: C(KIND_COLORS.read), edit: C(KIND_COLORS.edit), create: C(KIND_COLORS.create), bash: C(KIND_COLORS.bash),
  ok: C(KIND_COLORS.ok), fail: C(KIND_COLORS.fail), search: C(KIND_COLORS.search), white: C('#ffffff'), black: C('#000000'),
  engine: C('#7fe8ff'),
};

const PLANET_VERT = /* glsl */`
  varying vec3 vN; varying vec3 vW; varying vec3 vO; varying vec2 vUv;
  void main() {
    vO = position;
    vUv = uv;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    vN = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

// Surface texture (6 planet types, generated with ComfyUI) + soft terminator + drifting clouds,
// with the module colour as a light tint and as the atmosphere rim.
const PLANET_FRAG = /* glsl */`
  uniform vec3 uA; uniform vec3 uHi; uniform vec3 uStar;
  uniform float uHiAmt; uniform float uTime; uniform float uClouds; uniform float uTint; uniform float uSpin; uniform float uCity;
  uniform float uInfest; uniform vec3 uInfestCol;
  uniform float uBarren; uniform float uLife;
  uniform float uHue; uniform float uSat; uniform vec2 uOff; uniform vec3 uAtmo; uniform float uAtmoAmt; uniform float uSpec;
  uniform sampler2D uMap; uniform sampler2D uCloudMap;
  varying vec3 vN; varying vec3 vW; varying vec3 vO; varying vec2 vUv;
  vec3 hueRotate(vec3 c, float a) {
    const vec3 k = vec3(0.57735);
    float ca = cos(a);
    return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
  }
  void main() {
    // each world shifts the shared texture: its own longitude, hue and saturation
    vec2 uv = vec2(vUv.x + uOff.x, mix(vUv.y, 1.0 - vUv.y, uOff.y));
    vec3 base = texture2D(uMap, uv).rgb;
    base = hueRotate(base, uHue);
    float lum0 = dot(base, vec3(0.299, 0.587, 0.114));
    base = max(mix(vec3(lum0), base, uSat), 0.0);
    base = mix(base, base * uA * 1.8, uTint);
    vec3 N = normalize(vN);
    vec3 L = normalize(uStar - vW);
    vec3 V = normalize(cameraPosition - vW);
    float day = smoothstep(-0.12, 0.55, dot(N, L));
    vec3 col = base * (0.2 + day * 0.85); // night side keeps some light, so planets never read as black dots
    // terraforming (a story mark): a barren grey-brown rock, with seas and green land spreading in
    // patches as uLife grows; clouds and air come with the life
    float alive = 1.0;
    if (uBarren > 0.001) {
      float g = dot(col, vec3(0.299, 0.587, 0.114));
      vec3 dead = vec3(g) * vec3(1.0, 0.9, 0.78) * 0.85;
      float hgt = texture2D(uCloudMap, vec2(uv.x * 2.0 + 0.13, uv.y)).g;
      float lit = 0.18 + day * 0.85;
      vec3 land = mix(vec3(0.08, 0.42, 0.14), vec3(0.3, 0.58, 0.2), hgt) * lit;
      vec3 living = mix(land, vec3(0.05, 0.2, 0.5) * lit, smoothstep(0.47, 0.41, hgt));
      float grow = texture2D(uCloudMap, vec2(uv.x * 4.0 + 0.61, uv.y)).r;
      float cover = smoothstep(1.0 - uLife, 1.0 - uLife + 0.14, grow) * step(0.001, uLife);
      col = mix(col, mix(dead, living, cover), uBarren);
      alive = mix(1.0, uLife, uBarren);
    }
    float cl = smoothstep(0.5, 0.9, texture2D(uCloudMap, vUv * vec2(1.0, 1.0) + vec2(uTime * uSpin, 0.0)).r) * max(uClouds, uBarren * 0.45) * alive;
    col = mix(col, vec3(0.78, 0.8, 0.84) * (0.03 + day * 0.8), cl * 0.7);
    // colonised world (Claude changed this file): clustered city lights, brightest on the night side
    vec3 cell = floor(vO * 26.0);
    float h = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    float region = fract(sin(dot(floor(vO * 4.0), vec3(7.13, 157.1, 113.7))) * 43758.5453);
    float spot = smoothstep(0.34, 0.06, length(fract(vO * 26.0) - 0.5));
    float city = step(0.76, h) * step(0.38, region) * spot * (1.0 - day * 0.85) * uCity;
    col += vec3(1.0, 0.72, 0.38) * city * 1.5;
    // infested world (a story mark): glowing veins that pulse across the surface
    if (uInfest > 0.001) {
      float n = texture2D(uCloudMap, vec2(uv.x * 3.0 + 0.37, uv.y)).r;
      float n2 = texture2D(uCloudMap, vec2(uv.x * 5.0 + 0.71, uv.y)).g;
      float vein = (1.0 - smoothstep(0.0, 0.045, abs(n - 0.5))) + (1.0 - smoothstep(0.0, 0.03, abs(n2 - 0.5))) * 0.6;
      float pulse = 0.55 + 0.45 * sin(uTime * 3.0 + uv.x * 25.0 + uv.y * 9.0);
      col = mix(col, col * vec3(0.55, 0.4, 0.4), uInfest * 0.5);
      col += uInfestCol * vein * pulse * uInfest * 1.6;
    }
    float rim = pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 3.0); // clamped: dot can pass 1.0 and pow(<0) is NaN, which bloom spreads to black
    col += uA * rim * (0.1 + day * 0.55);
    // atmosphere: a soft limb glow in the world's own air colour, strongest on the lit side
    float limb = pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 2.2);
    col += mix(uAtmo, vec3(0.45, 0.75, 1.0), uBarren * alive) * limb * mix(uAtmoAmt, 0.04 + alive * 0.6, uBarren) * (0.15 + day * 0.85);
    // sun glint on water (blue-dominant texels only)
    float water = smoothstep(0.02, 0.12, base.b - max(base.r, base.g * 0.9));
    col += vec3(1.0, 0.96, 0.9) * pow(max(dot(reflect(-L, N), V), 0.0), 36.0) * uSpec * water * day;
    col += uHi * uHiAmt * (0.12 + rim * 1.8); // state colour mostly at the edge, so the surface stays visible
    gl_FragColor = vec4(col, 1.0);
  }`;

const RING_VERT = /* glsl */`
  varying vec2 vP;
  void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const RING_FRAG = /* glsl */`
  uniform vec3 uA; uniform float uSeed;
  varying vec2 vP;
  void main() {
    float r = (length(vP) - 1.45) / 0.95;
    if (r < 0.0 || r > 1.0) discard;
    float bands = 0.5 + 0.5 * sin(r * 38.0 + uSeed) * sin(r * 11.0 + uSeed * 2.0);
    float gap = smoothstep(0.0, 0.05, abs(r - 0.62));
    float a = (0.35 + bands * 0.65) * gap * smoothstep(0.0, 0.18, r) * smoothstep(1.0, 0.55, r) * 0.32;
    vec3 c = mix(vec3(0.86, 0.8, 0.7), uA, 0.35) * (0.55 + bands * 0.45);
    gl_FragColor = vec4(c, a);
  }`;

// A world's look says what kind of file it is (see planetType); size says how big it is.
const PLANET_TYPES = {
  gas: { map: 'planet_gas', clouds: 0, tint: 0.16, ring: true, grow: 1.3, atmo: '#ffd9a8', atmoAmt: 0.35, spec: 0 },     // config, data
  rock: { map: 'planet_rock', clouds: 0, tint: 0.2, ring: false, grow: 1, atmo: '#b8c4d6', atmoAmt: 0.12, spec: 0 },    // services, back end
  ice: { map: 'planet_ice', clouds: 0.2, tint: 0.4, ring: false, grow: 0.9, atmo: '#bfe8ff', atmoAmt: 0.4, spec: 0.4 }, // tests
  lava: { map: 'planet_lava', clouds: 0, tint: 0.1, ring: false, grow: 1.1, atmo: '#ff8a4a', atmoAmt: 0.45, spec: 0 },  // entry points
  ocean: { map: 'planet_ocean', clouds: 0.55, tint: 0.1, ring: false, grow: 1, atmo: '#7cc4ff', atmoAmt: 0.55, spec: 0.9 }, // UI
  desert: { map: 'planet_desert', clouds: 0.25, tint: 0.14, ring: false, grow: 0.95, atmo: '#ffcf8a', atmoAmt: 0.3, spec: 0 }, // utils, shared
};

/**
 * Which kind of world a file becomes. The file name decides (its role: .service, .dto, a test, a
 * component...), not its folder, so one system holds a mix of worlds; files whose name says nothing
 * get a stable mix weighted towards rocky and desert worlds.
 */
export function planetType(id) {
  const p = id.toLowerCase();
  const name = p.split('/').pop();
  if (/(^|\/)(__tests__|e2e)\/|[._-](test|spec|e2e)\.[a-z]+$/.test(p) || /^tests?\//.test(p)) return 'ice';
  if (/\.(json|ya?ml|toml|ini|env|lock|sql|prisma|graphql|gql|csv|xml|md)$/.test(name) || /(config|settings|constants?|schema|migration|\.dto|\.entity|types?\.|interfaces?\.|enums?\.|model)/.test(name)) return 'gas';
  if (/^(index|main|app|server|cli|bootstrap)\.[a-z]+$/.test(name) || /\.module\.[a-z]+$/.test(name)) return 'lava';
  if (/\.(tsx|jsx|vue|svelte|astro|html|css|scss|sass|less)$/.test(name)) return 'ocean';
  if (/(util|helper|format|parse|hash|date|string|math|validat)/.test(name)) return 'desert';
  if (/(service|repositor|controller|handler|router?|routes|guard|middleware|resolver|gateway|processor|job|worker|client|store|hook)/.test(name)) return 'rock';
  const r = hash(id + 'type');
  return r < 0.34 ? 'rock' : r < 0.6 ? 'desert' : r < 0.8 ? 'ocean' : 'gas';
}

export class GalaxyTheme {
  constructor(engine) {
    this.engine = engine;
    this.COL = COL; // shared palette for the stories
    this.root = new THREE.Group();
    this.anim = new Animator();
    this.records = new Map();
    this.systems = new Map();
    this.labels = [];
    this.focusDistance = 55;
    this.followDistance = 24; // camera distance when riding with a ship (ship switcher)
    this.bloom = { strength: 0.75, radius: 0.5, threshold: 0.78 }; // only stars and glows bloom: a lit ice or cloudy planet must not turn into a white ball
    this.timeU = { value: 0 };                                     // shared by every planet's cloud drift
    this.fog = null;
    this.home = { position: new THREE.Vector3(0, 160, 320) };
    this.planetGeo = new THREE.SphereGeometry(1, 40, 28);
    this.zero = new THREE.Vector3();
    this.shipGoal = new THREE.Vector3();
    this.tmp = new THREE.Vector3();
    this.dir = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.q0 = new THREE.Quaternion();
    this.fwd = new THREE.Vector3();
    this.shakeOff = new THREE.Vector3();
    this.shake = 0;
    this.shot = null;   // directed camera shot (warp chase, victory crane), see direct()
    this.warp = null;   // active warp jump
    this.shipSys = null;
    this.shipSpeed = 0;
    this.shipScaleNow = 1.1;
  }

  // ------------------------------------------------------------------ build
  build(model) {
    this.model = model;
    // Lite mode: only the files Claude works with are 3D planets; the rest are stars on their orbits
    const lm = this.engine.liteMode || 'auto';
    this.lite = lm === 'on' || (lm === 'auto' && (this.engine.lowEnd || model.nodes.size > LITE_FILES));
    if (this.lite) this.planetGeo = new THREE.SphereGeometry(1, 24, 16); // the few planets shown can be simpler
    this.maxPolar = 1.25; // never edge-on: labels of systems on one line would stack up
    this.layoutSystems();
    this.home.position.set(0, this.galaxyR * 0.85, this.galaxyR * 0.9);

    this.ambient = new THREE.AmbientLight(0x8090b0, 0.5);
    this.root.add(this.ambient);
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(0.3, 1, 0.2);
    this.root.add(sun);

    this.sky = skySphere('sky_space', 5200, 0x9aa3b8); // follows the camera (see update), so it is never cut by the far plane
    this.root.add(this.sky);
    this.stars = starfield(2500, this.galaxyR * 6, 0.6);
    this.stars.material.opacity = 0.6;
    this.root.add(this.stars);
    this.buildNebulae();
    this.buildCore();
    this.scenery = new SceneDirector(this); // every story has its own sky, weather and signature effect

    for (const sys of this.systems.values()) this.buildSystem(sys);
    // Big projects: one label per top folder (its slice of the disc) for the far view.
    this.grouped = this.sectors.length < this.systems.size;
    if (this.grouped) {
      for (const sec of this.sectors) {
        const label = makeLabel(sec.t, sec.color, 'module-label top');
        label.position.set(Math.cos(sec.mid) * sec.r, 40, Math.sin(sec.mid) * sec.r);
        label.userData = { top: true };
        this.root.add(label);
        this.labels.push(label);
      }
    }
    for (const node of model.nodes.values()) this.addPlanet(node);
    if (this.lite) this.buildLite();
    this.buildStation();
    this.buildShip();
    this.buildWarp();
    this.log = new CaptainsLog(this.engine.container, this.engine.reducedMotion);
    this.scouts = new ScoutManager(this, {
      make: (color) => {
        const ship = this.makeShip(color, 0.85); // close to the main ship's size, so subagents read as ships too
        const trail = makeTrail(70, color);
        const streaks = this.makeStreaks(60, color, 0.55);
        this.root.add(streaks.lines);
        this.launch(color); // an escort leaves the mothership
        return {
          obj: ship, trail, streaks, prev: new THREE.Vector3(), speed: 0, flown: null, travel: 0,
          dispose: () => {
            disposeTree(ship); trail.line.geometry.dispose(); trail.line.material.dispose();
            streaks.lines.removeFromParent(); streaks.lines.geometry.dispose(); streaks.lines.material.dispose();
          },
        };
      },
      move: (s, goal, dt) => {
        this.steer(s.obj, goal, s.prev, dt, 2.2);
        s.speed = s.obj.position.distanceTo(s.prev) / Math.max(dt, 1e-3);
      },
      lift: 5,
      spread: (s) => s.obj.scale.x / 0.85, // orbits grow with the ship, so a working escort visibly circles its world
      dieSeconds: 2.6,
      onDying: (s, dt, k) => this.escortHome(s, dt, k),
    });
    this.scouts.sync(model);
    this.story = null;
    this.setStory(this.engine.storyId || DEFAULT_STORY, true);
    this.game = null;
    if (this.engine.gameOn) this.setGame(true);
  }

  /** Game mode: chapters, HUD/XP, achievements, the moments Claude needs you, pilot mode. */
  setGame(on) {
    if (on && !this.game) this.game = new GameLayer(this);
    if (!on && this.game) { this.game.dispose(); this.game = null; }
  }

  /** The user is flying the flagship (pilot mode): Claude's events no longer steer it. */
  get piloting() { return Boolean(this.game?.pilot.active); }

  /**
   * Switch the story that decorates the galaxy. The old story removes its marks; the new one
   * rebuilds its own from the model state, so a switch mid-session shows that story's view of
   * everything done so far.
   */
  setStory(id, quiet = false) {
    if (id === AUTO_ID) { // the galaxy picks the story from what Claude is doing (see stories/auto.js)
      if (!this.auto) {
        this.auto = new AutoDirector(this);
        const [first, why] = this.auto.initial();
        this.auto.lastSwitch = this.engine.now;
        this.showStory(first, quiet, why);
      }
      return;
    }
    this.auto = null;
    this.showStory(id, quiet);
  }

  showStory(id, quiet = false, why = '') {
    const Story = storyById(id);
    if (!this.story || this.story.constructor !== Story) {
      const first = !this.story;
      this.story?.detach();
      this.story = new Story(this);
      this.story.attach();
      this.scenery.set(Story.id, first); // the scene cross-fades; the first one just appears
      if (!first && !quiet && !this.game) this.storyCard(Story, why); // in game mode the chapter card speaks; one title at a time
      if (!quiet) this.log.say(`The tale turns: ${Story.title}. ${why ? `(Auto: ${why}.)` : Story.blurb}`, 'plain');
    }
    this.engine.onStoryShown?.(Story.id, Boolean(this.auto));
  }

  /** A title card across the stage when the tale turns: the story's name and why. */
  storyCard(Story, why) {
    this.card?.remove();
    const el = document.createElement('div');
    el.className = `story-card story-card-${Story.id}`;
    const h = document.createElement('strong'); h.textContent = Story.title;
    const p = document.createElement('span'); p.textContent = why ? `Auto: ${why}` : Story.blurb;
    el.append(h, p);
    this.engine.container.appendChild(el);
    this.card = el;
    el.addEventListener('animationend', () => { el.remove(); if (this.card === el) this.card = null; });
  }

  /**
   * A spiral galaxy. The top folders (frontend, backend…) run along spiral arms from the core
   * outwards, biggest systems first, on logarithmic spirals like a real galaxy. The arms share the
   * work evenly: a big folder fills two or three neighbouring arms, small folders share one, so every
   * folder stays one neighbourhood. Systems pack two or three abreast across an arm that widens
   * further out, and never overlap.
   */
  layoutSystems() {
    const mods = [...this.model.modules.values()];
    const ext = (m) => (8 + Math.sqrt(m.files.length) * 5.4) * SCALE;
    const groups = new Map();
    for (const m of mods) { const t = m.name.split('/')[0]; if (!groups.has(t)) groups.set(t, []); groups.get(t).push(m); }
    const G = [...groups.entries()].map(([t, ms]) => ({ t, ms: ms.slice().sort((p, q) => q.files.length - p.files.length), need: ms.reduce((s2, m) => s2 + ext(m) ** 2, 0) }))
      .sort((a, b) => b.need - a.need);
    const total = G.reduce((n, g) => n + g.need, 0) || 1;
    const A = mods.length <= 3 ? 2 : Math.min(6, Math.max(2, Math.round(Math.sqrt(mods.length) / 2.2) + 1));
    // deal the folders onto the arms in order, filling each arm to its share (a folder may run on into
    // the next arm, so it stays together on neighbouring arms)
    const share = total / A;
    const arms = Array.from({ length: A }, () => []);
    let a = 0; let fill = 0;
    for (const g of G) for (const m of g.ms) {
      if (fill >= share && a < A - 1) { a++; fill = 0; }
      arms[a].push(m); fill += ext(m) ** 2;
    }
    const maxExt = Math.max(10, ...mods.map(ext));
    const R0 = Math.max(50, maxExt * 1.1);
    const WIND = 1.45; // theta = theta0 + WIND * ln(r / R0): about 200 degrees from core to rim
    this.spiral = { A, R0, WIND, theta0: arms.map((_, k) => 0.4 + (k / A) * Math.PI * 2) };
    this.systems = new Map();
    const placed = [];
    let maxR = R0;
    const at = (k, r, side) => {
      const th = this.spiral.theta0[k] + WIND * Math.log(r / R0);
      return new THREE.Vector3(Math.cos(th) * r - Math.sin(th) * side, 0, Math.sin(th) * r + Math.cos(th) * side);
    };
    const free = (pos, e) => !placed.some((p) => p.pos.distanceTo(pos) < p.e + e + 10);
    // grow the arms together, one system each in turn
    const cursor = arms.map(() => R0);
    const idx = arms.map(() => 0);
    let left = mods.length;
    while (left > 0) {
      for (let k = 0; k < A; k++) {
        const m = arms[k][idx[k]];
        if (!m) continue;
        const e = ext(m);
        let r = Math.max(cursor[k], R0 * 0.8 + e * 0.5);
        let pos = null;
        for (let tries = 0; tries < 800 && !pos; tries++) {
          const W = Math.max(e * 1.2, r * 0.32); // the arm widens further out
          // try the arm's spine first, then either side of it
          for (const f of [0, 0.5, -0.5, 1, -1]) {
            const c = at(k, r, f * W + (hash(m.name + 'j') - 0.5) * e * 0.4);
            if (free(c, e)) { pos = c; break; }
          }
          if (!pos) r += 5;
        }
        pos ??= at(k, r, 0);
        pos.y = (hash(m.name) - 0.5) * 10;
        this.systems.set(m.name, { name: m.name, top: m.name.split('/')[0], arm: k, color: C(m.color), pos, extent: e, count: 0, fk: 1, tilt: (hash(m.name + 't') - 0.5) * 0.35 });
        placed.push({ pos, e });
        maxR = Math.max(maxR, pos.length() + e);
        cursor[k] = r; // the next system tries the same stretch of arm first (two or three abreast)
        idx[k]++; left--;
      }
    }
    // a label per top folder, at the middle of its part of the galaxy (the far view)
    this.sectors = G.map((g) => {
      const syss = g.ms.map((m) => this.systems.get(m.name)).filter(Boolean).sort((p, q) => p.pos.length() - q.pos.length());
      const mid = syss[Math.floor(syss.length / 2)]?.pos || new THREE.Vector3(R0, 0, 0);
      return { t: g.t, mid: Math.atan2(mid.z, mid.x), r: mid.length(), color: this.model.familyOf?.get(g.t) || g.ms[0].color };
    });
    this.galaxyR = Math.max(140, maxR + 30);
  }

  buildNebulae() {
    const tints = ['#2a8f9e', '#6b3fa0', '#2b4fa8', '#9a3f86', '#1f7a6a', '#4a3aa0'];
    this.nebulae = [];
    tints.forEach((tint, i) => {
      const m = new THREE.SpriteMaterial({ map: nebulaTexture(i + 1), color: tint, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false }); // faint: deep space stays black
      const s = new THREE.Sprite(m);
      const a = (i / tints.length) * Math.PI * 2 + 0.3;
      s.position.set(Math.cos(a) * this.galaxyR * 0.7, -30 + i * 6, Math.sin(a) * this.galaxyR * 0.7);
      s.scale.setScalar(this.galaxyR * (1.6 + hash('n' + i)));
      this.root.add(s);
      this.nebulae.push(s);
    });
  }

  /**
   * The galaxy itself: a photographic face-on spiral (generated locally with ComfyUI) on a disc under
   * the solar systems, faded at the rim, plus a light sprinkle of stars above it for depth.
   */
  buildCore() {
    const R = this.galaxyR * 1.12;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: loadTex('galaxy_disc') }, uDust: { value: dustTexture() }, uBright: { value: 0.32 }, uTint: { value: new THREE.Color(1, 1, 1) }, // dim: the spiral arms carry the shape; the tint is the story's scene
        uRep: { value: (2 * R) / 70 }, // one dust tile per ~70 world units
      },
      vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uMap; uniform sampler2D uDust; uniform float uBright; uniform vec3 uTint; uniform float uRep; varying vec2 vUv;
        void main() {
          // a light blur of the 1024px photo hides its JPEG blocks up close
          vec2 px = vec2(0.75 / 1024.0);
          vec3 c = (texture2D(uMap, vUv).rgb * 2.0 + texture2D(uMap, vUv + px).rgb + texture2D(uMap, vUv - px).rgb
                  + texture2D(uMap, vUv + vec2(px.x, -px.y)).rgb + texture2D(uMap, vUv + vec2(-px.x, px.y)).rgb) / 6.0;
          // close up, tiling dust adds the structure the photo lacks; far away mipmaps flatten it to ~1
          vec2 d = vUv * uRep;
          float n = texture2D(uDust, d).r * 0.6 + texture2D(uDust, d * 3.7 + 0.31).g * 0.4;
          float lum = max(max(c.r, c.g), c.b);
          c *= mix(1.0, n * 2.0, 0.7);
          float speck = texture2D(uDust, d * 1.9 + 0.57).b;
          c += vec3(1.0, 0.95, 0.88) * speck * smoothstep(0.03, 0.25, lum) * 0.9;
          float r = length(vUv - 0.5) * 2.0;
          float fade = 1.0 - smoothstep(0.72, 0.98, r);   // soft round edge, hides the square corners
          c *= uBright * fade * uTint;
          // keep the bright core from blowing out under bloom
          c = c / (1.0 + max(max(c.r, c.g), c.b) * 0.35);
          gl_FragColor = vec4(c, 1.0);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(R, 96), mat);
    this.disc.rotation.x = -Math.PI / 2;
    this.disc.position.y = -10;
    this.root.add(this.disc);

    // a thin sprinkle of stars in the arms, above the disc, so it is not a flat picture up close
    // dust and young stars along the spiral arms (the same arms the star systems sit on), a warm core
    const N = 7000;
    const pos = new Float32Array(N * 3); const col = new Float32Array(N * 3);
    const r = rng(0.31);
    const c = new THREE.Color(); const warm = C('#ffe2c0'); const cool = C('#a9b8ff');
    const sp = this.spiral;
    for (let i = 0; i < N; i++) {
      let rad; let ang;
      if (i < N * 0.18) { // the bulge: a dense round core
        rad = (r() ** 1.8) * sp.R0 * 1.3;
        ang = r() * Math.PI * 2;
      } else {
        const t = r() ** 0.8;
        rad = sp.R0 * 0.6 + t * (this.galaxyR * 1.05 - sp.R0 * 0.6);
        const arm = i % sp.A;
        const spread = 0.35 * (1 - t * 0.5) * (r() - 0.5) * 2 * (r() < 0.75 ? 0.5 : 1); // most dust hugs the arm
        ang = sp.theta0[arm] + sp.WIND * Math.log(Math.max(rad, 1) / sp.R0) + spread;
      }
      pos.set([Math.cos(ang) * rad, (r() - 0.5) * (rad < sp.R0 ? 14 : 5), Math.sin(ang) * rad], i * 3);
      const tt = Math.min(1, rad / this.galaxyR);
      c.copy(warm).lerp(cool, tt).multiplyScalar(0.35 + r() * 0.55);
      col.set([c.r, c.g, c.b], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.arms = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.1, map: dotTexture(), vertexColors: true, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.root.add(this.arms);
    this.root.add(glowSprite(C('#ffe2b8'), this.galaxyR * 0.18, 0.55));
    this.root.add(glowSprite(C('#fff4e0'), 16, 0.9));
  }

  buildSystem(sys) {
    sys.group = new THREE.Group();
    sys.group.position.copy(sys.pos);
    sys.group.rotation.x = sys.tilt;
    // a sun: warm white core, only a hint of the module colour in its halo
    sys.glow = glowSprite(sys.color.clone().lerp(C('#fff1d6'), 0.6), 13, 0.6);
    sys.group.add(sys.glow, glowSprite(C('#fff6e8'), 4.5, 1));
    this.root.add(sys.group);
    const label = makeLabel(displayName(sys.name), '#' + sys.color.getHexString());
    label.userData = { module: sys.name };
    label.position.set(sys.pos.x, sys.pos.y + 9 + sys.extent * 0.22, sys.pos.z); // above the orbits, not on them
    this.root.add(label);
    this.labels.push(label);
  }

  addPlanet(node) {
    const sys = this.systems.get(node.module);
    if (!sys) return null;
    const k = sys.count++;
    const orbit = (7 + Math.sqrt(k) * 5.2 + (hash(node.id) - 0.5) * 1.5) * SCALE;
    const kind = planetType(node.id);
    const type = PLANET_TYPES[kind];
    // size from lines of code: a 10-line file is a moon, a 2000-line one a giant
    const big = THREE.MathUtils.clamp((Math.log2(node.loc + 1) - 3) / 8, 0, 1);
    const size = (0.32 + big ** 1.5 * 1.75) * type.grow * SCALE;
    // every system has its own palette (hue), every world a small twist of it
    const sysHue = (hash(sys.name + 'hue') - 0.5) * 0.7;
    const mat = new THREE.ShaderMaterial({
      vertexShader: PLANET_VERT,
      fragmentShader: PLANET_FRAG,
      uniforms: {
        uA: { value: sys.color.clone() },
        uHi: { value: new THREE.Color() },
        uHiAmt: { value: 0 },
        uStar: { value: sys.pos.clone() },
        uMap: { value: loadTex(type.map) },
        uCloudMap: { value: loadTex('clouds', { color: false }) },
        uClouds: { value: type.clouds },
        uTint: { value: type.tint },
        uSpin: { value: 0.003 + hash(node.id + 's') * 0.004 },
        uCity: { value: 0 },
        uInfest: { value: 0 },
        uBarren: { value: 0 },
        uLife: { value: 0 },
        uInfestCol: { value: C('#ff4a2e') },
        uHue: { value: sysHue + (hash(node.id + 'h') - 0.5) * 0.5 },
        uSat: { value: 1 + hash(node.id + 'sat') * 0.4 },
        uOff: { value: new THREE.Vector2(hash(node.id + 'u'), hash(node.id + 'v') < 0.5 ? 0 : 1) },
        uAtmo: { value: C(type.atmo).lerp(sys.color, 0.25) },
        uAtmoAmt: { value: type.atmoAmt },
        uSpec: { value: type.spec },
        uTime: this.timeU,
      },
    });
    const mesh = new THREE.Mesh(this.planetGeo, mat);
    mesh.scale.setScalar(size);
    mesh.rotation.y = hash(node.id + 'r') * Math.PI * 2;
    mesh.userData.id = node.id;
    sys.group.add(mesh);

    if (type.ring && big > 0.45 && hash(node.id + 'ring') < 0.55) { // only big gas giants wear rings
      const ringMat = new THREE.ShaderMaterial({
        vertexShader: RING_VERT, fragmentShader: RING_FRAG,
        uniforms: { uA: { value: sys.color.clone() }, uSeed: { value: hash(node.id) * 20 } },
        transparent: true, side: THREE.DoubleSide, depthWrite: false,
      });
      const ringMesh = new THREE.Mesh(new THREE.RingGeometry(1.45, 2.4, 96, 1), ringMat);
      ringMesh.rotation.x = -Math.PI / 2 + (hash(node.id + 'tilt') - 0.5) * 0.7;
      mesh.add(ringMesh); // child: follows the planet's position and scale
    }

    const pts = [];
    for (let i = 0; i <= 128; i++) { const a = (i / 128) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * orbit, 0, Math.sin(a) * orbit)); }
    const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: sys.color.clone().lerp(COL.white, 0.5), transparent: true, opacity: 0.07, depthWrite: false }));
    sys.group.add(ring);

    const rec = {
      id: node.id, sys, mesh, ring, size, orbit, mat,
      angle: hash(node.id + 'a') * Math.PI * 2,
      speed: (0.9 / Math.sqrt(orbit)) * 0.32,
      world: new THREE.Vector3(), boost: 0, decay: 1, boostColor: new THREE.Color(), scale: 1,
      sats: [], city: 0, cityWant: 0, visited: false, // story marks: satellites + city lights (changed), bright orbit (surveyed)
      kind,
      active: !this.lite, // Lite mode: a 3D planet only while Claude works with the file
      star: (0.5 + Math.min(1.5, Math.log2(node.loc + 1) / 7)), // star size in Lite mode
    };
    this.records.set(node.id, rec);
    if (this.lite) { mesh.visible = false; ring.visible = false; if (this.stars3) this.liteDirty = true; }
    this.placePlanet(rec);
    return rec;
  }

  // ------------------------------------------------------------------ Lite mode (performance)
  buildLite() {
    this.liteDirty = false;
    // one merged orbit line per star system (instead of one per file)
    for (const sys of this.systems.values()) {
      sys.orbits?.removeFromParent(); sys.orbits?.geometry.dispose(); sys.orbits?.material.dispose();
      const all = [...this.records.values()].filter((r) => r.sys === sys).sort((a, b) => a.orbit - b.orbit);
      if (!all.length) continue;
      // a system of a thousand files would draw a thousand rings and turn into a white disc: a few
      // dozen, spread from the inner orbit to the outer one, give the same shape (active planets
      // still draw their own ring)
      const recs = all.length <= LITE_ORBITS ? all : Array.from({ length: LITE_ORBITS }, (_, i) => all[Math.round((i / (LITE_ORBITS - 1)) * (all.length - 1))]);
      const SEG = 48;
      const pos = new Float32Array(recs.length * SEG * 6);
      recs.forEach((r, k) => {
        for (let i = 0; i < SEG; i++) {
          const a0 = (i / SEG) * Math.PI * 2; const a1 = ((i + 1) / SEG) * Math.PI * 2;
          pos.set([Math.cos(a0) * r.orbit, 0, Math.sin(a0) * r.orbit, Math.cos(a1) * r.orbit, 0, Math.sin(a1) * r.orbit], (k * SEG + i) * 6);
        }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      sys.orbits = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: sys.color.clone().lerp(COL.white, 0.5), transparent: true, opacity: 0.06, depthWrite: false }));
      sys.group.add(sys.orbits);
    }
    // every file as a star, one draw call
    this.stars3?.removeFromParent(); this.stars3?.geometry.dispose(); this.stars3?.material.dispose();
    const recs = [...this.records.values()];
    this.starRecs = recs;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(recs.length * 3), 3));
    const col = new Float32Array(recs.length * 3);
    const phase = new Float32Array(recs.length);
    recs.forEach((r, i) => {
      // a real star colour, with only a hint of its system's colour
      const c = STAR_TEMPS[Math.floor(hash(r.id + 'temp') * STAR_TEMPS.length)].clone().lerp(r.sys.color, 0.12);
      col.set([c.r, c.g, c.b], i * 3);
      phase[i] = hash(r.id + 'tw');
    });
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(recs.length), 1));
    this.stars3 = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { uTime: this.timeU }, vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.stars3.frustumCulled = false;
    this.root.add(this.stars3);
    this.liteTick = 1;
    this.hoverUntil = new Map();
  }

  turnWreck(rec, dt) {
    const a = rec.wreck.pts.geometry.attributes.position.array;
    rec.wreck.seeds.forEach((s, i) => {
      s.a += dt * s.w;
      a[i * 3] = rec.world.x + Math.cos(s.a) * s.r; a[i * 3 + 1] = rec.world.y + s.y; a[i * 3 + 2] = rec.world.z + Math.sin(s.a) * s.r;
    });
    rec.wreck.pts.geometry.attributes.position.needsUpdate = true;
  }

  /** Lite mode: which files are planets now (Claude's files, the hovered one), the rest as stars. */
  updateLite(dt) {
    if (this.liteDirty) this.buildLite();
    const m = this.model;
    const hoverId = this.engine.hoverId;
    if (hoverId) this.hoverUntil.set(hoverId, this.engine.now + HOVER_HOLD);
    if ((this.liteTick += dt) > 0.4) {
      this.liteTick = 0;
      const want = new Set([...m.modified.keys(), ...m.created, ...m.failing, ...m.visited]);
      for (const a of m.agents.values()) if (a.file) want.add(a.file);
      if (this.focusId) want.add(this.focusId);
      for (const [id, until] of this.hoverUntil) { if (until > this.engine.now) want.add(id); else this.hoverUntil.delete(id); }
      for (const rec of this.records.values()) {
        const on = (want.has(rec.id) || rec.locked) && !rec.destroyed;
        if (on === rec.active) continue;
        rec.active = on;
        if (on) { // the star ignites into a planet
          rec.mesh.visible = true; rec.ring.visible = true;
          const r = rec;
          r.scale = 0;
          this.anim.add(1, (k) => { r.scale = ease.outBack(k); });
          this.ring(() => r.world, r.sys.color.clone().lerp(COL.white, 0.5), r.size, r.size * 5, 0.9);
        } else {
          rec.mesh.visible = false; rec.ring.visible = false;
        }
      }
    }
    const g = this.stars3.geometry;
    const pa = g.attributes.position.array; const sa = g.attributes.size.array;
    this.starRecs.forEach((r, i) => {
      pa[i * 3] = r.world.x; pa[i * 3 + 1] = r.world.y; pa[i * 3 + 2] = r.world.z;
      sa[i] = r.destroyed || (r.active && r.scale > 0.6) ? 0 : r.star * (0.45 + 0.55 * r.sys.fk);
    });
    g.attributes.position.needsUpdate = true; g.attributes.size.needsUpdate = true;
    for (const sys of this.systems.values()) if (sys.orbits) sys.orbits.material.opacity = 0.06 * (0.3 + 0.7 * sys.fk);
  }

  placePlanet(rec) {
    rec.mesh.position.set(Math.cos(rec.angle) * rec.orbit, 0, Math.sin(rec.angle) * rec.orbit);
    rec.mesh.updateMatrixWorld();
    rec.mesh.getWorldPosition(rec.world);
  }

  /**
   * A small cruiser in the style of the concept art: a rounded white hull (lathe profile) with dark
   * panel bands, a glass cockpit, two engine pods with glowing nozzles, and short swept wings.
   * Built from primitives so it needs no model download; the nose points at +z.
   */
  makeShip(engineColor, scale = 1) {
    const g = new THREE.Group();
    const hull = new THREE.MeshStandardMaterial({ color: 0xdfe3e8, metalness: 0.55, roughness: 0.32 });
    const panel = new THREE.MeshStandardMaterial({ color: 0x3a404a, metalness: 0.6, roughness: 0.45 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0d1a24, metalness: 0.9, roughness: 0.08, emissive: 0x1a6f8f, emissiveIntensity: 0.6 });
    const glow = new THREE.MeshBasicMaterial({ color: engineColor, toneMapped: false });
    // hull: lathe profile along z (rounded nose, wide middle, flat tail)
    const prof = [[0, -1.5], [0.42, -1.5], [0.55, -1.1], [0.62, -0.2], [0.58, 0.6], [0.42, 1.2], [0.2, 1.55], [0, 1.62]]
      .map(([r, z]) => new THREE.Vector2(r, z));
    const body = new THREE.Mesh(new THREE.LatheGeometry(prof, 20), hull);
    body.rotation.x = Math.PI / 2; // lathe axis y -> z
    body.scale.set(1, 1, 0.82);    // a bit flatter than round
    for (const z of [-0.75, 0.15]) { // dark panel bands
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.635, 0.635, 0.09, 20, 1, true), panel);
      band.rotation.x = Math.PI / 2; band.position.z = z; band.scale.set(1, 1, 0.82);
      g.add(band);
    }
    const cockpit = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), glass);
    cockpit.scale.set(1, 0.6, 1.7);
    cockpit.position.set(0, 0.4, 0.75);
    const wingGeo = new THREE.BoxGeometry(1.1, 0.06, 0.7);
    wingGeo.translate(0.55, 0, 0);
    const wings = [];
    for (const side of [-1, 1]) {
      const w = new THREE.Mesh(wingGeo, panel);
      w.position.set(side * 0.45, -0.1, -0.55);
      w.rotation.set(0, side * 0.35, 0);
      w.scale.x = side;
      wings.push(w);
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 1.3, 14), hull);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(side * 1.15, -0.1, -0.85);
      const nozzle = new THREE.Mesh(new THREE.CircleGeometry(0.17, 14), glow);
      nozzle.position.set(side * 1.15, -0.1, -1.51);
      nozzle.rotation.y = Math.PI;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 0.5), panel);
      fin.position.set(side * 1.15, 0.22, -1.1);
      g.add(pod, nozzle, fin);
    }
    const mainNozzle = new THREE.Mesh(new THREE.CircleGeometry(0.3, 18), glow);
    mainNozzle.position.z = -1.51; mainNozzle.rotation.y = Math.PI;
    const flame = glowSprite(engineColor, 2.4, 1);
    flame.position.z = -1.9;
    g.add(body, cockpit, ...wings, mainNozzle, flame);
    const frame = new THREE.Group(); // everything in one inner group: rolls/shudders, steering turns the outer
    frame.add(...[...g.children]);
    g.add(frame);
    g.userData.body = frame;
    g.scale.setScalar(scale);
    g.userData.flame = flame;
    g.userData.engineColor = engineColor.clone();
    return g;
  }

  buildShip() {
    this.ship = this.makeShip(COL.engine, 1.1);
    this.ship.position.copy(this.dockPoint()); // a voyage starts docked at the home station
    this.root.add(this.ship);
    this.shipTarget = null;
    this.shipTrail = makeTrail(180, COL.engine); // long trail: the path shows where Claude has been
    this.root.add(this.shipTrail.line);
    this.shipPrev = this.ship.position.clone();
    // Beacon: a glow of fixed screen size, so the ship stays findable from the far overview.
    this.beacon = glowSprite(COL.engine, 0.045, 0.9);
    this.beacon.material.sizeAttenuation = false;
    this.root.add(this.beacon);
    this.shipTag = makeLabel('Claude', '#bff3ff', 'agent-tag');
    this.shipTag.userData = { always: true };
    this.root.add(this.shipTag);
    this.labels.push(this.shipTag);
  }

  // ------------------------------------------------------------------ story set pieces
  /** Home station near the core: where a voyage starts and where the ship docks while Claude waits. */
  buildStation() {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0xc9d0da, metalness: 0.6, roughness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2c323c, metalness: 0.6, roughness: 0.5 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4, 0.38, 12, 64), metal);
    ring.rotation.x = Math.PI / 2;
    const hub = new THREE.Mesh(new THREE.SphereGeometry(1.15, 20, 14), metal);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 5, 10), dark);
    g.add(ring, hub, mast);
    for (let i = 0; i < 4; i++) {
      const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 8, 8), dark);
      spoke.rotation.set(0, (i / 4) * Math.PI, Math.PI / 2, 'YXZ');
      g.add(spoke);
    }
    for (let i = 0; i < 12; i++) { // window lights around the ring
      const a = (i / 12) * Math.PI * 2;
      const w = glowSprite(i % 3 ? C('#ffd9a0') : COL.engine, 0.7, 0.9);
      w.position.set(Math.cos(a) * 4, 0.3, Math.sin(a) * 4);
      g.add(w);
    }
    const tip = glowSprite(COL.engine, 1.6, 1);
    tip.position.y = 2.6;
    g.add(tip);
    this.stationTip = tip;
    this.station = g;
    this.stationPos = new THREE.Vector3(0, 26, Math.max(40, this.galaxyR * 0.14));
    g.position.copy(this.stationPos);
    this.stationScale = 1;
    this.root.add(g);
  }

  dockPoint() {
    return new THREE.Vector3(0, -1, 9).multiplyScalar(this.stationScale || 1).add(this.stationPos);
  }

  /** Star streaks that stretch past the ship while it flies fast (a warp jump). */
  buildWarp() {
    this.warpFx = this.makeStreaks(STREAKS, COL.engine, 1);
    this.root.add(this.warpFx.lines);
  }

  /** Star streaks around a ship (ship-local space), stretched by its speed. size scales the tube. */
  makeStreaks(n, tint, size) {
    const pos = new Float32Array(n * 6);
    const col = new Float32Array(n * 6);
    const r = rng(0.77 + n);
    const seeds = [];
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2; const rad = (2.5 + r() * 11) * size;
      seeds.push({ x: Math.cos(a) * rad, y: Math.sin(a) * rad, z: (r() - 0.5) * 60 * size });
      const c = C('#cfefff').lerp(tint, 0.3 + r() * 0.5);
      col.set([c.r, c.g, c.b, 0, 0, 0], i * 6); // bright head, dark tail (additive: dark = transparent)
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    lines.frustumCulled = false;
    lines.visible = false;
    return { lines, seeds, size };
  }

  /** Streaks follow the ship and stream past it; k (0..1) is how fast it flies, want the target opacity. */
  driveStreaks(fx, ship, k, want, dt) {
    const m = fx.lines.material;
    m.opacity += (want - m.opacity) * Math.min(1, dt * 6);
    if (m.opacity < 0.01) { fx.lines.visible = false; return; }
    fx.lines.visible = true;
    fx.lines.position.copy(ship.position);
    fx.lines.quaternion.copy(ship.quaternion);
    fx.lines.scale.setScalar(ship.scale.x);
    const a = fx.lines.geometry.attributes.position.array;
    const half = 30 * fx.size;
    const len = (1.5 + k * 14) * fx.size; const flow = (20 + k * 90) * fx.size * dt;
    fx.seeds.forEach((s, i) => {
      s.z -= flow; if (s.z < -half) s.z += 2 * half;
      a.set([s.x, s.y, s.z, s.x, s.y, s.z - len], i * 6);
    });
    fx.lines.geometry.attributes.position.needsUpdate = true;
  }

  /** Claude's ship plus every escort in flight. */
  fleet() { return [this.ship, ...[...this.scouts.map.values()].map((s) => s.obj)]; }

  /**
   * Red alert on one ship: a flickering shield bubble, debris whirling round it, a blinking alarm
   * light on the hull and the hull shuddering. Everything follows the ship while it flies.
   */
  shipStorm(ship, seconds = 4, power = 1) {
    const N = Math.round(110 * power);
    const seeds = Array.from({ length: N }, () => ({ a: Math.random() * Math.PI * 2, r: 2 + Math.random() * 3.2, y: (Math.random() - 0.5) * 2.4, w: 5 + Math.random() * 7 }));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    const dm = new THREE.PointsMaterial({ color: C('#ff7a6e'), size: 0.25, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const debris = new THREE.Points(g, dm);
    debris.frustumCulled = false;
    const sm = new THREE.MeshBasicMaterial({ color: COL.fail, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const bubble = new THREE.Mesh(new THREE.SphereGeometry(2.3, 24, 16), sm);
    const alarm = glowSprite(COL.fail, 1.4, 0);
    this.root.add(debris, bubble, alarm);
    const hull = ship.userData.body;
    const up = new THREE.Vector3();
    this.anim.add(seconds, (k) => {
      const sc = ship.scale.x;
      const fade = Math.min(1, k * 6) * Math.min(1, (1 - k) * 3);
      const a = g.attributes.position.array;
      for (let i = 0; i < N; i++) {
        const s = seeds[i]; const ang = s.a + k * s.w;
        a[i * 3] = ship.position.x + Math.cos(ang) * s.r * sc;
        a[i * 3 + 1] = ship.position.y + s.y * sc;
        a[i * 3 + 2] = ship.position.z + Math.sin(ang) * s.r * sc;
      }
      g.attributes.position.needsUpdate = true;
      dm.size = 0.25 * sc;
      dm.opacity = 0.95 * fade;
      bubble.position.copy(ship.position);
      bubble.scale.setScalar(sc * (1 + Math.sin(k * 60) * 0.03));
      sm.opacity = (Math.random() < 0.25 ? 0.32 : 0.1) * fade * power; // shield taking hits
      up.set(0, 0.75, -0.3).applyQuaternion(ship.quaternion).multiplyScalar(sc);
      alarm.position.copy(ship.position).add(up);
      alarm.scale.setScalar(1.4 * sc);
      alarm.material.opacity = Math.sin(k * seconds * Math.PI * 4) > 0 ? fade : 0.1 * fade;
      if (hull && !this.engine.reducedMotion) hull.rotation.z = Math.sin(k * 70) * 0.12 * power * (1 - k);
    }, () => {
      if (hull) hull.rotation.z = 0;
      for (const o of [debris, bubble, alarm]) { o.removeFromParent(); o.geometry?.dispose(); o.material.dispose(); }
    });
  }

  /** A short shield glow around a ship (victory green). */
  shield(ship, color, seconds = 1.5) {
    const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const bubble = new THREE.Mesh(new THREE.SphereGeometry(2.3, 24, 16), m);
    this.root.add(bubble);
    this.anim.add(seconds, (k) => {
      bubble.position.copy(ship.position);
      bubble.scale.setScalar(ship.scale.x * (1 + k * 0.4));
      m.opacity = 0.35 * Math.sin(k * Math.PI);
    }, () => { bubble.removeFromParent(); bubble.geometry.dispose(); m.dispose(); });
  }

  /** Victory roll: the hull turns once around the ship's nose. */
  barrelRoll(ship) {
    const hull = ship.userData.body;
    if (!hull || this.engine.reducedMotion) return;
    this.anim.add(0.4, () => {}, () => this.anim.add(1.3, (k) => { hull.rotation.z = ease.inOutCubic(k) * Math.PI * 2; }, () => { hull.rotation.z = 0; }));
  }

  /** A finished escort flies back to the mothership, docks with a flash in its colour, then is gone. */
  escortHome(s, dt, k) {
    this.steer(s.obj, this.ship.position, s.prev, dt, 2.6);
    s.speed = s.obj.position.distanceTo(s.prev) / Math.max(dt, 1e-3);
    s.tag?.removeFromParent();
    const sc = s.obj.scale.x;
    this.driveStreaks(s.streaks, s.obj, THREE.MathUtils.smoothstep(s.speed / Math.max(1, sc), 14, 60), 0.6, dt);
    if (!s.docked && (s.obj.position.distanceTo(this.ship.position) < 3 * this.shipScaleNow || k > 0.82)) {
      s.docked = true;
      this.ring(() => this.ship.position, s.color, 1.5, 7 * this.shipScaleNow, 0.9);
      this.flash(s.color);
    }
    if (s.docked) s.obj.scale.multiplyScalar(0.86);
    if (k >= 1) s.streaks.lines.visible = false;
  }

  /** A subagent launches: a burst in its colour at the mothership. */
  launch(color) {
    this.ring(() => this.ship.position, color, 2, 10 * this.shipScaleNow, 0.9);
    this.flash(color);
  }

  /** Per-frame life for the escort ships: engine flicker, streaks when they fly fast, arrival flash. */
  updateEscorts(dt, t) {
    for (const s of this.scouts.map.values()) {
      const sc = s.obj.scale.x;
      s.obj.userData.flame.material.opacity = 0.75 + Math.sin(t * 27 + s.phase * 3) * 0.25;
      const k = THREE.MathUtils.smoothstep(s.speed / Math.max(1, sc), 14, 60);
      this.driveStreaks(s.streaks, s.obj, k, k * 0.8, dt);
      if (s.targetId !== s.flown) { s.flown = s.targetId; s.travel = 0; } // new destination
      s.travel += dt;
      if (s.targetId && s.travel > 0.6 && s.travel < 1e3 && k < 0.15) { // slowed down at the new world
        s.travel = 1e4;
        this.ring(() => s.obj.position, s.color, 1.5, 6 * sc, 0.8);
      }
    }
  }

  /** Leave the station (new orders): pull out a little, ready for the first jump. */
  undock(delay = 1.6) {
    if (this.shipTarget) return;
    this.anim.add(delay, () => {}, () => {
      if (this.shipTarget) return;
      const out = new THREE.Vector3(0, 10, 22).multiplyScalar(this.stationScale).add(this.stationPos);
      this.shipTarget = () => this.shipGoal.copy(out);
    });
  }

  startWarp() {
    this.warp = { t: 0, fresh: true };
    this.shake = Math.max(this.shake, 0.3); // the jump kicks in
    this.flash(COL.white);
    this.ring(() => this.ship.position, COL.engine, 2, 9 * this.shipScaleNow, 0.8);
    if (!this.holding()) this.shot = { t: 0, dur: 9, fn: (s, dt, cam, ctl) => this.chaseShot(dt, cam, ctl) };
  }

  /** Chase cam: behind and above the ship, looking past its nose. Ends when the jump does. */
  chaseShot(dt, cam, ctl) {
    if (!this.warp) return false;
    const sc = this.shipScaleNow;
    this.fwd.set(0, 0, 1).applyQuaternion(this.ship.quaternion);
    const want = this.tmp.copy(this.ship.position).addScaledVector(this.fwd, -15 * sc).add(this.look.set(0, 5.5 * sc, 0));
    cam.position.lerp(want, 1 - Math.exp(-dt * 3));
    ctl.target.lerp(this.look.copy(this.ship.position).addScaledVector(this.fwd, 12 * sc), 1 - Math.exp(-dt * 4));
    return true;
  }

  /** Tests failed: a storm of red debris whirls around a failing world. */
  storm(rec, seconds = 3.6, color = COL.fail, flash = '#ffb0a8') {
    const N = 180;
    const seeds = Array.from({ length: N }, () => ({ a: Math.random() * Math.PI * 2, r: 1.3 + Math.random() * 1.8, y: (Math.random() - 0.5) * 1.6, w: 4 + Math.random() * 5 }));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    const m = new THREE.PointsMaterial({ color, size: 0.3, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    const bolt = glowSprite(C(flash), rec.size * 5, 0);
    this.root.add(pts, bolt);
    this.anim.add(seconds, (k) => {
      const a = g.attributes.position.array;
      const sz = rec.size;
      for (let i = 0; i < N; i++) {
        const s = seeds[i];
        const ang = s.a + k * s.w;
        a[i * 3] = rec.world.x + Math.cos(ang) * s.r * sz;
        a[i * 3 + 1] = rec.world.y + s.y * sz * (1 - k * 0.5);
        a[i * 3 + 2] = rec.world.z + Math.sin(ang) * s.r * sz;
      }
      g.attributes.position.needsUpdate = true;
      const fade = Math.min(1, k * 5) * Math.min(1, (1 - k) * 3);
      m.opacity = 0.9 * fade;
      bolt.position.copy(rec.world);
      bolt.material.opacity = Math.random() < 0.18 ? fade : bolt.material.opacity * 0.6; // lightning flicker
    }, () => { pts.removeFromParent(); g.dispose(); m.dispose(); bolt.removeFromParent(); bolt.material.dispose(); });
  }

  /** Crane shot: the camera rises over a set of points (a story's big reveal). Auto camera only. */
  craneOver(points) {
    if (!points.length) return;
    const c = new THREE.Vector3();
    for (const p of points) c.add(p);
    c.divideScalar(points.length);
    let rad = 25;
    for (const p of points) rad = Math.max(rad, p.distanceTo(c));
    const cp = this.engine.camera.position;
    const az0 = Math.atan2(cp.z - c.z, cp.x - c.x);
    if (this.holding()) return;
    this.shot = {
      t: 0, dur: 7.5,
      fn: (s, dt, cam, ctl) => {
        const k = ease.inOutCubic(Math.min(1, s.t / s.dur));
        const el = 0.22 + k * 0.85; const az = az0 + k * 0.5; const d = rad * 2.4 + 30;
        const want = this.tmp.set(c.x + Math.cos(az) * Math.cos(el) * d, c.y + Math.sin(el) * d, c.z + Math.sin(az) * Math.cos(el) * d);
        cam.position.lerp(want, 1 - Math.exp(-dt * 2));
        ctl.target.lerp(c, 1 - Math.exp(-dt * 2.5));
        return true;
      },
    };
  }

  /** A shot that must play out (the nemesis rising or falling) is not cut by Claude's next move. */
  holding() { return Boolean(this.shot?.hold && this.shot.t < this.shot.dur); }

  /**
   * Directed camera, called by the engine every frame before its own follow. Returns true while a
   * shot (warp chase, victory crane) drives the camera. allow is false while the user is orbiting.
   */
  direct(dt, allow, allowShake = allow) {
    const cam = this.engine.camera; const ctl = this.engine.controls;
    cam.position.sub(this.shakeOff); ctl.target.sub(this.shakeOff); this.shakeOff.set(0, 0, 0);
    let directed = false;
    if (this.shot) {
      const s = this.shot;
      s.t += dt;
      if (s.t > s.dur) this.shot = null;
      else if (allow) { directed = s.fn(s, dt, cam, ctl) !== false; if (!directed) this.shot = null; }
    }
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      if (allowShake) {
        const amp = this.shake * this.shake * cam.position.distanceTo(ctl.target) * 0.012 * (this.shakeScale ?? 1); // a story can calm it (Weaver: 0)
        this.shakeOff.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(amp);
        cam.position.add(this.shakeOff); ctl.target.add(this.shakeOff);
      }
    }
    return directed;
  }

  /** Keeps the engine at full frame rate while a set piece plays. */
  busy() { return Boolean(this.shot || this.warp || this.shake > 0 || this.anim.items.length || this.piloting); }

  /** Per-frame core state (warp streaks + arrival, escorts, station), then the story's own marks. */
  updateStory(dt, t, goal) {
    this.log.update(dt);
    // warp jump
    if (this.warp) {
      this.warp.t += dt;
      const near = this.ship.position.distanceTo(goal) < Math.max(10, 5 * this.shipScaleNow);
      if ((near && this.warp.t > 0.8) || this.warp.t > 7) {
        this.warp = null;
        this.shake = Math.max(this.shake, 0.22); // dropping out of warp
        this.ring(() => this.ship.position, COL.engine, 2, 10 * this.shipScaleNow, 1);
        this.flash(COL.white);
      }
    }
    const k = THREE.MathUtils.smoothstep(this.shipSpeed / Math.max(1, this.shipScaleNow), 18, 70);
    this.driveStreaks(this.warpFx, this.ship, k, this.warp ? k : k * 0.4, dt);
    this.updateEscorts(dt, t);

    // station: turns slowly, keeps a readable size like the ships, beacon blinks
    const cam = this.engine.camera.position;
    this.stationScale = Math.max(1, cam.distanceTo(this.stationPos) * 0.008);
    this.station.scale.setScalar(this.stationScale);
    this.station.rotation.y += dt * 0.12;
    this.stationTip.material.opacity = Math.sin(t * 3) > 0.6 ? 1 : 0.3;

    if (this.auto) { const pick = this.auto.tick(); if (pick) this.showStory(pick[0], false, pick[1]); }
    this.story?.update(dt, t);
    this.game?.update(dt, t);
  }

  // ------------------------------------------------------------------ sync
  sync(model) {
    this.model = model;
    if ([...model.modules.keys()].some((n) => !this.systems.has(n))) { this.engine.rebuild(); return; }
    for (const node of model.nodes.values()) if (!this.records.has(node.id)) this.addPlanet(node);
    for (const [id, rec] of this.records) {
      if (!model.nodes.has(id)) {
        for (const sat of rec.sats) sat.material.dispose();
        rec.mesh.removeFromParent(); rec.ring.removeFromParent();
        rec.mat.dispose(); rec.ring.geometry.dispose(); rec.ring.material.dispose();
        this.records.delete(id);
        if (this.lite) this.liteDirty = true;
      }
    }
    this.scouts.sync(model);
  }

  // ------------------------------------------------------------------ queries
  positionOf(id) { return this.records.get(id)?.world || null; }
  agentPosition() { return this.ship.position; }
  moduleCenter(name) { return this.systems.get(name)?.pos || null; }
  testAnchor() {
    for (const m of TEST_MODULES) if (this.systems.has(m)) return this.systems.get(m).pos;
    return this.zero;
  }
  pick(raycaster) {
    const hits = raycaster.intersectObjects([...this.records.values()].filter((r) => r.mesh.visible).map((r) => r.mesh), false);
    if (hits.length) return hits[0].object.userData.id;
    if (!this.lite || !this.stars3) return null;
    // Lite mode: a star under the pointer (it then lights up as a planet)
    raycaster.params.Points.threshold = Math.max(1.5, this.engine.camera.position.distanceTo(this.engine.controls.target) * 0.012);
    const st = raycaster.intersectObject(this.stars3, false);
    return st.length ? this.starRecs[st[0].index]?.id || null : null;
  }

  // ------------------------------------------------------------------ effects
  boost(rec, color, amount = 1, seconds = 2) {
    if (!rec) return;
    rec.boost = Math.max(rec.boost, amount);
    rec.boostColor.copy(color);
    rec.decay = seconds;
  }

  flyTo(id) {
    const rec = this.records.get(id);
    if (!rec) return;
    this.focusId = id; // Lite mode: the file Claude is on is a planet
    if (!this.piloting && rec.sys !== this.shipSys && this.ship.position.distanceTo(rec.world) > WARP_MIN) this.startWarp();
    this.shipSys = rec.sys;
    this.shipTarget = () => this.shipGoal.copy(rec.world).add(this.tmp.set(0, rec.size * 2 + 2.5, rec.size * 2.5 + 3));
  }

  ring(posFn, color, from, to, seconds = 1.2, flat = false) {
    let obj;
    if (flat) {
      obj = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 96), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
      obj.rotation.x = -Math.PI / 2;
    } else {
      obj = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(), color, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    }
    this.root.add(obj);
    this.anim.add(seconds, (k) => {
      obj.position.copy(posFn());
      obj.scale.setScalar(from + (to - from) * ease.outCubic(k));
      obj.material.opacity = 0.85 * (1 - k);
    }, () => { obj.removeFromParent(); if (flat) obj.geometry.dispose(); obj.material.dispose(); });
  }

  scanBeam(rec, color, seconds = 2.4, from = this.ship) {
    const geo = new THREE.ConeGeometry(1, 1, 32, 1, true);
    geo.translate(0, -0.5, 0);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
    const cone = new THREE.Mesh(geo, mat);
    const torus = new THREE.Mesh(new THREE.TorusGeometry(1, 0.035, 8, 96), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.root.add(cone, torus);
    this.anim.add(seconds, (k) => {
      const fade = Math.min(1, k * 5) * Math.min(1, (1 - k) * 4);
      cone.position.copy(from.position);
      cone.lookAt(rec.world);
      cone.scale.set(rec.size * 1.1, rec.size * 1.1, from.position.distanceTo(rec.world));
      mat.opacity = 0.22 * fade;
      torus.position.copy(rec.world);
      torus.scale.setScalar(rec.size * 1.5);
      torus.rotation.set(Math.PI / 2 + Math.sin(k * 12) * 0.6, 0, k * 6);
      torus.material.opacity = 0.9 * fade;
    }, () => {
      cone.removeFromParent(); geo.dispose(); mat.dispose();
      torus.removeFromParent(); torus.geometry.dispose(); torus.material.dispose();
    });
  }

  constructionRing(rec, seconds = 3) {
    const torus = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 8, 120), new THREE.MeshBasicMaterial({ color: COL.edit, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    const inner = new THREE.Mesh(new THREE.TorusGeometry(1, 0.03, 6, 120, Math.PI * 1.3), torus.material.clone());
    this.root.add(torus, inner);
    this.anim.add(seconds, (k) => {
      const fade = Math.min(1, k * 4) * Math.min(1, (1 - k) * 3);
      torus.position.copy(rec.world); inner.position.copy(rec.world);
      torus.scale.setScalar(rec.size * (1.9 + 0.1 * Math.sin(k * 20)));
      inner.scale.setScalar(rec.size * 1.55);
      torus.rotation.set(Math.PI / 2.3, k * 4, 0);
      inner.rotation.set(Math.PI / 2.1, -k * 7, k * 2);
      torus.material.opacity = fade; inner.material.opacity = fade * 0.8;
    }, () => {
      for (const m of [torus, inner]) { m.removeFromParent(); m.geometry.dispose(); m.material.dispose(); }
    });
  }

  hyperlane(fromRec, toRec, color, delay) {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    const spark = glowSprite(color, 2.2, 0);
    this.root.add(line, spark);
    let hit = false;
    const total = 1.8 + delay;
    this.anim.add(total, (k) => {
      const t = k * total;
      if (t < delay) return;
      const q = (t - delay) / 1.8;
      geo.attributes.position.array.set([fromRec.world.x, fromRec.world.y, fromRec.world.z, toRec.world.x, toRec.world.y, toRec.world.z]);
      geo.attributes.position.needsUpdate = true;
      mat.opacity = 0.7 * Math.sin(q * Math.PI);
      spark.position.lerpVectors(fromRec.world, toRec.world, ease.inOutCubic(Math.min(1, q * 1.6)));
      spark.material.opacity = q < 0.62 ? 1 : 0;
      if (q >= 0.62 && !hit) { hit = true; this.boost(toRec, color, 0.7, 1.8); }
    }, () => { line.removeFromParent(); geo.dispose(); mat.dispose(); spark.removeFromParent(); spark.material.dispose(); });
  }

  accretion(rec, color, seconds = 2.2) {
    const N = 500;
    const pos = new Float32Array(N * 3);
    const seeds = Array.from({ length: N }, () => ({ a: Math.random() * Math.PI * 2, r: 4 + Math.random() * 9, y: (Math.random() - 0.5) * 1.2 }));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color, size: 0.35, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    this.root.add(pts);
    this.anim.add(seconds, (k) => {
      const a = g.attributes.position.array;
      const q = ease.inOutCubic(k);
      for (let i = 0; i < N; i++) {
        const s = seeds[i];
        const rr = s.r * (1 - q) + rec.size * 0.9 * q;
        const ang = s.a + (k * 9) / Math.sqrt(s.r);
        a[i * 3] = rec.world.x + Math.cos(ang) * rr;
        a[i * 3 + 1] = rec.world.y + s.y * (1 - q);
        a[i * 3 + 2] = rec.world.z + Math.sin(ang) * rr;
      }
      g.attributes.position.needsUpdate = true;
      m.opacity = 0.9 * (1 - k * k);
    }, () => { pts.removeFromParent(); g.dispose(); m.dispose(); });
  }

  // ------------------------------------------------------------------ failing worlds are shot down
  /** Tests failed: the ship hunts the failing worlds (up to three) and destroys them, one by one. */
  destroyWorlds(ids) {
    const recs = ids.map((id) => this.records.get(id)).filter((r) => r && !r.destroyed).slice(0, 3);
    recs.forEach((rec, i) => this.anim.add(0.8 + i * 4.2, () => {}, () => this.strike(rec)));
  }

  strike(rec) {
    if (rec.destroyed || !this.model.failing.has(rec.id)) return; // fixed in the meantime
    if (!this.piloting) this.flyTo(rec.id);
    if (!this.engine.follow) this.engine.focus(() => rec.world, this.focusDistance * 1.7, 7);
    rec.locked = true; // keep it a planet (Lite mode) while it is the target
    this.ring(() => rec.world, COL.fail, rec.size * 6, rec.size * 2, 1.4); // target lock closes in
    this.anim.add(1.9, () => {}, () => {
      for (let k = 0; k < 8; k++) {
        this.anim.add(k * 0.14, () => {}, () => {
          const jitter = new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(rec.size);
          this.laserBolt(() => this.ship.position, () => this.tmp.copy(rec.world).add(jitter), C('#ff9a3c'));
          this.burst(() => rec.world, C('#ffb347'), { count: 25, reach: rec.size * 1.5, seconds: 0.4, size: 0.3 });
        });
      }
      this.anim.add(1.35, () => {}, () => this.explodeWorld(rec));
    });
  }

  /** A failing world blows apart; a field of red rubble keeps circling where it was. */
  explodeWorld(rec) {
    if (rec.destroyed) return;
    rec.destroyed = true;
    rec.locked = false;
    const at = () => rec.world;
    this.burst(at, C('#ff8a3c'), { count: 420, reach: rec.size * 9, seconds: 2.2, size: 0.45 });
    this.burst(at, C('#ffffff'), { count: 80, reach: rec.size * 4, seconds: 0.7, size: 0.6 });
    this.burst(at, COL.fail, { count: 200, reach: rec.size * 6, seconds: 2.8, size: 0.3 });
    this.ring(at, C('#ffb347'), rec.size * 2, rec.size * 18, 1.6, true);
    this.shake = Math.max(this.shake, 0.9);
    const r = rec;
    this.anim.add(0.35, (k) => { r.scale = Math.max(0, 1 - k); }, () => { r.scale = 0; r.mesh.visible = false; });
    // the wreck: rubble on a slow orbit around the old world's place
    const N = 70;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    const m = new THREE.PointsMaterial({ color: C('#ff6a4a'), size: Math.max(0.3, rec.size * 0.22), map: dotTexture(), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    this.root.add(pts);
    rec.wreck = { pts, seeds: Array.from({ length: N }, () => ({ a: Math.random() * Math.PI * 2, r: rec.size * (0.6 + Math.random() * 1.8), y: (Math.random() - 0.5) * rec.size, w: 0.2 + Math.random() * 0.5 })) };
  }

  /** Tests pass: every destroyed world gathers itself back out of its rubble. */
  reformWorlds() {
    for (const rec of this.records.values()) {
      if (!rec.destroyed) continue;
      rec.destroyed = false;
      if (rec.wreck) { rec.wreck.pts.removeFromParent(); rec.wreck.pts.geometry.dispose(); rec.wreck.pts.material.dispose(); rec.wreck = null; }
      rec.mesh.visible = !this.lite || rec.active;
      const r = rec;
      r.scale = 0;
      this.accretion(r, COL.ok);
      this.anim.add(2.4, (k) => { r.scale = ease.outBack(Math.max(0, (k - 0.25) / 0.75)); });
      this.anim.add(1.4, () => {}, () => this.ring(() => r.world, COL.ok, r.size * 2, r.size * 9, 1.4));
    }
  }

  /** A laser bolt between two moving points, with a flash where it hits. */
  laserBolt(from, to, color, seconds = 0.3) {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    const hit = glowSprite(color, 2, 1);
    this.root.add(line, hit);
    this.anim.add(seconds, (k) => {
      const a = from(); const b = to();
      geo.attributes.position.array.set([a.x, a.y, a.z, b.x, b.y, b.z], 0);
      geo.attributes.position.needsUpdate = true;
      mat.opacity = 1 - k;
      hit.position.copy(b);
      hit.scale.setScalar(3 * (1 - k) * Math.max(1, this.shipScaleNow * 0.5));
      hit.material.opacity = 1 - k;
    }, () => { line.removeFromParent(); geo.dispose(); mat.dispose(); hit.removeFromParent(); hit.material.dispose(); });
  }

  /** Particles flung out from a moving point and fading: a nest popping, an explosion. */
  burst(posFn, color, { count = 160, reach = 6, seconds = 1.4, size = 0.35 } = {}) {
    const dirs = Array.from({ length: count }, () => new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(0.4 + Math.random() * 0.6));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const m = new THREE.PointsMaterial({ color, size, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    const flare = glowSprite(color, reach * 1.2, 0.9);
    this.root.add(pts, flare);
    this.anim.add(seconds, (k) => {
      const p = posFn(); const a = g.attributes.position.array; const d = ease.outCubic(k) * reach;
      dirs.forEach((v, i) => a.set([p.x + v.x * d, p.y + v.y * d, p.z + v.z * d], i * 3));
      g.attributes.position.needsUpdate = true;
      m.opacity = 1 - k;
      flare.position.copy(p); flare.material.opacity = 0.9 * (1 - k) ** 2;
    }, () => { pts.removeFromParent(); g.dispose(); m.dispose(); flare.removeFromParent(); flare.material.dispose(); });
  }

  pulsar(anchor, color, seconds = 5) {
    const grp = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const geo = new THREE.CylinderGeometry(0.15, 3.2, 120, 24, 1, true);
    geo.translate(0, 60, 0);
    const b1 = new THREE.Mesh(geo, mat); const b2 = new THREE.Mesh(geo, mat);
    b2.rotation.z = Math.PI;
    const glow = glowSprite(color, 26, 0);
    grp.add(b1, b2, glow);
    grp.position.copy(anchor);
    this.root.add(grp);
    this.anim.add(seconds, (k) => {
      const fade = Math.min(1, k * 5) * Math.min(1, (1 - k) * 3);
      mat.opacity = 0.35 * fade;
      glow.material.opacity = 0.45 * fade;
      grp.rotation.set(0.5, 0, k * 14);
    }, () => { grp.removeFromParent(); geo.dispose(); mat.dispose(); glow.material.dispose(); });
  }

  onEvent(ev, meta) {
    if (this.auto) { // Auto story: this event may turn the tale before it is told
      const pick = this.auto.note(ev);
      if (pick) this.showStory(pick[0], false, pick[1]);
    }
    // Subagent events are acted out by that subagent's scout ship; the main ship stays put.
    const scout = this.scouts.handle(ev, meta);
    if (ev.kind === 'agent_start' || ev.kind === 'agent_stop') { this.tell(ev, meta); this.game?.onEvent(ev, meta, { scout, rec: null }); return; }
    const actor = scout ? scout.obj : this.ship;
    let rec = ev.file ? this.records.get(ev.file) : null;
    // core: where the ships go and which worlds exist; the story decorates afterwards
    switch (ev.kind) {
      case 'prompt':
        if (!scout) this.undock();
        break;
      case 'read':
      case 'edit':
        if (rec && !scout) this.flyTo(ev.file);
        break;
      case 'create': {
        const node = ev.file && this.model.nodes.get(ev.file);
        if (!rec && node) {
          if (!this.systems.has(node.module)) { this.engine.rebuild(); return; }
          rec = this.addPlanet(node);
        }
        if (!rec) break;
        const r = rec;
        if (!scout) this.flyTo(ev.file);
        r.scale = 0;
        this.anim.add(2.4, (k) => { r.scale = ease.outBack(Math.max(0, (k - 0.25) / 0.75)); });
        break;
      }
      case 'idle':
        this.shipTarget = null; // fly home to the station; background subagents may keep working, so scouts stay
        this.shipSys = null;
        break;
      case 'test_result':
        if (scout) break;
        if (ev.ok) this.reformWorlds();
        else this.destroyWorlds(meta.failing || []);
        break;
      default:
        break;
    }
    this.story.onEvent(ev, meta, { scout, actor, rec });
    this.tell(ev, meta);
    this.game?.onEvent(ev, meta, { scout, rec });
  }

  tell(ev, meta) {
    const line = this.story.narrate(ev, meta, { warp: Boolean(this.warp?.fresh) });
    if (this.warp && !ev.agent) this.warp.fresh = false;
    const ridden = ev.agent && this.engine.follow === ev.agent;
    if (line) this.log.say(line[0], line[1], line[2] && !ridden);
  }

  flash(color, ship = this.ship) {
    const f = ship.userData.flame;
    const back = ship.userData.engineColor || COL.engine;
    this.anim.add(1.4, (k) => { f.material.color.copy(color).lerp(back, k); f.scale.setScalar(2.4 + 3 * (1 - k)); });
  }

  steer(obj, goal, prev, dt, rate) {
    prev.copy(obj.position);
    obj.position.lerp(goal, 1 - Math.exp(-dt * rate));
    this.dir.subVectors(obj.position, prev);
    if (this.dir.lengthSq() > 1e-6) {
      this.look.copy(obj.position).add(this.dir.normalize());
      this.q0.copy(obj.quaternion);
      obj.lookAt(this.look);
      const target = obj.quaternion.clone();
      obj.quaternion.copy(this.q0).slerp(target, 1 - Math.exp(-dt * 5));
    }
  }

  // ------------------------------------------------------------------ frame
  update(dt, t) {
    if (this.hitStop > 0) { this.hitStop -= dt; dt *= 0.06; } // game feel: the world holds for a beat on a hit
    this.anim.update(dt);
    this.timeU.value = t;
    const model = this.model;
    const hoverId = this.engine.hoverId;
    // Focus mode (big projects): solar systems Claude is not working in shrink to small dim stars.
    if (model.large) {
      if (!this.focusSet || (this.focusTick = (this.focusTick || 0) + dt) > 0.25) { this.focusTick = 0; this.focusSet = model.focusModules(); }
      for (const sys of this.systems.values()) {
        const want = this.focusSet.has(sys.name) ? 1 : 0;
        if (sys.fk === want) continue;
        sys.fk = want > sys.fk ? Math.min(1, sys.fk + dt * 1.5) : Math.max(0, sys.fk - dt * 0.8);
        sys.group.scale.setScalar(0.35 + 0.65 * ease.outCubic(sys.fk));
      }
    }
    for (const rec of this.records.values()) {
      rec.angle += rec.speed * dt;
      if (this.lite && !rec.mesh.visible && !rec.destroyed) { // a star in Lite mode: only its position, no matrices or uniforms
        rec.world.set(Math.cos(rec.angle) * rec.orbit, 0, Math.sin(rec.angle) * rec.orbit).applyMatrix4(rec.sys.group.matrixWorld);
        continue;
      }
      this.placePlanet(rec);
      rec.mesh.rotation.y += dt * 0.3;
      rec.boost = Math.max(0, rec.boost - dt / rec.decay);
      const u = rec.mat.uniforms;
      let amt = 0;
      const hi = u.uHi.value.copy(COL.black);
      if (model.failing.has(rec.id)) { hi.copy(COL.fail); amt = 0.55; }
      else if (model.created.has(rec.id)) { hi.copy(COL.create); amt = 0.3; }
      else if (model.modified.has(rec.id)) { hi.copy(COL.edit); amt = 0.3; }
      if (hoverId === rec.id) { hi.lerp(COL.white, 0.6); amt = Math.max(amt, 0.35); }
      if (rec.boost > 0) { hi.lerp(rec.boostColor, Math.min(1, rec.boost * 1.5)); amt = Math.max(amt, rec.boost); }
      u.uHiAmt.value = amt;
      if (rec.destroyed) { rec.mesh.visible = false; if (rec.wreck) this.turnWreck(rec, dt); }
      rec.mesh.scale.setScalar(Math.max(0.001, rec.size * rec.scale));
      rec.ring.material.opacity = (hoverId === rec.id || rec.boost > 0.2 ? 0.3 : this.lite ? 0.14 : 0.07) * (0.25 + 0.75 * rec.sys.fk);
    }
    if (this.lite) this.updateLite(dt);
    for (const sys of this.systems.values()) sys.glow.material.opacity = (0.6 + Math.sin(t * 0.8 + sys.pos.x) * 0.06) * (0.45 + 0.55 * sys.fk);

    const goal = this.shipTarget ? this.shipTarget() : this.shipGoal.copy(this.dockPoint());
    if (this.piloting) this.game.pilot.drive(dt); // the user has the helm
    else this.steer(this.ship, goal, this.shipPrev, dt, this.warp ? 2.3 : 1.6);
    this.shipSpeed = this.ship.position.distanceTo(this.shipPrev) / Math.max(dt, 1e-3);
    this.ship.userData.flame.material.opacity = 0.8 + Math.sin(t * 30) * 0.2;
    this.shipTrail.push(this.ship.position);
    // Ships keep a readable size on screen: a 3-unit ship in a 1000-unit galaxy is otherwise sub-pixel.
    const cam = this.engine.camera.position;
    const shipScale = (obj, base) => obj.scale.setScalar(Math.max(base, cam.distanceTo(obj.position) * 0.018 * base));
    shipScale(this.ship, 1.1);
    this.shipScaleNow = this.ship.scale.x;
    this.updateStory(dt, t, goal);
    for (const s of this.scouts.map.values()) shipScale(s.obj, 0.85);
    this.beacon.position.copy(this.ship.position);
    this.shipTag.position.copy(this.ship.position).y += 3 * this.ship.scale.y;

    this.scouts.update(dt, t);

    if ((this.labelTick = (this.labelTick || 0) + dt) > 0.25) {
      this.labelTick = 0;
      const active = this.focusSet || new Set();
      if (this.grouped) {
        const cam = this.engine.camera.position;
        const far = cam.distanceTo(this.engine.controls.target) > this.galaxyR * 0.7;
        for (const l of this.labels) {
          if (l.userData.always) l.visible = true;
          else if (l.userData.top) l.visible = far;
          else l.visible = !far && (active.has(l.userData.module) || cam.distanceTo(l.position) < this.galaxyR * 0.45);
        }
      }
      else for (const l of this.labels) l.visible = true; // small project: every label, minus overlaps
      for (const tag of this.scouts.tags) tag.visible = true;
      // Claude first, then subagent tags (they collapse to dots), then folders and modules
      const rank = (l) => (l.userData.always ? 4 : l.userData.scout ? 3 : l.userData.top ? 2 : active.has(l.userData.module) ? 1 : 0);
      declutterLabels([...this.labels, ...this.scouts.tags].sort((a, b) => rank(b) - rank(a)), this.engine.camera, this.engine.container.clientWidth, this.engine.container.clientHeight);
    }
    this.scenery.update(dt, t);
    this.sky.position.copy(this.engine.camera.position);
    this.disc.rotation.z += dt * 0.004; // the disc turns slowly with the arms
    this.stars.rotation.y += dt * 0.0015;
  }

  dispose() {
    this.anim.clear();
    this.scenery?.dispose();
    this.card?.remove();
    this.story = null; // its objects live under root and go with it
    this.game?.dispose(); this.game = null;
    this.log?.dispose();
    this.scouts?.dispose();
    for (const l of this.labels) l.removeFromParent();
    disposeTree(this.root);
  }
}
