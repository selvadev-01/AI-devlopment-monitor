// The server must never stall Claude's hooks: big logs and transcripts are read incrementally and in
// chunks, the event log is trimmed, and only source-file changes trigger a rescan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readLines } from '../server/jsonl.js';
import { readLog, listSessions, sessionEvents, rotateLog } from '../server/history.js';
import { readTranscript } from '../server/usage.js';
import { watchRelevant } from '../server/scanner.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'adm-perf-'));
const ev = (o) => JSON.stringify(o) + '\n';

test('readLines reads whole lines from an offset and leaves a torn last line', () => {
  const f = path.join(tmp(), 'a.jsonl');
  fs.writeFileSync(f, 'one\ntwo\nthr');
  const seen = [];
  let r = readLines(f, 0, Infinity, (l) => seen.push(l));
  assert.deepEqual(seen, ['one', 'two']);
  assert.equal(r.offset, 8);
  assert.equal(r.done, true);
  fs.appendFileSync(f, 'ee\nfour\n');
  r = readLines(f, r.offset, Infinity, (l) => seen.push(l));
  assert.deepEqual(seen, ['one', 'two', 'three', 'four']);
});

test('readLines stops at its byte budget and says there is more', () => {
  const f = path.join(tmp(), 'b.jsonl');
  const line = 'x'.repeat(1024 * 1024); // 1 MB lines, 10 of them
  fs.writeFileSync(f, Array(10).fill(line).join('\n') + '\n');
  let n = 0;
  const r = readLines(f, 0, 1, () => n++); // a tiny budget still reads one chunk
  assert.equal(r.done, false);
  assert.ok(n >= 1 && n < 10, `read ${n} lines`);
  let rest = 0;
  const r2 = readLines(f, r.offset, Infinity, () => rest++);
  assert.equal(n + rest, 10);
  assert.equal(r2.done, true);
});

test('a line longer than a chunk is still read whole', () => {
  const f = path.join(tmp(), 'c.jsonl');
  const big = 'y'.repeat(9 * 1024 * 1024);
  fs.writeFileSync(f, `${big}\nsmall\n`);
  const seen = [];
  readLines(f, 0, Infinity, (l) => seen.push(l.length));
  assert.deepEqual(seen, [big.length, 5]);
});

test('the event log is read incrementally and its sessions follow new lines', () => {
  const f = path.join(tmp(), 'events.jsonl');
  fs.writeFileSync(f, ev({ id: 1, ts: 1, session: 's1', kind: 'session', root: '/p' }) + ev({ id: 2, ts: 2, session: 's1', kind: 'read' }));
  assert.equal(readLog(f).length, 2);
  assert.equal(listSessions(f).length, 1);
  fs.appendFileSync(f, ev({ id: 3, ts: 3, session: 's1', kind: 'edit' }) + ev({ id: 4, ts: 4, session: 's2', kind: 'prompt', detail: 'hi' }) + ev({ id: 5, ts: 5, session: 's2', kind: 'read' }));
  assert.equal(readLog(f).length, 5);
  const sessions = listSessions(f);
  assert.equal(sessions.length, 2);
  assert.equal(sessionEvents(f, 's1@1').events.length, 3);
  assert.equal(sessions[0].firstPrompt, 'hi');
});

test('the event log is trimmed to its latest part when it grows too big', () => {
  const f = path.join(tmp(), 'events.jsonl');
  const lines = Array.from({ length: 2000 }, (_, i) => ev({ id: i + 1, ts: i, session: 's', kind: 'read', detail: 'z'.repeat(200) })).join('');
  fs.writeFileSync(f, lines);
  const before = fs.statSync(f).size;
  assert.equal(rotateLog(f, before + 1, 1000), false, 'under the limit: untouched');
  assert.equal(rotateLog(f, 100 * 1024, 50 * 1024), true);
  const after = fs.statSync(f).size;
  assert.ok(after <= 50 * 1024 && after > 40 * 1024, `kept ${after} bytes`);
  const events = readLog(f);
  assert.ok(events.length > 0);
  assert.equal(events.at(-1).id, 2000, 'the newest events are kept');
  assert.ok(fs.readFileSync(f, 'utf8').split('\n')[0].startsWith('{'), 'cut at a line');
});

test('a big transcript is caught up in the background, a chunk at a time', async () => {
  const f = path.join(tmp(), 'session.jsonl');
  const pad = 'p'.repeat(3000);
  const rows = [];
  for (let i = 0; i < 4000; i++) {
    rows.push(JSON.stringify({ type: 'assistant', timestamp: new Date(1e12 + i).toISOString(), pad,
      message: { id: `m${i}`, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1 } } }));
  }
  fs.writeFileSync(f, rows.join('\n') + '\n'); // ~12 MB: more than one call's budget
  const first = readTranscript(f).length;
  assert.ok(first > 0 && first < 4000, `first call read ${first}`);
  for (let i = 0; i < 100 && readTranscript(f).length < 4000; i++) await new Promise((r) => setTimeout(r, 30));
  assert.equal(readTranscript(f).length, 4000);
});

test('only source files and folders outside ignored folders trigger a rescan', () => {
  for (const p of ['src\\a.ts', 'app/main.py', 'src\\new-folder']) assert.equal(watchRelevant(p), true, p);
  for (const p of ['renders\\x.png', 'src/x.png', 'node_modules\\a.js', '.claude\\s.json', 'out\\b.js', 'README.md']) assert.equal(watchRelevant(p), false, p);
});
