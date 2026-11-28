// Story scenes: every galaxy story has its own look, not just its own set pieces. A scene sets the
// sky, the nebulae, the galaxy disc and its arms, bloom, exposure and the drift of the camera, adds
// an ambient "weather" of particles around the viewer and one signature effect of its own:
//   explorer   clear starlight, drifting motes, comets streaking past
//   bughunt    a toxic green haze, rising spores, the sky pulses red while tests fail
//   armada     a smoky war sky, embers and flak, tracer fire and far-off explosions
//   terraform  a living teal sky, pollen rising, an aurora curtain around the galaxy
//   weaver     an indigo night, golden motes falling, the rings of the loom turning
// A switch cross-fades the old scene into the new one (about 2.5 s) with a shock ring from the core.
import * as THREE from 'three';
import { glowSprite, hash } from '../fx.js';

const C = (hex) => new THREE.Color(hex);
const FADE = 2.6; // seconds of a scene change
const MOOD = 0.5;   // how far a scene tints away from the neutral galaxy: a mood, not a filter
const QUIET = 0.6;  // weather opacity: felt more than seen
const ALARM = C('#ff3a3a');

/** Scene presets, keyed by story id. Colours are tints (multiplied into the existing textures). */
export const SCENES = {
  explorer: {
    sky: '#9aa3b8', nebula: ['#2a8f9e', '#6b3fa0', '#2b4fa8', '#9a3f86', '#1f7a6a', '#4a3aa0'], nebulaOp: 0.05,
    disc: 1, discTint: '#ffffff', arms: '#ffffff', stars: '#ffffff', light: '#8090b0',
    bloom: [0.75, 0.78], exposure: 1.05, spin: 0.3,
    weather: { a: '#cfe0ff', b: '#ffffff', vel: [0.004, 0, 0.002], wobble: 0.01, size: 1.6, twinkle: 0.5, op: 0.55 },
    special: 'comets',
  },
  bughunt: {
    sky: '#7f8a6e', nebula: ['#4f9a2a', '#7a2a5a', '#3a7a2a', '#8a3a3a', '#2a6a3a', '#5a2a6a'], nebulaOp: 0.08,
    disc: 0.78, discTint: '#c8ffb0', arms: '#b8ff9a', stars: '#d8ffc8', light: '#7aa070',
    bloom: [0.85, 0.74], exposure: 0.95, spin: 0.22,
    weather: { a: '#8dff5a', b: '#d6ff3a', vel: [0, 0.018, 0], wobble: 0.03, size: 2.2, twinkle: 0.9, op: 0.6 },
    special: 'hive',
  },
  armada: {
    sky: '#8c96ad', nebula: ['#a0502a', '#6a2a20', '#8a3a1a', '#4a3a5a', '#a06a2a', '#5a2a2a'], nebulaOp: 0.07,
    disc: 0.85, discTint: '#ffd0a8', arms: '#ffcfa0', stars: '#ffe6d0', light: '#a08a80',
    bloom: [0.9, 0.72], exposure: 1.1, spin: 0.36,
    weather: { a: '#ffb347', b: '#ff5a2a', vel: [0.03, 0.004, -0.012], wobble: 0.008, size: 1.8, twinkle: 1, op: 0.65 },
    special: 'war',
  },
  terraform: {
    sky: '#8fb0a6', nebula: ['#2a9e6a', '#2a6aa8', '#3aa08a', '#6a9a2a', '#2a8a9a', '#3a5aa0'], nebulaOp: 0.07,
    disc: 1, discTint: '#d0ffe8', arms: '#c8ffe0', stars: '#e0fff0', light: '#80b0a0',
    bloom: [0.7, 0.78], exposure: 1.08, spin: 0.28,
    weather: { a: '#b6ff8a', b: '#ffe88a', vel: [0.002, 0.008, 0.002], wobble: 0.02, size: 1.9, twinkle: 0.4, op: 0.5 },
    special: 'aurora',
  },
  weaver: {
    sky: '#5f6890', nebula: ['#6a3fa0', '#a08a3a', '#4a3a9a', '#8a5aa0', '#3a3a8a', '#a07a4a'], nebulaOp: 0.06,
    disc: 0.6, discTint: '#ffe8c0', arms: '#ffe0a0', stars: '#fff0d0', light: '#7a7090',
    bloom: [0.8, 0.76], exposure: 1, spin: 0.12,
    weather: { a: '#ffd98a', b: '#fff1cf', vel: [0, -0.006, 0], wobble: 0.012, size: 1.7, twinkle: 0.8, op: 0.6 },
    special: 'loom',
  },
};

