// Answering Claude from the monitor (galaxy game mode). A blocking hook (hooks/decide.js) asks the
// server for a decision: a permission (allow / deny), an AskUserQuestion answer, or, when Claude is
// about to stop, a queued "next order". The browser answers with a secret token, so another web page
// cannot approve anything. Nothing here waits unless a game page is open and present: otherwise the
// hook gets "no answer" at once and Claude Code asks in the terminal as usual.
import crypto from 'node:crypto';

export const WAIT_MS = 30_000;       // how long a hook may wait for the game (then the terminal asks)
export const PRESENCE_MS = 15_000;   // a game page counts as present this long after its last ping

export class Decisions {
  constructor({ broadcast = () => {}, now = () => Date.now(), waitMs = WAIT_MS } = {}) {
    this.token = crypto.randomBytes(18).toString('hex');
    this.items = new Map();   // id -> pending item
    this.orders = [];         // queued next orders: { id, text, created }
    this.broadcast = broadcast;
    this.now = now;
    this.waitMs = waitMs;
    this.lastPresence = -Infinity; // no game page has pinged yet
  }

  /** A game page pinged (with the token): it may answer for a while. */
  presence() { this.lastPresence = this.now(); }
  present() { return this.now() - this.lastPresence < PRESENCE_MS; }

  checkToken(token) {
    if (typeof token !== 'string' || token.length !== this.token.length) return false;
    return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(this.token));
  }

  /** What a page may show (no internals). */
  view(item) {
    const { id, kind, session, tool, detail, question, options, multi, created, deadline } = item;
    return { id, kind, session, tool, detail, question, options, multi, created, deadline };
  }

  list() { return [...this.items.values()].map((i) => this.view(i)); }

  /**
   * The hook asks. Resolves with the answer, or null when no game is present or nobody answered
   * in time (the terminal then asks as usual).
   */
  ask(req) {
    if (!this.present()) return Promise.resolve(null);
    const kind = req.kind === 'ask' ? 'ask' : 'permission';
    const id = crypto.randomUUID();
    const item = {
      id, kind,
      session: String(req.session || ''),
      tool: String(req.tool || ''),
      detail: String(req.detail || '').slice(0, 300),
      question: kind === 'ask' ? String(req.question || '').slice(0, 300) : undefined,
      options: kind === 'ask' ? (Array.isArray(req.options) ? req.options : []).slice(0, 6).map((o) => String(o).slice(0, 80)) : undefined,
      multi: kind === 'ask' ? Boolean(req.multi) : undefined,
      created: this.now(),
      deadline: this.now() + this.waitMs,
    };
    return new Promise((resolve) => {
      item.resolve = resolve;
      item.timer = setTimeout(() => this.settle(id, null, 'timeout'), this.waitMs);
      this.items.set(id, item);
      this.broadcast({ type: 'decision', item: this.view(item) });
    });
  }

  /**
   * The page answers. permission: { allow: true|false }; ask: { choice: index }.
   * @returns false when the token, the id or the answer is not valid
   */
  answer(id, answer, token) {
    if (!this.checkToken(token)) return false;
    const item = this.items.get(id);
    if (!item || !answer || typeof answer !== 'object') return false;
    let clean;
    if (item.kind === 'permission') {
      if (typeof answer.allow !== 'boolean') return false;
      clean = { allow: answer.allow };
    } else {
      const i = answer.choice;
      if (!Number.isInteger(i) || i < 0 || i >= item.options.length) return false;
      clean = { choice: i, label: item.options[i] };
    }
    this.settle(id, clean, 'answered');
    return true;
  }

  settle(id, answer, why) {
    const item = this.items.get(id);
    if (!item) return;
    clearTimeout(item.timer);
    this.items.delete(id);
    item.resolve(answer);
    this.broadcast({ type: 'decision_done', id, why });
  }

  // ------------------------------------------------------------------ next orders (Stop hook)
  /** The page queues an order for when Claude next stops. */
  queueOrder(text, token) {
    if (!this.checkToken(token)) return null;
    const t = String(text || '').trim().slice(0, 2000);
    if (!t) return null;
    const order = { id: crypto.randomUUID(), text: t, created: this.now() };
    this.orders.push(order);
    if (this.orders.length > 10) this.orders.shift();
    this.broadcast({ type: 'orders', orders: this.orders });
    return order;
  }

  cancelOrder(id, token) {
    if (!this.checkToken(token)) return false;
    const before = this.orders.length;
    this.orders = this.orders.filter((o) => o.id !== id);
    this.broadcast({ type: 'orders', orders: this.orders });
    return this.orders.length !== before;
  }

  /** The Stop hook takes the next order (oldest first), if any. Never waits. */
  takeOrder() {
    const order = this.orders.shift() || null;
    if (order) this.broadcast({ type: 'orders', orders: this.orders, taken: order });
    return order;
  }
}

/** Is a request's Origin this server (or absent: hooks, curl)? Other web pages are refused. */
export function sameOrigin(origin, port) {
  if (!origin) return true;
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}
