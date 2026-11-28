// Pilot radar, bottom left: who the enemies are and where the final enemy waits. The ship sits in
// the middle pointing up (the radar turns with it), enemies are red blips, the final enemy a large
// pulsing mark (shown at the rim, with its distance, when it is out of range), the next route stop
// gold, the station cyan, wingmen in their colours. Under it, one line: the enemy count, the final
// enemy's name and distance.
import { nemesisOf } from './nemesis.js';

const SIZE = 184; // css px

export class Radar {
  constructor(campaign) {
    this.c = campaign;
    this.t = campaign.t;
    this.el = document.createElement('div');
    this.el.className = 'radar';
    this.canvas = document.createElement('canvas');
    this.caption = document.createElement('div');
    this.caption.className = 'radar-cap';
    this.el.append(this.canvas, this.caption);
    this.t.engine.container.appendChild(this.el);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = this.canvas.height = SIZE * dpr;
    this.canvas.style.width = this.canvas.style.height = `${SIZE}px`;
    this.ctx = this.canvas.getContext('2d');
    this.ctx.scale(dpr, dpr);
    this.tick = 1;
  }

  /** The final enemy: the boss in the fight, else the nemesis on the map, else the Front it waits at. */
  finalFoe() {
    const c = this.c;
    const name = nemesisOf(this.t.story?.constructor.id).name;
    if (c.bossEnemy && !c.bossEnemy.dead) return { pos: c.bossEnemy.obj.position, name, live: true };
    const v = this.t.game?.villain;
    if (v?.present) return { pos: v.pos, name, live: true };
    const front = c.route?.stops.at(-1);
    if (front && !c.route.finished) return { pos: front.pos, name, live: false };
    return null;
  }

  draw(dt) {
    if ((this.tick += dt) < 1 / 30) return; // 30 fps is plenty
    this.tick = 0;
    const t = this.t; const c = this.c; const ctx = this.ctx;
    const ship = t.ship.position;
    const yaw = c.p.yaw ?? Math.atan2(c.p.fwd.x, c.p.fwd.z);
    const sy = Math.sin(yaw); const cy = Math.cos(yaw);
    const range = Math.min(600, Math.max(250, t.galaxyR * 0.35));
    const R = SIZE / 2 - 8; const mid = SIZE / 2;
    const now = t.engine.now;
    // world -> radar: forward is up, the ship's right is right
    const map = (p, clamp = false) => {
      const dx = p.x - ship.x; const dz = p.z - ship.z;
      const f = dx * sy + dz * cy; const r = -dx * cy + dz * sy;
      let x = (r / range) * R; let y = (-f / range) * R;
      const d = Math.hypot(x, y);
      const out = d > R;
      if (out && !clamp) return null;
      if (out) { x *= R / d; y *= R / d; }
      return { x: mid + x, y: mid + y, out };
    };

    ctx.clearRect(0, 0, SIZE, SIZE);
    // the scope: disc, range rings, a sweep
    ctx.save();
    ctx.beginPath(); ctx.arc(mid, mid, R + 4, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = 'rgba(4, 10, 14, 0.82)'; ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.strokeStyle = 'rgba(120, 220, 255, 0.16)'; ctx.lineWidth = 1;
    for (const k of [1, 0.5]) { ctx.beginPath(); ctx.arc(mid, mid, R * k, 0, Math.PI * 2); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(mid, mid - R); ctx.lineTo(mid, mid + R); ctx.moveTo(mid - R, mid); ctx.lineTo(mid + R, mid); ctx.stroke();
    if (ctx.createConicGradient) {
      const sweep = (now * 1.4) % (Math.PI * 2);
      const grad = ctx.createConicGradient(sweep, mid, mid);
      grad.addColorStop(0, 'rgba(120, 220, 255, 0.18)'); grad.addColorStop(0.08, 'rgba(120, 220, 255, 0)'); grad.addColorStop(1, 'rgba(120, 220, 255, 0)');
      ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(mid, mid, R, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    const dot = (p, r, color, glow = 0) => {
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = glow; ctx.fill(); ctx.shadowBlur = 0;
    };
    // the station and the next stop on the route
    const home = map(t.dockPoint(), true);
    ctx.fillStyle = '#8fe8ff'; ctx.fillRect(home.x - 3, home.y - 3, 6, 6);
    const nx = c.route?.next();
    if (nx && nx.kind === 'way') {
      const p = map(nx.pos, true);
      ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2); ctx.stroke();
    }
    // wingmen
    for (const s of t.scouts.map.values()) { const p = map(s.obj.position); if (p) dot(p, 2.5, '#' + s.color.getHexString()); }
    // enemies
    let foes = 0; let near = Infinity;
    for (const e of c.enemies) {
      if (e.dead || e.boss) continue;
      foes++;
      near = Math.min(near, ship.distanceTo(e.obj.position));
      const p = map(e.obj.position, true);
      dot(p, p.out ? 2 : 3, p.out ? 'rgba(255, 74, 58, 0.55)' : '#ff4a3a', 6);
    }
    // the final enemy
    const fin = this.finalFoe();
    if (fin) {
      const p = map(fin.pos, true);
      const pulse = 0.5 + 0.5 * Math.sin(now * 5);
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = fin.live ? `rgba(255, 60, 70, ${0.7 + 0.3 * pulse})` : 'rgba(255, 90, 74, 0.55)';
      ctx.shadowColor = '#ff3b3b'; ctx.shadowBlur = fin.live ? 10 + 8 * pulse : 4;
      const k = fin.live ? 6 : 4.5;
      ctx.fillRect(-k, -k, k * 2, k * 2);
      ctx.restore();
      if (fin.live) { ctx.strokeStyle = `rgba(255, 80, 80, ${0.5 * (1 - pulse)})`; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(p.x, p.y, 8 + 10 * pulse, 0, Math.PI * 2); ctx.stroke(); }
    }
    // the ship
    ctx.fillStyle = '#e8f6ff';
    ctx.beginPath(); ctx.moveTo(mid, mid - 7); ctx.lineTo(mid + 5, mid + 5); ctx.lineTo(mid, mid + 2); ctx.lineTo(mid - 5, mid + 5); ctx.closePath(); ctx.fill();

    // the caption, rebuilt only when it changes
    const dist = fin ? Math.round(ship.distanceTo(fin.pos) / 10) * 10 : 0; // tens: the caption does not churn every frame
    const line1 = foes ? `${foes} ${c.foe(foes === 1)} · nearest ${Math.round(near / 10) * 10}` : 'No enemies on scope';
    const line2 = fin ? `${fin.live ? 'Final enemy' : 'Final battle'}: ${fin.name} · ${dist}` : 'Final enemy beaten';
    const key = `${line1}|${line2}|${fin?.live ? 1 : 0}`;
    if (key !== this.capKey) {
      this.capKey = key;
      const a = document.createElement('span'); a.textContent = line1; if (foes) a.className = 'hot';
      const b = document.createElement('b'); b.textContent = line2; if (fin?.live) b.className = 'live';
      this.caption.replaceChildren(a, b);
    }
  }

  dispose() { this.el.remove(); }
}
