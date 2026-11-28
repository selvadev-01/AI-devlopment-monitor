// Game feel: which tier each of Claude's events gets, and that the tiers stay in proportion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEEL, TONES, tierFor, Throttle } from '../web/game/feel.js';

test('each tier is stronger than the one below it', () => {
  for (const key of ['shake', 'stop', 'particles', 'reach', 'ring', 'gain']) {
    assert.ok(FEEL.small[key] <= FEEL.medium[key], `${key}: small <= medium`);
    assert.ok(FEEL.medium[key] < FEEL.heavy[key], `${key}: medium < heavy`);
  }
  assert.equal(FEEL.small.stop, 0, 'a small beat never freezes the world');
  assert.ok(FEEL.heavy.stop <= 0.12, 'the longest freeze stays a beat, not a stall');
});

test('events map to a tier and a known tone', () => {
  assert.deepEqual(tierFor({ kind: 'read' }), { tier: 'small', tone: 'scan' });
  assert.deepEqual(tierFor({ kind: 'edit' }), { tier: 'medium', tone: 'forge' });
  assert.deepEqual(tierFor({ kind: 'create' }), { tier: 'medium', tone: 'ok' });
  assert.deepEqual(tierFor({ kind: 'bash_result', ok: true }), { tier: 'small', tone: 'ok' });
  assert.deepEqual(tierFor({ kind: 'bash_result', ok: false }), { tier: 'medium', tone: 'fail' });
  assert.deepEqual(tierFor({ kind: 'test_result', ok: true }), { tier: 'heavy', tone: 'ok' });
  assert.deepEqual(tierFor({ kind: 'test_result', ok: false }), { tier: 'heavy', tone: 'fail' });
  for (const kind of ['read', 'search', 'edit', 'create', 'agent_start', 'bash_result', 'test_result']) {
    const fb = tierFor({ kind, ok: true });
    assert.ok(FEEL[fb.tier] && TONES[fb.tone], kind);
  }
});

test('quiet events and subagent chatter get no feedback', () => {
  for (const kind of ['prompt', 'notify', 'ask', 'answer', 'idle', 'bash', 'session']) assert.equal(tierFor({ kind }), null, kind);
  assert.equal(tierFor(null), null);
  assert.equal(tierFor({ kind: 'read', agent: 'a1' }), null);
  assert.equal(tierFor({ kind: 'test_result', ok: true, agent: 'a1' }), null);
  assert.deepEqual(tierFor({ kind: 'edit', agent: 'a1' }), { tier: 'small', tone: 'forge' });
});

test('a burst of small beats is thinned; bigger beats always pass', () => {
  const th = new Throttle(0.12);
  assert.equal(th.pass('small', 1), true);
  assert.equal(th.pass('small', 1.05), false);
  assert.equal(th.pass('medium', 1.05), true);
  assert.equal(th.pass('heavy', 1.05), true);
  assert.equal(th.pass('small', 1.13), true);
});
