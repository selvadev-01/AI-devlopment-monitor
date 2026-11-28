// The nemesis: a villain born from failing tests that comes back across missions until the tests pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEMESES, MIN_HP, WOUND, newNemesis, nemesisOf, nemesisStep } from '../web/game/nemesis.js';
import { newMission, ending } from '../web/game/chapters.js';

const fail = { kind: 'test_result', ok: false };
const pass = { kind: 'test_result', ok: true };
const kinds = (n, events, story) => events.map((ev) => nemesisStep(n, ev.ev || ev, story, ev.opts)?.kind ?? null);

test('a failing test raises it, another failure makes it stronger, a pass destroys it', () => {
  const n = newNemesis();
  assert.deepEqual(kinds(n, [fail, fail, pass, pass]), ['rise', 'grow', 'fall', null]);
  assert.deepEqual([n.level, n.active, n.defeats], [0, false, 1]);
});

test('a passing run with no nemesis about does nothing', () => {
  const n = newNemesis();
  assert.equal(nemesisStep(n, pass), null);
  assert.equal(n.defeats, 0);
});

test('edits on failing files wound it, but only the tests can kill it', () => {
  const n = newNemesis();
  nemesisStep(n, fail);
  const edit = { ev: { kind: 'edit' }, opts: { onFailing: true } };
  const moves = kinds(n, Array(10).fill(edit));
  assert.equal(moves[0], 'wound');
  assert.equal(n.hp, MIN_HP);
  assert.ok(n.active, 'still alive after any number of edits');
  assert.equal(moves.at(-1), null, 'no more wounds once it is down to its last strength');
  assert.equal(nemesisStep(newNemesis(), { kind: 'edit' }, 'explorer', { onFailing: false }), null);
});

test('one wound takes WOUND hp', () => {
  const n = newNemesis();
  nemesisStep(n, fail);
  nemesisStep(n, { kind: 'create' }, 'explorer', { onFailing: true });
  assert.equal(n.hp, 100 - WOUND);
});

test('if Claude stops with the tests failing it escapes, keeps its level, and returns stronger', () => {
  const n = newNemesis();
  assert.deepEqual(kinds(n, [fail, fail, { kind: 'idle' }]), ['rise', 'grow', 'escape']);
  assert.deepEqual([n.active, n.level, n.escapes], [false, 2, 1]);
  const lurk = nemesisStep(n, { kind: 'prompt', detail: 'next task' }, 'bughunt');
  assert.equal(lurk.kind, 'lurk');
  assert.match(lurk.line, /Hive Queen.*Level 2/);
  const back = nemesisStep(n, fail, 'bughunt');
  assert.equal(back.kind, 'return');
  assert.equal(back.level, 3);
});

test('subagent test results and idles do not move it', () => {
  const n = newNemesis();
  assert.equal(nemesisStep(n, { ...fail, agent: 'a1' }), null);
  nemesisStep(n, fail);
  assert.equal(nemesisStep(n, { kind: 'idle', agent: 'a1' }), null);
  assert.ok(n.active);
});

test('every story has its own nemesis with a line for every moment', () => {
  const moments = ['rise', 'return', 'grow', 'wound', 'fall', 'escape', 'lurk'];
  const names = new Set();
  for (const [id, s] of Object.entries(NEMESES)) {
    names.add(s.name);
    for (const k of moments) assert.ok(s.lines[k], `${id} ${k}`);
  }
  assert.equal(names.size, Object.keys(NEMESES).length);
  assert.equal(nemesisOf('nope').name, NEMESES.explorer.name);
});

test('the mission ending names the nemesis that fell or got away', () => {
  const slain = newMission(1); slain.flags.add('slain'); slain.flags.add('passed');
  assert.equal(ending(slain, 'armada').title, 'The Dread Admiral Falls');
  const away = newMission(1); away.flags.add('escaped'); away.flags.add('failed');
  const e = ending(away, 'weaver');
  assert.equal(e.id, 'escaped');
  assert.match(e.text, /The Unraveller escaped/);
});