// ------------------------------------------------------------------ weather (ambient particles)
const WEATHER_VERT = /* glsl */`
  attribute float aRand;
  uniform vec3 uCenter; uniform vec3 uOffset; uniform float uBox; uniform float uTime; uniform float uWobble;
  uniform float uSize; uniform float uPx; uniform float uTwinkle;
  varying float vRand; varying float vAlpha;
  void main() {
    vec3 p = position * uBox + uOffset * (0.6 + 0.8 * aRand)
           + uWobble * uBox * vec3(sin(uTime * 1.3 + aRand * 40.0), 0.5 * sin(uTime * 0.9 + aRand * 17.0), cos(uTime * 1.1 + aRand * 23.0));
    vec3 rel = mod(p - uCenter, uBox) - 0.5 * uBox;          // the weather wraps around the viewer
    vec3 world = uCenter + rel;
    float edge = 1.0 - smoothstep(0.32, 0.5, max(max(abs(rel.x), abs(rel.y)), abs(rel.z)) / uBox);
    float tw = 1.0 - uTwinkle * 0.5 * (1.0 + sin(uTime * (2.0 + aRand * 4.0) + aRand * 60.0));
    vRand = aRand; vAlpha = edge * (0.35 + 0.65 * tw);
    vec4 mv = modelViewMatrix * vec4(world, 1.0);
    gl_PointSize = clamp(uSize * uPx * (0.5 + aRand) / max(-mv.z, 0.1), 1.0, 28.0);
    gl_Position = projectionMatrix * mv;
  }`;
const WEATHER_FRAG = /* glsl */`
  uniform vec3 uColA; uniform vec3 uColB; uniform float uFade;
  varying float vRand; varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = smoothstep(1.0, 0.0, d); a *= a;
    gl_FragColor = vec4(mix(uColA, uColB, vRand) * a, a * vAlpha * uFade);
  }`;

function makeWeather(count) {
  const pos = new Float32Array(count * 3); const rnd = new Float32Array(count);
  for (let i = 0; i < count; i++) { pos.set([hash('wx' + i), hash('wy' + i), hash('wz' + i)], i * 3); rnd[i] = hash('wr' + i); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1));
  const m = new THREE.ShaderMaterial({
    vertexShader: WEATHER_VERT, fragmentShader: WEATHER_FRAG,
    uniforms: {
      uCenter: { value: new THREE.Vector3() }, uOffset: { value: new THREE.Vector3() }, uBox: { value: 60 }, uTime: { value: 0 },
      uWobble: { value: 0 }, uSize: { value: 2 }, uPx: { value: 400 }, uTwinkle: { value: 0 },
      uColA: { value: new THREE.Color() }, uColB: { value: new THREE.Color() }, uFade: { value: 0 },
    },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  return p;
}

// ------------------------------------------------------------------ streaks (comets, tracers)
class Streaks {
  constructor(root, max) {
    this.max = max;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 6), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(max * 6), 3));
    g.setDrawRange(0, 0);
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.lines.frustumCulled = false;
    root.add(this.lines);
    this.items = [];
  }

  spawn(from, dir, len, speed, life, color) {
    if (this.items.length >= this.max) return;
    this.items.push({ p: from.clone(), dir: dir.clone().normalize(), len, speed, life, age: 0, color: color.clone() });
  }

  update(dt, k) {
    const pos = this.lines.geometry.attributes.position; const col = this.lines.geometry.attributes.color;
    this.items = this.items.filter((s) => (s.age += dt) < s.life);
    let n = 0;
    for (const s of this.items) {
      s.p.addScaledVector(s.dir, s.speed * dt);
      const f = Math.sin(Math.PI * Math.min(1, s.age / s.life)) * k; // in and out
      pos.setXYZ(n * 2, s.p.x, s.p.y, s.p.z);
      pos.setXYZ(n * 2 + 1, s.p.x - s.dir.x * s.len, s.p.y - s.dir.y * s.len, s.p.z - s.dir.z * s.len);
      col.setXYZ(n * 2, s.color.r * f, s.color.g * f, s.color.b * f);
      col.setXYZ(n * 2 + 1, 0, 0, 0); // the tail fades to nothing
      n++;
    }
    pos.needsUpdate = true; col.needsUpdate = true;
    this.lines.geometry.setDrawRange(0, n * 2);
  }

  dispose() { this.lines.removeFromParent(); this.lines.geometry.dispose(); this.lines.material.dispose(); }
}

