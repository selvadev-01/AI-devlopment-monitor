// Answering Claude from the game: the server's pending decisions and queued orders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Decisions, sameOrigin } from '../server/decisions.js';

const make = (opts = {}) => {
  let t = 1000;
  const sent = [];
  const d = new Decisions({ broadcast: (m) => sent.push(m), now: () => t, waitMs: 50, ...opts });
  return { d, sent, tick: (ms) => { t += ms; } };
};

test('no game page present: the hook gets no answer at once (the terminal asks)', async () => {
  const { d, sent } = make();
  assert.equal(await d.ask({ kind: 'permission', tool: 'Bash', detail: 'npm test' }), null);
  assert.equal(sent.length, 0);
});

test('a permission answered from the page with the token', async () => {
  const { d, sent } = make();
  d.presence();
  const pending = d.ask({ kind: 'permission', tool: 'Bash', detail: 'npm test' });
  const { item } = sent.find((m) => m.type === 'decision');
  assert.equal(item.tool, 'Bash');
  assert.equal(d.answer(item.id, { allow: true }, 'wrong-token'), false);
  assert.equal(d.answer(item.id, { allow: 'yes' }, d.token), false);
  assert.equal(d.answer(item.id, { allow: true }, d.token), true);
  assert.deepEqual(await pending, { allow: true });
  assert.equal(d.list().length, 0);
});

test('a question answered by option index; an index out of range is refused', async () => {
  const { d, sent } = make();
  d.presence();
  const pending = d.ask({ kind: 'ask', question: 'Which?', options: ['A', 'B'] });
  const { item } = sent.find((m) => m.type === 'decision');
  assert.equal(d.answer(item.id, { choice: 5 }, d.token), false);
  assert.equal(d.answer(item.id, { choice: 1 }, d.token), true);
  assert.deepEqual(await pending, { choice: 1, label: 'B' });
});

test('nobody answers in time: no answer, the page is told', async () => {
  const { d, sent } = make();
  d.presence();
  assert.equal(await d.ask({ kind: 'permission', tool: 'Bash' }), null);
  assert.ok(sent.some((m) => m.type === 'decision_done' && m.why === 'timeout'));
});

test('presence expires', () => {
  const { d, tick } = make();
  d.presence();
  assert.equal(d.present(), true);
  tick(16_000);
  assert.equal(d.present(), false);
});

test('next orders: queued with the token, taken oldest first, once', () => {
  const { d } = make();
  assert.equal(d.queueOrder('Run the tests', 'nope'), null);
  assert.equal(d.queueOrder('   ', d.token), null);
  d.queueOrder('Run the tests', d.token);
  const second = d.queueOrder('Then commit', d.token);
  assert.equal(d.takeOrder().text, 'Run the tests');
  assert.equal(d.cancelOrder(second.id, d.token), true);
  assert.equal(d.takeOrder(), null);
});

test('only this server (or no Origin, as from a hook) may call the answer endpoints', () => {
  assert.equal(sameOrigin(undefined, 7777), true);
  assert.equal(sameOrigin('http://localhost:7777', 7777), true);
  assert.equal(sameOrigin('http://127.0.0.1:7777', 7777), true);
  assert.equal(sameOrigin('http://evil.example', 7777), false);
  assert.equal(sameOrigin('http://localhost:9999', 7777), false);
});
