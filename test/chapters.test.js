// The mission as story data: chapters open from Claude's events, flags change later chapters, and
// the ending is graded from what really happened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAPTERS, ENDINGS, newMission, step, decide, ending } from '../web/game/chapters.js';

const run = (m, events, story) => events.map((ev) => step(m, ev, story));

test('chapters open once, in the order Claude works, with the story\'s own titles', () => {
  const m = newMission(1);
  const cards = run(m, [{ kind: 'prompt', detail: 'fix the login bug' }, { kind: 'read' }, { kind: 'read' }, { kind: 'search' }, { kind: 'edit' }, { kind: 'create' }], 'bughunt');
  assert.deepEqual(cards.map((c) => c && c.title), ['The Briefing', 'The Sweep', null, null, 'Burn It Out', null]);
  assert.deepEqual(cards.filter(Boolean).map((c) => c.no), [1, 2, 3]);
  assert.equal(cards[0].sub, '“fix the login bug”');
  assert.deepEqual([m.reads, m.edits, m.creates], [3, 1, 1]);
});

test('an unknown story falls back to the explorer titles', () => {
  assert.equal(step(newMission(1), { kind: 'read' }, 'nope').title, 'Into the Unknown');
});

test('only test runs open the trial, every time, counting attempts', () => {
  const m = newMission(1);
  assert.equal(step(m, { kind: 'bash', isTest: false }), null);
  assert.equal(step(m, { kind: 'bash', isTest: true }).title, 'The Trial');
  step(m, { kind: 'test_result', ok: true });
  assert.equal(step(m, { kind: 'bash', isTest: true }).title, 'The Trial · Attempt 2');
});

test('a failed trial turns the next one into a rematch', () => {
  const m = newMission(1);
  step(m, { kind: 'bash', isTest: true });
  step(m, { kind: 'test_result', ok: false });
  const card = step(m, { kind: 'bash', isTest: true }, 'armada');
  assert.equal(card.title, 'The Counter-Attack · Attempt 2');
  assert.match(card.sub, /beat you once/);
});

test('a launched fleet and a refused clearance change later chapters', () => {
  const m = newMission(1);
  step(m, { kind: 'agent_start', agent: 'a1', detail: 'explore the api' });
  assert.match(step(m, { kind: 'bash', isTest: true }).sub, /fleet stands with you/);
  decide(m, { kind: 'permission', tool: 'Bash', detail: 'rm -rf build' }, { allow: false });
  assert.match(step(m, { kind: 'edit' }).sub, /refused/);
});

test('subagent work never opens a chapter or moves the counters', () => {
  const m = newMission(1);
  assert.equal(step(m, { kind: 'edit', agent: 'a1' }), null);
  assert.equal(step(m, { kind: 'test_result', ok: false, agent: 'a1' }), null);
  assert.deepEqual([m.edits, m.failedOnce, m.shown.size], [0, false, 0]);
});

test('answers are logged; allow and deny differ only in the flag', () => {
  const m = newMission(1);
  assert.equal(decide(m, { kind: 'permission', tool: 'Bash', detail: 'npm test' }, { allow: true }), 'Cleared Bash: npm test');
  assert.equal(decide(m, { kind: 'permission', tool: 'Write', detail: '' }, { allow: false }), 'Refused Write');
  assert.equal(decide(m, { kind: 'ask', options: ['Redis', 'SQLite'] }, { choice: 1 }), 'Chose “SQLite”');
  assert.deepEqual([...m.flags].sort(), ['chose', 'cleared', 'held']);
  for (let i = 0; i < 20; i++) decide(m, { kind: 'permission', tool: 'T' + i }, { allow: true });
  assert.equal(m.log.length, 8);
  assert.equal(m.log.at(-1), 'Cleared T19');
});

test('the ending is graded from what happened', () => {
  const end = (events) => { const m = newMission(1); run(m, events); return ending(m).id; };
  const t = { kind: 'bash', isTest: true }; const pass = { kind: 'test_result', ok: true }; const fail = { kind: 'test_result', ok: false };
  assert.equal(end([]), 'quiet');
  assert.equal(end([{ kind: 'read' }]), 'scout');
  assert.equal(end([{ kind: 'read' }, { kind: 'edit' }]), 'untested');
  assert.equal(end([{ kind: 'edit' }, t, pass]), 'flawless');
  assert.equal(end([{ kind: 'edit' }, t, fail]), 'unfinished');
  assert.equal(end([{ kind: 'edit' }, t, fail, t, pass]), 'comeback');
  assert.equal(end([{ kind: 'edit' }, t, pass, t, fail]), 'unfinished');
});

test('the tables are well formed', () => {
  for (const c of CHAPTERS) {
    assert.ok(c.id && c.kinds.length && c.titles.explorer, c.id);
    for (const v of c.variants || []) assert.ok(v.needs && (v.sub || v.titles), `${c.id} variant`);
  }
  assert.equal(new Set(CHAPTERS.map((c) => c.id)).size, CHAPTERS.length);
  assert.equal(ENDINGS.at(-1).when(newMission(0)), true, 'the last ending always applies');
});
