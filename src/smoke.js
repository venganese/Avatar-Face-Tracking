// Cartoon smoke: a few round puffs that pop off the mask's border, rise, drift backward and shrink away.
//
// Deliberately not realistic, and very cheap: at most ~36 puffs, each one flat-filled circle with a soft
// outline, drawn straight onto the picture (no blur, no offscreen layer, no per-pixel work).
// Puffs live in picture coordinates, so when you move your head they stay behind and leave a trail.
// "Backward" = away from where the face points: turn your head and the puffs are pushed the other way.

const MAX_PUFFS = 36;

export class Smoke {
  constructor({ rate = 9, fill = 'rgba(196, 188, 204, 1)', edge = 'rgba(150, 140, 162, 1)', opacity = 0.3 } = {}) {
    this.rate = rate; // puffs per second across the whole border
    this.fill = fill;
    this.edge = edge;
    this.opacity = opacity;
    this.puffs = [];
    this.carry = 0;
    this.lastT = null;
    this.seed = 1;
  }

  reset() {
    this.puffs.length = 0;
    this.carry = 0;
    this.lastT = null;
  }

  rand() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /**
   * Advance and draw. Call before the head is drawn so the smoke sits behind it.
   * @param ctx    2D context of the avatar picture
   * @param border [[x, y], …] the border line (face outline pushed out by the margin)
   * @param f      the rig frame (ied, turn, right, present)
   * @param t      seconds
   */
  draw(ctx, border, f, t) {
    const dt = this.lastT == null ? 1 / 60 : Math.min(0.1, Math.max(0, t - this.lastT));
    this.lastT = t;
    const ied = f.ied;
    const n = border.length;
    let cx = 0;
    let cy = 0;
    for (const [x, y] of border) {
      cx += x;
      cy += y;
    }
    cx /= n;
    cy /= n;

    const turn = f.turn ?? 0;
    const bk = Math.min(1, Math.abs(turn) * 1.6);
    const side = turn > 0 ? -1 : 1;
    const bx = (f.right?.[0] ?? 1) * side;
    const by = (f.right?.[1] ?? 0) * side;

    // Emit from the upper two-thirds of the border (puffs rise; the chin doesn't smoke).
    this.carry += this.rate * dt * (f.present ? 1 : 0.4);
    while (this.carry >= 1) {
      this.carry -= 1;
      if (this.puffs.length >= MAX_PUFFS) this.puffs.shift();
      let a;
      let b;
      let tries = 0;
      do {
        const i = Math.floor(this.rand() * n);
        a = border[i];
        b = border[(i + 1) % n];
      } while (a[1] > cy + ied * 0.4 && ++tries < 6);
      const k = this.rand();
      const x = a[0] + (b[0] - a[0]) * k;
      const y = a[1] + (b[1] - a[1]) * k;
      let nx = x - cx;
      let ny = y - cy;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      const speed = ied * (0.25 + 0.2 * this.rand());
      this.puffs.push({
        x,
        y,
        vx: nx * speed * 0.6 + bx * bk * ied * 0.8,
        vy: ny * speed * 0.4 + by * bk * ied * 0.8 - ied * (0.5 + 0.25 * this.rand()),
        age: 0,
        life: 1.3 + this.rand() * 0.9,
        size: ied * (0.09 + 0.06 * this.rand()),
        phase: this.rand() * 6.283,
      });
    }

    ctx.save();
    ctx.lineWidth = Math.max(1, ied * 0.025);
    ctx.strokeStyle = this.edge;
    ctx.fillStyle = this.fill;
    let w = 0;
    for (const p of this.puffs) {
      p.age += dt;
      if (p.age >= p.life) continue;
      this.puffs[w++] = p;
      const u = p.age / p.life;
      p.x += (p.vx + Math.sin(p.phase + t * 2.4) * ied * 0.12) * dt;
      p.y += p.vy * dt;
      // Pop in, swell, then shrink away (cartoon timing).
      const r = p.size * (u < 0.15 ? u / 0.15 : 1 + 0.6 * (u - 0.15)) * (u > 0.75 ? (1 - u) / 0.25 : 1);
      if (r <= 0.5) continue;
      ctx.globalAlpha = this.opacity * (u > 0.75 ? (1 - u) / 0.25 : 1);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    this.puffs.length = w;
    ctx.restore();
  }
}
