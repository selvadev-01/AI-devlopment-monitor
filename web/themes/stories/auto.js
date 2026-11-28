// Auto story: the galaxy picks the tale that fits what Claude is doing right now. A window of the
// latest events is scored per story (failures -> Bug Hunt, building -> Terraform, subagents ->
// Armada, reading -> Explorer, a long quiet -> Weaver). A switch needs a clear lead over the story
// on screen and a gap since the last switch, so the galaxy never flickers between tales.

export const AUTO_ID = 'auto';
const WINDOW = 40;   // latest events considered
const GAP = 120;     // seconds between automatic switches
const QUIET = 180;   // seconds without work before the calm story takes over
const LEAD = 1.25;   // the new story must beat the current one by this factor (plus a margin)

const REASONS = {
  explorer: 'Claude is reading and searching',
  bughunt: 'the tests keep failing',
  armada: 'subagents are out in force',
  terraform: 'a building streak',
  weaver: 'all is quiet',
};

export class AutoDirector {
  constructor(theme) {
    this.t = theme;
    this.events = [];
    this.lastSwitch = -1e9;
    this.lastWork = theme.engine.now;
  }

  /** The first pick, from the session so far (the event window starts empty after a reload). */
  initial() {
    const m = this.t.model;
    let id = 'explorer';
    if (m.failing.size) id = 'bughunt';
    else if (m.agents.size > 1) id = 'armada';
    else if (m.modified.size + m.created.size >= 5) id = 'terraform';
    return [id, REASONS[id]];
  }

  scores() {
    const s = { explorer: 0, bughunt: 0, armada: 0, terraform: 0, weaver: 0 };
    for (const e of this.events) {
      if (e.agent) s.armada += 0.6;
      switch (e.kind) {
        case 'read': case 'search': s.explorer += 1; break;
        case 'edit': case 'create': s.terraform += 1.2; break;
        case 'test_result': if (e.ok) s.bughunt -= 3; else s.bughunt += 6; break;
        case 'bash_result': if (!e.ok) s.bughunt += 1.5; break;
        case 'agent_start': s.armada += 4; break;
        default: break;
      }
    }
    return s;
  }

  /** Note one event; returns [storyId, reason] when the tale should turn, else null. */
  note(ev) {
    const now = this.t.engine.now;
    if (ev.kind !== 'idle' && ev.kind !== 'notify') this.lastWork = now;
    this.events.push({ kind: ev.kind, ok: ev.ok, agent: Boolean(ev.agent) });
    if (this.events.length > WINDOW) this.events.shift();
    const cur = this.t.story.constructor.id;
    const waking = cur === 'weaver' && ev.kind !== 'idle' && !ev.agent; // work resumed: leave the calm story at once
    if (!waking && now - this.lastSwitch < GAP) return null;
    const s = this.scores();
    const best = Object.keys(s).reduce((a, b) => (s[b] > s[a] ? b : a));
    if (best === cur || s[best] <= 0) return null;
    if (!waking && s[best] < (s[cur] || 0) * LEAD + 1.5) return null;
    this.lastSwitch = now;
    return [best, REASONS[best]];
  }

  /** Called every frame: a long quiet turns the tale to the Weaver. */
  tick() {
    const now = this.t.engine.now;
    if (this.t.story.constructor.id === 'weaver') return null;
    if (now - this.lastWork < QUIET || now - this.lastSwitch < GAP / 2) return null;
    this.lastSwitch = now;
    return ['weaver', REASONS.weaver];
  }
}
