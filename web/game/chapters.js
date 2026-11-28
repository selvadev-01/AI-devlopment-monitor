// The mission as story data. A Claude session is told in chapters; which chapter opens, what it is
// called and how the mission ends all come from the tables below, driven by Claude's real events and
// the answers given from the game. Pure data and functions (no DOM, no three.js): game.js draws it.
//
// A chapter:  { id, kinds, when?, repeat?, flag?, titles: { story: title }, sub?, variants? }
//   kinds     event kinds that open it          when     extra test on the event
//   repeat    opens every time (else once)      flag     set on the mission when it opens
//   sub       text or (ev, mission) => text     variants [{ needs: flag, titles?, sub? }] first match wins
// Flags link the chapters: an earlier moment (a failed trial, a refused clearance, a fleet launched)
// changes how a later chapter is told. Allow and Deny are worth the same; the game never pays for one.

import { fill } from './nemesis.js';

const quote = (s, n = 110) => `“${String(s || '').slice(0, n)}”`;

export const CHAPTERS = [
  {
    id: 'orders', kinds: ['prompt'],
    titles: { explorer: 'The Orders', bughunt: 'The Briefing', armada: 'Battle Orders', terraform: 'The Brief', weaver: 'The Asking' },
    sub: (ev) => quote(ev.detail),
  },
  {
    id: 'recon', kinds: ['read', 'search'],
    titles: { explorer: 'Into the Unknown', bughunt: 'The Sweep', armada: 'Recon', terraform: 'Soil and Stone', weaver: 'Waking Stars' },
  },
  {
    id: 'forge', kinds: ['edit', 'create'],
    titles: { explorer: 'The Forge', bughunt: 'Burn It Out', armada: 'Fortify', terraform: 'Seeds of Life', weaver: 'The Weaving' },
    variants: [{ needs: 'held', sub: 'One path was refused. Claude builds another way.' }],
  },
  {
    id: 'fleet', kinds: ['agent_start'], flag: 'fleet',
    titles: { explorer: 'The Fleet Divides', bughunt: 'Release the Hunters', armada: 'Squadrons Launch', terraform: 'Gardeners Take Flight', weaver: 'Apprentices Gather' },
    sub: (ev) => ev.detail || '',
  },
  {
    id: 'trial', kinds: ['bash'], when: (ev) => Boolean(ev.isTest), repeat: true,
    titles: { explorer: 'The Trial', bughunt: 'The Bio-Scan', armada: 'The Battle', terraform: 'The Long Winter', weaver: 'The Test of the Pattern' },
    sub: 'The tests decide.',
    variants: [
      { needs: 'failed', titles: { explorer: 'The Rematch', bughunt: 'The Second Scan', armada: 'The Counter-Attack', terraform: 'The Thaw', weaver: 'The Rewoven Pattern' }, sub: 'It beat you once. The tests decide again.' },
      { needs: 'fleet', sub: 'The fleet stands with you. The tests decide.' },
    ],
  },
];

/** How a mission ends: the first ending whose test passes. */
export const ENDINGS = [
  { id: 'slayer', title: '{name} Falls', text: 'It rose from the failing tests. The tests passed, and it is gone.', when: (m) => m.flags.has('slain') },
  { id: 'escaped', title: 'It Got Away', text: '{name} escaped into the dark with the tests still failing. It will be back, stronger.', when: (m) => m.flags.has('escaped') && m.flags.has('failed') },
  { id: 'flawless', title: 'Flawless Voyage', text: 'The tests passed on the first run.', when: (m) => m.flags.has('passed') && !m.failedOnce },
  { id: 'comeback', title: 'Hard-Won Dawn', text: 'The tests failed, then passed.', when: (m) => m.flags.has('passed') },
  { id: 'unfinished', title: 'Unfinished Business', text: 'Failing tests are still out there.', when: (m) => m.flags.has('failed') },
  { id: 'untested', title: 'Untested Waters', text: 'Work was forged, but no trial was run.', when: (m) => m.edits + m.creates > 0 },
  { id: 'scout', title: 'Scouting Run', text: 'Worlds were charted; none were changed.', when: (m) => m.reads > 0 },
  { id: 'quiet', title: 'Quiet Watch', text: 'Nothing stirred.', when: () => true },
];

const LOG_MAX = 8;

export function newMission(n) {
  return {
    n, start: Date.now(), xp: 0, shown: new Set(), flags: new Set(), log: [], chapterNo: 0,
    reads: 0, edits: 0, creates: 0, testRuns: 0, failedOnce: false, agents: 0, comboMax: 0, unlockedNow: [], prompt: '',
  };
}

/**
 * One of Claude's events moves the mission on: counters and flags change, and a chapter may open.
 * Returns the chapter card { id, no, title, sub } or null. Subagent events never open chapters.
 */
export function step(m, ev, story = 'explorer') {
  if (!ev || (ev.agent && ev.kind !== 'agent_start')) return null;
  switch (ev.kind) {
    case 'read': case 'search': m.reads++; break;
    case 'edit': m.edits++; break;
    case 'create': m.creates++; break;
    case 'bash': if (ev.isTest) m.testRuns++; break;
    case 'test_result':
      if (ev.ok) { m.flags.add('passed'); m.flags.delete('failed'); }
      else { m.failedOnce = true; m.flags.add('failed'); m.flags.delete('passed'); }
      break;
    default: break;
  }
  const ch = CHAPTERS.find((c) => c.kinds.includes(ev.kind) && (!c.when || c.when(ev, m)));
  if (!ch || (!ch.repeat && m.shown.has(ch.id))) return null;
  const v = (ch.variants || []).find((x) => m.flags.has(x.needs)) || {}; // the flags as they were before this chapter
  m.shown.add(ch.id);
  m.chapterNo++;
  if (ch.flag) m.flags.add(ch.flag);
  const titles = { ...ch.titles, ...v.titles };
  const sub = v.sub ?? ch.sub ?? '';
  const attempt = ch.repeat && m.testRuns > 1 ? ` · Attempt ${m.testRuns}` : '';
  return { id: ch.id, no: m.chapterNo, title: (titles[story] || titles.explorer) + attempt, sub: typeof sub === 'function' ? sub(ev, m) : sub };
}

/** An answer given from the game is written into the mission's log and flags. Returns the log line. */
export function decide(m, item, answer) {
  let line;
  if (item.kind === 'permission') {
    m.flags.add(answer.allow ? 'cleared' : 'held');
    line = `${answer.allow ? 'Cleared' : 'Refused'} ${item.tool || 'a tool'}${item.detail ? `: ${String(item.detail).slice(0, 60)}` : ''}`;
  } else {
    m.flags.add('chose');
    line = `Chose “${String(item.options?.[answer.choice] ?? '?').slice(0, 60)}”`;
  }
  m.log.push(line);
  if (m.log.length > LOG_MAX) m.log.shift();
  return line;
}

/** The ending of a mission; {name} in it is the story's nemesis (nemesis.js). */
export function ending(m, story = 'explorer') {
  const e = ENDINGS.find((x) => x.when(m));
  return { ...e, title: fill(e.title, story), text: fill(e.text, story) };
}
