#!/usr/bin/env node
// SessionStart hook (installed as an async command hook next to the http hooks): if the monitor is
// not running, start it in the background for this session's folder, then deliver the SessionStart
// event the http hook could not (it fired while nothing was listening). Never blocks Claude, never
// prints hook output, and does nothing if another program holds the port.
const pi = process.argv.indexOf('--port');
if (pi > -1) process.env.MONITOR_PORT = process.argv[pi + 1]; // read by serverctl.js when it loads
const { health, ensureRunning, PORT, monitorUrl } = await import('./serverctl.js');
const { spawn } = await import('node:child_process');

/** Open a URL in the default browser, detached (never waits for it). */
function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

/** "Open on start" setting: show the monitor when a session starts and no monitor page is open. */
async function openIfWanted(cwd) {
  const get = (p) => fetch(`http://127.0.0.1:${PORT}${p}`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json());
  const settings = await get('/api/settings');
  if (!settings?.openOnStart) return;
  const { pages } = await get('/api/viewers').catch(() => ({ pages: 0 }));
  if (!pages) openBrowser(monitorUrl(PORT, cwd || null));
}

const readStdin = () => new Promise((resolve) => {
  if (process.stdin.isTTY) return resolve('');
  let s = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { s += c; });
  process.stdin.on('end', () => resolve(s));
  setTimeout(() => resolve(s), 1500); // stdin left open: go on with what arrived
});

try {
  let payload = null;
  try { payload = JSON.parse(await readStdin()); } catch { /* run by hand */ }
  let up = Boolean(await health());
  if (!up) {
    const h = await ensureRunning({ project: payload?.cwd });
    up = Boolean(h);
    if (h && payload?.hook_event_name) {
      await fetch(`http://127.0.0.1:${PORT}/event`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        signal: AbortSignal.timeout(2000),
      }).catch(() => {});
    }
  }
  if (up && payload?.hook_event_name === 'SessionStart') await openIfWanted(payload.cwd).catch(() => {});
} catch { /* a monitor problem must never disturb Claude */ }
process.exit(0);
