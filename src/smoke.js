// Smoke that rises off the mask's border and drifts backward, behind the head.
//
// Everything here is cheap on purpose: one pre-blurred puff picture, at most a few hundred puffs, drawn into a
// quarter-size layer (1/16 of the pixels; smoke is blurry anyway) that is stretched onto the avatar in one go.
// Puffs live in picture coordinates, so when you move your head they stay behind and leave a trail.
//
// "Backward" = away from where the face points: turn your head and the smoke is pushed the other way (and up, like real smoke). Facing the camera straight, it just rises
// and spreads outward evenly.

const MAX_PUFFS = 260;

function puffSprite(color) {
  const s = 64;
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(s, s) : Object.assign(document.createElement('canvas'), { width: s, height: s });
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, color);
  // Smooth falloff (no hard core) so overlapping puffs blend into one soft plume.
  for (let i = 1; i < 8; i++) {
    const r = i / 8;
    grad.addColorStop(r, color.replace(/[\d.]+\)$/, `${(Math.cos(r * Math.PI) * 0.5 + 0.5) ** 1.6})`));
  }
  grad.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  return c;
}

export class Smoke {
  constructor({ rate = 90, color = 'rgba(214, 200, 192, 1)', warm = 'rgba(240, 170, 140, 1)', opacity = 0.4 } = {}) {
    this.rate = rate; // puffs per second across the whole border
    this.opacity = opacity;
    this.sprite = puffSprite(color);
    this.warmSprite = puffSprite(warm); // a few puffs near the border carry a sunset tint
    this.puffs = [];
    this.carry = 0;
    this.lastT = null;
    this.seed = 1;
    this.layer = null;
    this.scale = 0.25;
  }

  reset() {
    this.puffs.length = 0;
    this.carry = 0;
    this.lastT = null;
  }

  rand() {
    // Small fast PRNG (deterministic, so tests are repeatable).
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /**
   * Advance and draw. Call before the head is drawn so the smoke sits behind it.
   * @param ctx    2D context of the avatar picture
   * @param border [[x, y], …] the border line (face outline pushed out by the margin)
   * @param f      the rig frame (ied, up, noseTip, present)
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

    // Backward: opposite to the way the face is turned (f.turn: + = turned to screen right), plus screen-up.
    const turn = f.turn ?? 0;
    const bk = Math.min(1, Math.abs(turn) * 1.6); // 0 facing straight, 1 turned a fair bit
    const side = turn > 0 ? -1 : 1;
    const bx = (f.right?.[0] ?? 1) * side;
    const by = (f.right?.[1] ?? 0) * side;

    // Emit along the border (fewer while asleep).
    this.carry += this.rate * dt * (f.present ? 1 : 0.4);
    while (this.carry >= 1) {
      this.carry -= 1;
      if (this.puffs.length >= MAX_PUFFS) this.puffs.shift();
      const i = Math.floor(this.rand() * n);
      const k = this.rand();
      const a = border[i];
      const b = border[(i + 1) % n];
      const x = a[0] + (b[0] - a[0]) * k;
      const y = a[1] + (b[1] - a[1]) * k;
      let nx = x - cx;
      let ny = y - cy;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      // Points on the back side of the head (relative to where it faces) puff harder.
      const backSide = Math.max(0, nx * bx + ny * by);
      const down = ny > 0 ? 0.35 : 1; // the bottom edge puffs gently; smoke goes up, not down
      const speed = down * ied * (0.35 + 0.4 * this.rand()) * (1 + bk * backSide * 1.2);
      this.puffs.push({
        x: x - nx * ied * 0.04, // start just under the border line so it looks like it comes out of it
        y: y - ny * ied * 0.04,
        vx: nx * speed * 0.8 + bx * bk * ied * 0.9,
        vy: ny * speed * 0.8 + by * bk * ied * 0.9 - ied * (0.45 + 0.3 * this.rand()),
        age: 0,
        life: 1.6 + this.rand() * 1.4,
        size: ied * (0.16 + 0.12 * this.rand()),
        grow: ied * (0.75 + 0.55 * this.rand()),
        spin: this.rand() * 6.283,
        warm: this.rand() < 0.25,
      });
    }

    // Draw into the small layer.
    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    const lw = Math.max(1, Math.round(W * this.scale));
    const lh = Math.max(1, Math.round(H * this.scale));
    if (!this.layer || this.layer.width !== lw || this.layer.height !== lh) {
      this.layer = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(lw, lh) : Object.assign(document.createElement('canvas'), { width: lw, height: lh });
      this.lctx = this.layer.getContext('2d');
    }
    const outer = ctx;
    ctx = this.lctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, lw, lh);
    ctx.setTransform(lw / W, 0, 0, lh / H, 0, 0);

    // Move, swirl, draw. Older puffs first so newer ones sit on top near the border.
    ctx.save();
    let w = 0;
    for (const p of this.puffs) {
      p.age += dt;
      if (p.age >= p.life) continue;
      this.puffs[w++] = p;
      const u = p.age / p.life;
      // A gentle curl so it doesn't move in straight lines.
      const swirl = Math.sin(t * 2.1 + p.spin) * ied * 0.12;
      p.x += (p.vx + Math.cos(p.spin + t * 1.3) * swirl) * dt;
      p.y += (p.vy + Math.sin(p.spin + t * 1.7) * swirl * 0.5) * dt;
      p.vx *= 1 - 0.6 * dt; // air drag, but keep rising
      p.vy = p.vy * (1 - 0.6 * dt) - ied * 0.12 * dt;
      const r = p.size + p.grow * u;
      // Fade in fast, fade out slowly.
      const alpha = this.opacity * Math.min(1, u * 5) * (1 - u) ** 1.5;
      if (alpha <= 0.003) continue;
      ctx.globalAlpha = alpha;
      ctx.drawImage(p.warm && u < 0.5 ? this.warmSprite : this.sprite, p.x - r, p.y - r, r * 2, r * 2);
    }
    this.puffs.length = w;
    ctx.restore();
    outer.save();
    outer.imageSmoothingEnabled = true;
    outer.imageSmoothingQuality = 'low';
    outer.drawImage(this.layer, 0, 0, W, H);
    outer.restore();
  }
}
