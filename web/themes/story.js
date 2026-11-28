// Captain's log: the galaxy theme narrates the session as a voyage, one subtitle line per beat.
// Lines are typed out like a ship's terminal; a burst of events shows only the latest line.
import { displayName } from '../model.js';

const MIN_SHOW = 1.4;  // seconds a line stays before a newer one may replace it
const HOLD = 7;        // seconds a line stays when nothing new happens
const TYPE_CPS = 70;   // typed characters per second

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const baseName = (f) => (f || '').split('/').pop();
export const quote = (s, n = 90) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
/** A file's star-system name, for narration. */
export const systemName = (model, file) => { const m = model.nodes.get(file)?.module; return m ? displayName(m) : 'uncharted'; };

export class CaptainsLog {
  constructor(container, reducedMotion) {
    this.reduced = reducedMotion;
    this.el = document.createElement('div');
    this.el.className = 'story-log';
    this.el.setAttribute('aria-live', 'polite');
    this.el.innerHTML = '<span class="story-no"></span><span class="story-text"></span>';
    this.noEl = this.el.firstChild;
    this.textEl = this.el.lastChild;
    container.appendChild(this.el);
    this.n = 0;
    this.shown = -10; // time the current line went up
    this.until = 0;   // time it fades
    this.next = null; // line waiting for MIN_SHOW to pass
    this.typed = 0;
    this.full = '';
    this.now = 0;
  }

  /**
   * Queue a line. tone: read | edit | create | fail | ok | bash | agent | plain.
   * low: an escort's line; it never replaces a waiting line or a fresh one from the main ship.
   */
  say(text, tone = 'plain', low = false) {
    if (low && (this.next || this.now - this.shown < 3.5)) return;
    this.next = { text, tone };
  }

  /** Red alert / victory tint around the stage edge, for a few seconds. */
  alert(kind) {
    const host = this.el.parentElement;
    if (!host) return;
    host.classList.remove('story-red', 'story-green');
    void host.offsetWidth; // restart the animation
    host.classList.add(kind === 'fail' ? 'story-red' : 'story-green');
    clearTimeout(this.alertTimer);
    this.alertTimer = setTimeout(() => host.classList.remove('story-red', 'story-green'), 4000);
  }

  update(dt) {
    this.now += dt;
    if (this.next && this.now - this.shown > MIN_SHOW) {
      const { text, tone } = this.next;
      this.next = null;
      this.n++;
      this.full = text;
      this.typed = this.reduced ? text.length : 0;
      this.shown = this.now;
      this.until = this.now + HOLD;
      this.noEl.textContent = `LOG ${String(this.n).padStart(3, '0')}`;
      this.el.dataset.tone = tone;
      this.el.classList.add('on');
      this.render();
    }
    if (this.typed < this.full.length) {
      this.typed = Math.min(this.full.length, this.typed + dt * TYPE_CPS);
      this.render();
    }
    if (this.until && this.now > this.until) { this.until = 0; this.el.classList.remove('on'); }
  }

  render() {
    const k = Math.floor(this.typed);
    this.textEl.innerHTML = esc(this.full.slice(0, k)) + (k < this.full.length ? '<i class="story-caret"></i>' : '');
  }

  dispose() {
    clearTimeout(this.alertTimer);
    this.el.parentElement?.classList.remove('story-red', 'story-green');
    this.el.remove();
  }
}
