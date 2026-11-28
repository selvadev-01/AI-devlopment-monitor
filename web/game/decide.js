// The page's side of answering Claude (see server/decisions.js, hooks/decide.js): the token from the
// WebSocket, the pending permission prompts and questions, the queued next orders, and a presence
// ping while a galaxy game page is open and visible (without it the hook does not wait at all).
const PING_MS = 5000;

export class DecideClient {
  constructor({ isActive, onChange }) {
    this.token = null;
    this.pending = new Map(); // id -> { id, kind, tool, detail, question, options, deadline }
    this.orders = [];
    this.isActive = isActive;
    this.onChange = onChange;
    this.timer = setInterval(() => this.ping(), PING_MS);
  }

  get ready() { return Boolean(this.token); }

  handle(msg) {
    if (msg.type === 'decisions') {
      this.token = msg.token;
      this.pending = new Map((msg.pending || []).map((i) => [i.id, i]));
      this.orders = msg.orders || [];
      this.ping();
    } else if (msg.type === 'decision') {
      this.pending.set(msg.item.id, msg.item);
    } else if (msg.type === 'decision_done') {
      this.pending.delete(msg.id);
    } else if (msg.type === 'orders') {
      this.orders = msg.orders || [];
    } else {
      return false;
    }
    this.onChange?.(msg);
    return true;
  }

  async post(path, body) {
    if (!this.token) return null;
    try {
      const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ADM-Token': this.token }, body: JSON.stringify(body) });
      return res.ok ? res.json() : null;
    } catch { return null; }
  }

  /** Tell the server a game page is here (only then does the hook wait for an answer). */
  async ping() {
    if (!this.token || !this.isActive() || document.hidden) return;
    const r = await this.post('/api/presence', {});
    if (r?.pending) { // catch up on anything missed while the socket reconnected
      const before = this.pending.size;
      this.pending = new Map(r.pending.map((i) => [i.id, i]));
      this.orders = r.orders || this.orders;
      if (before !== this.pending.size) this.onChange?.({ type: 'sync' });
    }
  }

  answer(id, answer) { return this.post('/api/answer', { id, answer }); }
  queueOrder(text) { return this.post('/api/orders', { text }); }
  cancelOrder(id) { return this.post('/api/orders/cancel', { id }); }
}
