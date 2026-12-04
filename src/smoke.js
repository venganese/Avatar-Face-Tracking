// Cartoon smoke: the border line itself smokes. Round puffs are born right on the line, all the way round,
// move outward, rise, drift backward and shrink away. They're clipped to outside the mask, so they never
// cover the face.
//
// Deliberately not realistic, and very cheap: at most ~36 puffs, each one flat-filled circle with a soft
// outline, drawn straight onto the picture (no blur, no offscreen layer, no per-pixel work).
// Puffs live in picture coordinates, so when you move your head they stay behind and leave a trail.
// "Backward" = away from where the face points: turn your head and the puffs are pushed the other way.

const MAX_PUFFS = 36;

export class Smoke {
  constructor({ rate = 12, fill = 'rgba(196, 188, 204, 1)', edge = 'rgba(150, 140, 162, 1)', opacity = 0.3 } = {}) {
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

    // Emit evenly along the whole border line (weighted by segment length).
    let total = 0;
    const segLen = border.map((p, i) => {
      const q = border[(i + 1) % n];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      total += l;
      return l;
    });
    this.carry += this.rate * dt * (f.present ? 1 : 0.4);
    while (this.carry >= 1) {
      this.carry -= 1;
      if (this.puffs.length >= MAX_PUFFS) this.puffs.shift();
      let pick = this.rand() * total;
      let i = 0;
      while (i < n - 1 && pick > segLen[i]) pick -= segLen[i++];
      const a = border[i];
      const b = border[(i + 1) % n];
      const k = this.rand();
      const x = a[0] + (b[0] - a[0]) * k;
      const y = a[1] + (b[1] - a[1]) * k;
      let nx = x - cx;
      let ny = y - cy;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      const speed = ied * (0.35 + 0.25 * this.rand());
      this.puffs.push({
        x,
        y,
        vx: nx * speed + bx * bk * ied * 0.8,
        vy: ny * speed + by * bk * ied * 0.8 - ied * (0.35 + 0.2 * this.rand()),
        age: 0,
        life: 1.3 + this.rand() * 0.9,
        size: ied * (0.09 + 0.06 * this.rand()),
        phase: this.rand() * 6.283,
      });
    }

    ctx.save();
    // Only outside the mask: the line smokes outward, the face stays clear.
    ctx.beginPath();
    ctx.rect(0, 0, ctx.canvas.width, ctx.canvas.height);
    border.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.clip('evenodd');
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
