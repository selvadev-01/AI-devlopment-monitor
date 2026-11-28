// The nemesis: a recurring villain born from failing tests. It is the same enemy across missions,
// kept in the career, so it has a history with you:
//   a test run fails      it rises (or returns, stronger, if it escaped before); fails again: it grows
//   an edit on a failing  it is wounded (edits alone never kill it: only the tests can)
//   file
//   the tests pass        it falls, and its level resets
//   Claude stops with     it escapes into the dark, keeps its level, and comes back next time
//   tests still failing
// Pure data and functions (no DOM, no three.js): game.js and villain.js draw it.

export const NEMESES = {
  explorer: {
    name: 'The Void Wraith', color: '#9a6bff', spikes: 9, spikeLen: 1.5,
    lines: {
      rise: 'Something stirs in the dark between the stars. The Void Wraith has found us.',
      return: 'The Void Wraith is back. It remembers you. Level {level}.',
      grow: 'The Wraith feeds on the failure. Level {level}.',
      wound: 'A clean fix. The Wraith recoils.',
      fall: 'The Void Wraith comes apart in the light. The dark is just dark again.',
      escape: 'The Wraith slips away into the void. It will be back.',
      lurk: 'The Void Wraith is still out there. Level {level}.',
    },
  },
  bughunt: {
    name: 'The Hive Queen', color: '#8dff5a', spikes: 14, spikeLen: 0.9,
    lines: {
      rise: 'Deep in the failing code, something vast wakes. The Hive Queen.',
      return: 'The Hive Queen returns, her brood larger than before. Level {level}.',
      grow: 'Another failure. The Queen lays more eggs. Level {level}.',
      wound: 'A nest burns. The Queen shrieks.',
      fall: 'The Hive Queen is dead. The hive goes silent.',
      escape: 'The Queen crawls into the dark. She will breed again.',
      lurk: 'Somewhere, the Hive Queen is still breeding. Level {level}.',
    },
  },
  armada: {
    name: 'The Dread Admiral', color: '#ff3b3b', spikes: 5, spikeLen: 2.2,
    lines: {
      rise: 'Enemy flagship on the scope. The Dread Admiral takes the field.',
      return: 'The Dread Admiral returns with a bigger fleet. Level {level}.',
      grow: 'The Admiral calls in reinforcements. Level {level}.',
      wound: 'Direct hit on the Admiral\'s flagship.',
      fall: 'The Dread Admiral\'s flagship breaks apart. The line holds.',
      escape: 'The Admiral jumps away to regroup. This war is not over.',
      lurk: 'Intelligence says the Dread Admiral is rebuilding. Level {level}.',
    },
  },
  terraform: {
    name: 'The Blight', color: '#d9a03a', spikes: 18, spikeLen: 1.1,
    lines: {
      rise: 'A rot spreads where the tests fail. The Blight has taken root.',
      return: 'The Blight is back, its roots deeper. Level {level}.',
      grow: 'The Blight spreads to new ground. Level {level}.',
      wound: 'Fresh growth pushes the Blight back.',
      fall: 'The Blight withers. Green returns to the worlds.',
      escape: 'The Blight sinks back into the soil. It is waiting.',
      lurk: 'The Blight sleeps under the soil. Level {level}.',
    },
  },
  weaver: {
    name: 'The Unraveller', color: '#8a5cff', spikes: 12, spikeLen: 1.3,
    lines: {
      rise: 'A thread snaps. Then another. The Unraveller has come to the loom.',
      return: 'The Unraveller returns to pull at the pattern. Level {level}.',
      grow: 'More threads come loose. Level {level}.',
      wound: 'A thread rewoven. The Unraveller loses its grip.',
      fall: 'The Unraveller is bound in its own threads. The pattern holds.',
      escape: 'The Unraveller fades between the threads. It will pull again.',
      lurk: 'The Unraveller is still at the edge of the loom. Level {level}.',
    },
  },
};

export const WOUND = 18;    // hp an edit on a failing file takes
export const MIN_HP = 10;   // edits alone never kill it

export function newNemesis() {
  return { level: 0, hp: 0, active: false, defeats: 0, escapes: 0 };
}

/** The nemesis of a story (an unknown story gets the explorer's). */
export function nemesisOf(story) { return NEMESES[story] || NEMESES.explorer; }

/** Fill {name} and {level} into a line or a title. */
export function fill(text, story, n) {
  return String(text).replace(/\{name\}/g, nemesisOf(story).name).replace(/\{level\}/g, String(n?.level ?? 0));
}

/**
 * One of Claude's events moves the nemesis. n is the persistent state (career.nemesis).
 * onFailing: the event is an edit on a file whose tests fail. Returns the moment or null:
 * { kind: rise|return|grow|wound|fall|escape|lurk, level, hp, line }
 */
export function nemesisStep(n, ev, story = 'explorer', { onFailing = false } = {}) {
  if (!ev) return null;
  let kind = null;
  const main = !ev.agent;
  if (ev.kind === 'test_result' && main) {
    if (ev.ok) {
      if (n.active) { kind = 'fall'; n.active = false; n.level = 0; n.hp = 0; n.defeats++; }
    } else if (!n.active) {
      kind = n.level > 0 ? 'return' : 'rise';
      n.active = true; n.level++; n.hp = 100;
    } else {
      kind = 'grow'; n.level++; n.hp = 100;
    }
  } else if ((ev.kind === 'edit' || ev.kind === 'create') && onFailing && n.active) {
    if (n.hp > MIN_HP) { kind = 'wound'; n.hp = Math.max(MIN_HP, n.hp - WOUND); }
  } else if (ev.kind === 'idle' && main && n.active) {
    kind = 'escape'; n.active = false; n.hp = 0; n.escapes++;
  } else if (ev.kind === 'prompt' && main && !n.active && n.level > 0) {
    kind = 'lurk';
  }
  if (!kind) return null;
  return { kind, level: n.level, hp: n.hp, line: fill(nemesisOf(story).lines[kind], story, n) };
}
