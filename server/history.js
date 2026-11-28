// Reads the event log (events.jsonl) and splits it into replayable session segments.
// A segment starts at a session's first event or at each SessionStart ("session" kind),
// so repeated runs with the same session id (e.g. the demo) stay separate.
import fs from 'node:fs';
import path from 'node:path';
import { readLines } from './jsonl.js';

// The log is append-only: each read parses only the lines added since the last one, and the
// session segments are kept up to date as they come (re-reading an 11 MB log on every usage
// refresh used to stall the server, and Claude's hooks with it).
let cache = null;

function freshCache(file) {
  return { file, offset: 0, size: 0, events: [], current: new Map(), segments: [] };
}

function addToSegments(c, e) {
  const sid = e.session || 'unknown';
  let seg = c.current.get(sid);
  if (!seg || e.kind === 'session') {
    seg = { key: `${sid}@${e.ts}`, session: sid, root: null, events: [] };
    c.current.set(sid, seg);
    c.segments.push(seg);
  }
  if (!seg.root && e.root) seg.root = e.root;
  seg.events.push(e);
}

function load(file) {
  let st;
  try { st = fs.statSync(file); } catch { cache = freshCache(file); return cache; }
  if (!cache || cache.file !== file || st.size < cache.size) cache = freshCache(file); // new, or rotated
  if (st.size > cache.offset) {
    const c = cache;
    // no byte budget here: a caller needs the whole log, and after the first read only new lines come
    const r = readLines(file, c.offset, Infinity, (line) => {
      let e; try { e = JSON.parse(line); } catch { return; } // skip a torn line
      c.events.push(e);
      addToSegments(c, e);
    });
    c.offset = r.offset;
    c.size = r.size;
  }
  return cache;
}

export function readLog(file) { return load(file).events; }

export function maxEventId(file) {
  return readLog(file).reduce((m, e) => Math.max(m, Number(e.id) || 0), 0);
}

const segmentsOf = (file) => load(file).segments;

/**
 * Keep the log from growing without end: when it passes maxBytes, drop the oldest sessions so about
 * keepBytes remain (cut at a line). Returns true when it rotated. Several monitor servers may share
 * the log; an event appended by another one in the instant between read and rename can be lost.
 */
export function rotateLog(file, maxBytes = 32 * 1024 * 1024, keepBytes = 12 * 1024 * 1024) {
  let st;
  try { st = fs.statSync(file); } catch { return false; }
  if (st.size <= maxBytes) return false;
  const fd = fs.openSync(file, 'r');
  let tail;
  try {
    const from = st.size - keepBytes;
    const buf = Buffer.allocUnsafe(keepBytes);
    const n = fs.readSync(fd, buf, 0, keepBytes, from);
    const nl = buf.indexOf(10);
    tail = buf.subarray(nl + 1, n);
  } finally { fs.closeSync(fd); }
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, tail);
  fs.renameSync(tmp, file);
  if (cache?.file === file) cache = null;
  return true;
}

export function listSessions(file) {
  return segmentsOf(file)
    .filter((s) => s.events.length > 1)
    .map((s) => ({
      key: s.key,
      session: s.session,
      root: s.root,
      project: s.root ? path.basename(s.root) : null,
      start: s.events[0].ts,
      end: s.events[s.events.length - 1].ts,
      count: s.events.length,
      firstPrompt: s.events.find((e) => e.kind === 'prompt')?.detail || null,
    }))
    .reverse();
}

export function sessionEvents(file, key) {
  return segmentsOf(file).find((s) => s.key === key) || null;
}
