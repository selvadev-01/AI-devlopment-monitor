#!/usr/bin/env node
// Blocking Claude Code hook: lets the AI Dev Monitor's galaxy game answer Claude.
//   PermissionRequest            -> the game's Allow / Deny
//   PreToolUse (AskUserQuestion) -> the warp gate picked in the game (one single-choice question)
//   Stop                         -> a "next order" queued in the game makes Claude carry on
// When no game page is open, or nobody answers in time, it prints nothing and Claude Code asks in
// the terminal as usual. Never fails Claude: any error means "no answer", exit code 0.
// Each call is logged (hook name and payload keys, not file contents) to data/decide-log.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = process.env.MONITOR_PORT || 7777;
const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const WAIT_MS = 35_000; // the server answers within 30 s

function log(entry) {
  try { fs.appendFileSync(path.join(DATA, 'decide-log.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n'); } catch { /* never fail */ }
}

const short = (s, n = 200) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
function describe(tool, input = {}) {
  if (input.command) return short(input.command);
  if (input.file_path) return short(input.file_path);
  if (input.url) return short(input.url);
  return short(Object.keys(input).join(', '));
}

async function ask(body, timeout) {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/decide`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout),
  });
  return res.ok ? res.json() : null;
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', async () => {
  let p = {};
  try { p = JSON.parse(raw || '{}'); } catch { process.exit(0); }
  const hook = p.hook_event_name;
  const input = p.tool_input || {};
  const entry = { hook, tool: p.tool_name, keys: Object.keys(p).sort(), inputKeys: Object.keys(input).sort() };
  let out = null;
  try {
    if (hook === 'PermissionRequest') {
      const r = await ask({ kind: 'permission', session: p.session_id, tool: p.tool_name, detail: describe(p.tool_name, input) }, WAIT_MS);
      if (r?.answer) {
        out = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: r.answer.allow ? { behavior: 'allow' } : { behavior: 'deny', message: 'Denied from the AI Dev Monitor game.' } } };
      }
    } else if (hook === 'PreToolUse' && p.tool_name === 'AskUserQuestion') {
      const qs = input.questions || [];
      const q = qs[0];
      // one single-choice question only; anything else stays in the terminal
      if (qs.length === 1 && q && !q.multiSelect && Array.isArray(q.options) && q.options.length) {
        const labels = q.options.map((o) => o.label || String(o));
        const r = await ask({ kind: 'ask', session: p.session_id, tool: 'AskUserQuestion', question: q.question, options: labels }, WAIT_MS);
        if (r?.answer?.label) {
          out = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Answered in the AI Dev Monitor game.', updatedInput: { ...input, answers: { [q.question]: r.answer.label } } } };
        }
      }
    } else if (hook === 'Stop') {
      if (!p.stop_hook_active) { // never chain: one order per stop
        const r = await ask({ kind: 'stop', session: p.session_id }, 1500);
        if (r?.order) out = { decision: 'block', reason: `New orders from the AI Dev Monitor game: ${r.order}` };
      }
    }
  } catch (e) {
    entry.error = e.name || 'error';
  }
  entry.answered = Boolean(out);
  if (out) entry.output = out;
  log(entry);
  if (out) process.stdout.write(JSON.stringify(out));
  process.exit(0);
});