// ------------------------------------------------------------------ signature effects
// Each is { update(dt, t, k), dispose() }; k is how present the scene is (0..1, for the cross-fade).
const v3 = new THREE.Vector3(); const v4 = new THREE.Vector3(); const v5 = new THREE.Vector3();

/** A random point around the camera's target at a given distance, and a direction across the view. */
function aroundView(theme, dist) {
  const ctl = theme.engine.controls;
  const u = Math.random() * 2 - 1; const th = Math.random() * Math.PI * 2; const s = Math.sqrt(1 - u * u);
  v3.set(s * Math.cos(th), u * 0.5, s * Math.sin(th)).multiplyScalar(dist).add(ctl.target);
  v4.set(Math.random() - 0.5, (Math.random() - 0.5) * 0.4, Math.random() - 0.5).normalize();
  return [v3, v4];
}
const viewDist = (theme) => theme.engine.camera.position.distanceTo(theme.engine.controls.target);

const SPECIALS = {
  // Explorer: comets streak across the sky every few seconds
  comets(theme) {
    const streaks = new Streaks(theme.root, 6);
    let next = 1.5;
    const cols = [C('#cfe8ff'), C('#ffffff'), C('#a8d8ff')].map((c) => c.multiplyScalar(0.7));
    return {
      update(dt, t, k) {
        if ((next -= dt) <= 0 && k > 0.5) {
          next = 3 + Math.random() * 5;
          const d = viewDist(theme);
          const [p, dir] = aroundView(theme, d * (0.6 + Math.random() * 0.5));
          streaks.spawn(p, dir, d * 0.18, d * 0.5, 1.6 + Math.random(), cols[Math.floor(Math.random() * cols.length)]);
        }
        streaks.update(dt, k);
      },
      dispose() { streaks.dispose(); },
    };
  },

  // Bug Hunt: a green haze over the core; while tests fail, the sky pulses alarm red
  hive(theme) {
    const haze = glowSprite(C('#6dff3a'), theme.galaxyR * 0.55, 0);
    haze.position.y = 6;
    theme.root.add(haze);
    let alarm = 0;
    return {
      update(dt, t, k) {
        haze.material.opacity = k * (0.035 + Math.sin(t * 0.7) * 0.012);
        const want = theme.model.failing.size ? 1 : 0;
        alarm += (want - alarm) * Math.min(1, dt * 1.5);
        theme.scenery.alarm = k * alarm * (0.5 + 0.5 * Math.sin(t * 1.6)) ** 2; // a slow far-off glow, not a strobe
      },
      dispose() { haze.removeFromParent(); haze.material.dispose(); theme.scenery.alarm = 0; },
    };
  },

  // Armada: tracer fire and far-off explosions on the edges of the view
  war(theme) {
    const streaks = new Streaks(theme.root, 24);
    const flashes = Array.from({ length: 4 }, () => { const s = glowSprite(C('#ffb060'), 1, 0); theme.root.add(s); return { s, age: 9, life: 1, size: 0 }; });
    let nextShot = 0.5; let nextBoom = 2;
    const amber = C('#ffb347').multiplyScalar(0.6); const red = C('#ff4a3a').multiplyScalar(0.6);
    return {
      update(dt, t, k) {
        const d = viewDist(theme);
        if ((nextShot -= dt) <= 0 && k > 0.5) {
          nextShot = 1.8 + Math.random() * 3.5;
          const [p, dir] = aroundView(theme, d * (1.1 + Math.random() * 0.5)); // far off: a battle elsewhere, not in your face
          const c = Math.random() < 0.5 ? amber : red;
          for (let i = 0; i < 3; i++) streaks.spawn(v5.copy(p).addScaledVector(dir, -i * d * 0.02), dir, d * 0.014, d * 0.7, 0.6, c); // a burst of three
        }
        if ((nextBoom -= dt) <= 0 && k > 0.5) {
          nextBoom = 2.5 + Math.random() * 4;
          const f = flashes.find((x) => x.age >= x.life);
          if (f) {
            const [p] = aroundView(theme, d * (0.9 + Math.random() * 0.5));
            f.s.position.copy(p); f.age = 0; f.life = 0.8 + Math.random() * 0.6; f.size = d * (0.035 + Math.random() * 0.03);
          }
        }
        for (const f of flashes) {
          f.age += dt;
          const q = Math.min(1, f.age / f.life);
          f.s.material.opacity = f.age < f.life ? k * (1 - q) ** 2 * 0.4 : 0;
          if (f.size) f.s.scale.setScalar(f.size * (0.4 + q));
        }
        streaks.update(dt, k);
      },
      dispose() { streaks.dispose(); for (const f of flashes) { f.s.removeFromParent(); f.s.material.dispose(); } },
    };
  },

  // Terraform: an aurora curtain wavers around the galaxy
  aurora(theme) {
    const R = theme.galaxyR * 0.95; const H = theme.galaxyR * 0.22;
    const geo = new THREE.CylinderGeometry(R, R * 1.06, H, 160, 1, true);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uK: { value: 0 } },
      vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform float uTime; uniform float uK; varying vec2 vUv;
        void main() {
          float x = vUv.x * 6.2831;
          float rays = 0.5 + 0.5 * sin(x * 38.0 + sin(x * 5.0 + uTime * 0.4) * 3.0 + uTime * 0.6);
          rays *= 0.55 + 0.45 * sin(x * 7.0 - uTime * 0.25);
          float band = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
          vec3 c = mix(vec3(0.2, 1.0, 0.55), vec3(0.75, 0.35, 1.0), smoothstep(0.35, 1.0, vUv.y));
          float a = rays * band * uK * 0.2;
          gl_FragColor = vec4(c * a, a);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const curtain = new THREE.Mesh(geo, mat);
    curtain.position.y = H * 0.45;
    theme.root.add(curtain);
    return {
      update(dt, t, k) { mat.uniforms.uTime.value = t; mat.uniforms.uK.value = k; curtain.rotation.y += dt * 0.01; },
      dispose() { curtain.removeFromParent(); geo.dispose(); mat.dispose(); },
    };
  },

  // Weaver: the rings of the loom turn slowly around the core
  loom(theme) {
    const g = new THREE.Group();
    const R = theme.galaxyR;
    const rings = [0.28, 0.55, 0.85].map((f, i) => {
      const m = new THREE.Mesh(new THREE.RingGeometry(R * f, R * f + Math.max(0.6, R * 0.002), 192),
        new THREE.MeshBasicMaterial({ color: i === 1 ? 0xfff1cf : 0xffd98a, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.rotation.x = -Math.PI / 2 + (i - 1) * 0.12;
      m.rotation.y = (i - 1) * 0.08;
      m.userData.spin = (i % 2 ? -1 : 1) * (0.02 + i * 0.01);
      g.add(m);
      return m;
    });
    theme.root.add(g);
    return {
      update(dt, t, k) {
        rings.forEach((m, i) => { m.rotation.z += dt * m.userData.spin; m.material.opacity = k * (0.09 + Math.sin(t * 0.5 + i) * 0.03); });
      },
      dispose() { g.removeFromParent(); for (const m of rings) { m.geometry.dispose(); m.material.dispose(); } },
    };
  },
};

// ------------------------------------------------------------------ director
const LOOK_KEYS = ['sky', 'discTint', 'arms', 'stars', 'light'];

export class SceneDirector {
  /** @param theme the galaxy theme (sky, disc, arms, stars, nebulae, ambient, engine, root) */
  constructor(theme) {
    this.t = theme;
    this.skyDim = 0;   // a story may dim the sky (Terraform's night)
    this.alarm = 0;    // red pulse (Bug Hunt)
    this.id = null;
    this.k = 1;        // cross-fade progress
    this.from = null; this.to = null;
    this.special = null; this.oldSpecial = null;
    this.offset = new THREE.Vector3();
    this.skyNow = theme.sky.material.color.clone();
    this.base = { exposure: theme.engine.renderer.toneMappingExposure, spin: theme.engine.controls.autoRotateSpeed }; // given back on dispose
    this.weather = makeWeather(theme.lite || theme.engine.lowEnd ? 700 : 1800);
    theme.root.add(this.weather);
  }

  /** The current look, as plain values to blend from. */
  snapshot() {
    const t = this.t;
    return {
      sky: this.skyNow.clone(), discTint: t.disc.material.uniforms.uTint.value.clone(),
      arms: t.arms.material.color.clone(), stars: t.stars.material.color.clone(), light: t.ambient.color.clone(),
      disc: t.disc.material.uniforms.uBright.value, nebulaOp: t.nebulae[0]?.material.opacity ?? 0.05,
      nebula: t.nebulae.map((s) => s.material.color.clone()),
      bloom: [t.engine.bloom.strength, t.engine.bloom.threshold], exposure: t.engine.renderer.toneMappingExposure,
      spin: t.engine.controls.autoRotateSpeed,
    };
  }

  /** Change to the scene of a story. instant: no cross-fade (first build). */
  set(id, instant = false) {
    const S = SCENES[id] || SCENES.explorer;
    if (id === this.id) return;
    this.id = id;
    this.from = this.snapshot();
    const N = SCENES.explorer; // the neutral look every scene leans away from, only part of the way
    const mood = (base, hex) => C(base).lerp(C(hex), MOOD);
    this.to = {
      ...Object.fromEntries(LOOK_KEYS.map((k) => [k, mood(N[k], S[k])])),
      disc: 0.32 * (1 + (S.disc - 1) * 0.6), nebulaOp: N.nebulaOp + (S.nebulaOp - N.nebulaOp) * MOOD,
      nebula: S.nebula.map((h, i) => mood(N.nebula[i], h)),
      bloom: S.bloom, exposure: S.exposure, spin: S.spin,
    };
    this.next = S;
    this.oldSpecial?.dispose(); // a switch during a switch: the oldest effect goes at once
    this.oldSpecial = this.special;
    this.special = null;
    this.swapped = false;
    this.k = instant ? 1 : 0;
    if (instant) { this.swapWeather(); this.apply(1); this.oldSpecial?.dispose(); this.oldSpecial = null; }
    else this.t.ring(() => this.t.zero, C(S.weather.a), 4, this.t.galaxyR * 1.15, FADE, true); // the shock of a turning tale
  }

  swapWeather() {
    const w = this.next.weather; const u = this.weather.material.uniforms;
    u.uColA.value.set(w.a); u.uColB.value.set(w.b);
    u.uWobble.value = w.wobble; u.uSize.value = w.size * 0.75; u.uTwinkle.value = w.twinkle;
    this.vel = new THREE.Vector3(...w.vel);
    this.weatherOp = w.op * QUIET;
    this.special = SPECIALS[this.next.special]?.(this.t) || null;
    this.swapped = true;
  }

  apply(k) {
    const t = this.t; const a = this.from; const b = this.to;
    const e = k * k * (3 - 2 * k);
    const lerp = (x, y) => x + (y - x) * e;
    this.skyNow.copy(a.sky).lerp(b.sky, e);
    t.disc.material.uniforms.uTint.value.copy(a.discTint).lerp(b.discTint, e);
    t.arms.material.color.copy(a.arms).lerp(b.arms, e);
    t.stars.material.color.copy(a.stars).lerp(b.stars, e);
    t.ambient.color.copy(a.light).lerp(b.light, e);
    t.disc.material.uniforms.uBright.value = lerp(a.disc, b.disc);
    t.nebulae.forEach((s, i) => {
      s.material.color.copy(a.nebula[i]).lerp(b.nebula[i % b.nebula.length], e);
      s.material.opacity = lerp(a.nebulaOp, b.nebulaOp);
    });
    const eng = t.engine;
    eng.bloom.strength = t.bloom.strength = lerp(a.bloom[0], b.bloom[0]); // the theme's copy too: the engine reads it after build
    eng.bloom.threshold = t.bloom.threshold = lerp(a.bloom[1], b.bloom[1]);
    eng.renderer.toneMappingExposure = lerp(a.exposure, b.exposure);
    eng.controls.autoRotateSpeed = lerp(a.spin, b.spin);
  }

  update(dt, t) {
    if (!this.to) return;
    if (this.k < 1) {
      this.k = Math.min(1, this.k + dt / FADE);
      this.apply(this.k);
      if (!this.swapped && this.k >= 0.45) this.swapWeather(); // the old weather has faded out
      if (this.k >= 1) { this.oldSpecial?.dispose(); this.oldSpecial = null; }
    }
    // weather: fade out the old (first half), fade in the new (second half)
    const presence = this.k >= 1 ? 1 : this.swapped ? Math.max(0, (this.k - 0.45) / 0.55) : Math.max(0, 1 - this.k / 0.45);
    const u = this.weather.material.uniforms;
    const eng = this.t.engine;
    const box = THREE.MathUtils.clamp(viewDist(this.t) * 1.1, 30, this.t.galaxyR * 1.6);
    u.uBox.value += (box - u.uBox.value) * Math.min(1, dt * 2);
    u.uCenter.value.copy(eng.camera.position);
    if (this.vel) this.offset.addScaledVector(this.vel, u.uBox.value * dt);
    if (this.offset.lengthSq() > 1e10) this.offset.set(0, 0, 0); // hours of drift: start over before floats blur
    u.uOffset.value.copy(this.offset);
    u.uTime.value = t;
    u.uPx.value = eng.renderer.domElement.height * 0.5;
    u.uFade.value = presence * (this.weatherOp ?? 0.5);
    this.special?.update(dt, t, this.k >= 1 ? 1 : this.swapped ? presence : 0);
    this.oldSpecial?.update(dt, t, Math.max(0, 1 - this.k * 2));
    // sky: the scene's tint, dimmed by the story (night) and pulsed red by an alarm
    const sky = this.t.sky.material.color.copy(this.skyNow).multiplyScalar(1 - this.skyDim);
    if (this.alarm > 0.001) sky.lerp(ALARM, this.alarm * 0.18);
  }

  dispose() {
    this.special?.dispose(); this.oldSpecial?.dispose();
    this.weather.removeFromParent(); this.weather.geometry.dispose(); this.weather.material.dispose();
    this.t.engine.renderer.toneMappingExposure = this.base.exposure; // the next theme starts from the engine's own look
    this.t.engine.controls.autoRotateSpeed = this.base.spin;
  }
}
