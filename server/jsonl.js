// Reading append-only JSONL files (the event log, Claude Code transcripts) without stalling the
// server. A transcript can be hundreds of MB; reading it in one go allocates that much and blocks
// the event loop for seconds, and Claude's hooks wait on this server. So lines are read from a
// byte offset in chunks, a call stops after a byte budget, and the caller continues later.
import fs from 'node:fs';

const CHUNK = 4 * 1024 * 1024;

/**
 * Read whole lines from `offset`, at most about `budget` bytes. Calls onLine(text) per line.
 * A torn last line (still being written) is left for the next call.
 * Returns { offset, size, done }: done is false only when the budget ran out with more to read.
 */
export function readLines(file, offset, budget, onLine) {
  let size;
  try { size = fs.statSync(file).size; } catch { return { offset, size: 0, done: true }; }
  if (size <= offset) return { offset, size, done: true };
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return { offset, size, done: true }; }
  let read = 0;
  let out = false; // stopped by the budget
  try {
    let want = CHUNK;
    while (offset < size) {
      if (read >= budget) { out = true; break; }
      const len = Math.min(want, size - offset);
      const buf = Buffer.allocUnsafe(len);
      const n = fs.readSync(fd, buf, 0, len, offset);
      const end = n > 0 ? buf.lastIndexOf(10, n - 1) : -1;
      if (end < 0) {
        if (offset + n >= size) break;   // only a torn line is left
        want *= 2;                       // one line longer than the chunk: read more at once
        continue;
      }
      const text = buf.toString('utf8', 0, end);
      let start = 0;
      for (;;) {
        const nl = text.indexOf('\n', start);
        const line = nl < 0 ? text.slice(start) : text.slice(start, nl);
        if (line) onLine(line);
        if (nl < 0) break;
        start = nl + 1;
      }
      offset += end + 1;
      read += end + 1;
      want = CHUNK;
    }
  } finally { fs.closeSync(fd); }
  return { offset, size, done: !out };
}
