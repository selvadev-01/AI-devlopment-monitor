// Game feel in three tiers, so a small beat never outshouts a big one: every scoring moment goes
// through GameLayer.feedback(tier, at, tone) and gets camera shake, a short freeze (hit-stop),
// particles, a ring, a screen pulse and a sound in proportion. All the numbers live in FEEL.

/** shake: camera trauma (0-1) · stop: world freeze in seconds · particles/reach: the burst ·
 *  ring: shock ring radius (0 = none) · pulse: screen edge glow · gain/notes/len: the sound. */
export const FEEL = {
  small: { shake: 0.12, stop: 0, particles: 8, reach: 2, ring: 0, pulse: false, gain: 0.025, notes: [1], len: 0.06 },
  medium: { shake: 0.34, stop: 0.06, particles: 60, reach: 6, ring: 12, pulse: false, gain: 0.05, notes: [1, 1.5], len: 0.1 },
  heavy: { shake: 0.7, stop: 0.11, particles: 200, reach: 11, ring: 24, pulse: true, gain: 0.08, notes: [1, 1.25, 1.5, 2], len: 0.16 },
};

/** A tone is a colour and the base pitch of its sound. */
export const TONES = {
  scan: { color: '#7fe8ff', hz: 880 },
  forge: { color: '#ffb347', hz: 587 },
  ok: { color: '#3ddc84', hz: 659 },
  fail: { color: '#ff5a5f', hz: 196 },
  gold: { color: '#ffd27a', hz: 784 },
};

const SMALL_GAP = 0.12; // seconds: small beats closer together than this are dropped

/** Which tier and tone one of Claude's events gets, or null for no feedback. */
export function tierFor(ev) {
  if (!ev) return null;
  if (ev.agent) return ev.kind === 'edit' || ev.kind === 'create' ? { tier: 'small', tone: 'forge' } : null; // escorts stay quiet
  switch (ev.kind) {
    case 'read': case 'search': return { tier: 'small', tone: 'scan' };
    case 'edit': return { tier: 'medium', tone: 'forge' };
    case 'create': return { tier: 'medium', tone: 'ok' };
    case 'agent_start': return { tier: 'medium', tone: 'scan' };
    case 'bash_result': return ev.ok ? { tier: 'small', tone: 'ok' } : { tier: 'medium', tone: 'fail' };
    case 'test_result': return { tier: 'heavy', tone: ev.ok ? 'ok' : 'fail' };
    default: return null;
  }
}

/** Drops small beats that come too fast (a burst of reads is one tick, not twenty). */
export class Throttle {
  constructor(gap = SMALL_GAP) { this.gap = gap; this.last = -Infinity; }
  pass(tier, now) {
    if (tier !== 'small') return true;
    if (now - this.last < this.gap) return false;
    this.last = now;
    return true;
  }
}

/** Short synthesized sounds (no audio files). Silent until the user has touched the page. */
export class Sfx {
  constructor(on = true) {
    this.on = on;
    this.ctx = null;
    this.unlocked = false;
    this.unlock = () => { this.unlocked = true; };
    window.addEventListener('pointerdown', this.unlock, { once: true });
    window.addEventListener('keydown', this.unlock, { once: true });
  }

  play(tier, tone) {
    const f = FEEL[tier]; const hz = TONES[tone]?.hz;
    if (!this.on || !this.unlocked || !f || !hz) return;
    try {
      const ctx = this.ctx ??= new AudioContext();
      const falling = tone === 'fail';
      f.notes.forEach((mul, i) => {
        const o = ctx.createOscillator(); const g = ctx.createGain();
        o.type = falling ? 'sawtooth' : 'triangle';
        o.frequency.value = falling ? hz / mul : hz * mul;
        const t = ctx.currentTime + i * f.len * 0.7;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(f.gain, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + f.len);
        o.connect(g).connect(ctx.destination);
        o.start(t); o.stop(t + f.len + 0.02);
      });
    } catch { /* no audio device: the game plays silent */ }
  }

  dispose() {
    window.removeEventListener('pointerdown', this.unlock);
    window.removeEventListener('keydown', this.unlock);
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
