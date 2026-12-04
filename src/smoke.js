// Smoke that pours out of the mask's border line.
//
// Soft puffs are born right on the line, all the way round (spread evenly by length), push outward, curl,
// rise, drift backward when you turn, and fade. They're clipped to outside the mask, so the face stays clear
// and the smoke looks like it's coming out of the line itself.
// Puffs live in picture coordinates, so when you move your head they stay behind and leave a trail.
//
// Kept cheap: one pre-blurred puff picture, at most ~160 puffs, drawn into a quarter-size layer (1/16 of the
// pixels; smoke is soft anyway) that's stretched onto the avatar in one go.

const MAX_PUFFS = 160;

function makeCanvas(w, h) {
  return typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
}

function puffSprite(r, g, b) {
  const s = 64;
  const c = makeCanvas(s, s);
  const x = c.getContext('2d');
  const grad = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  // Smooth falloff (no hard core) so overlapping puffs melt into one plume.
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    grad.addColorStop(t, `rgba(${r},${g},${b},${((Math.cos(t * Math.PI) * 0.5 + 0.5) ** 1.6).toFixed(3)})`);
  }
  x.fillStyle = grad;
  x.fillRect(0, 0, s, s);
  return c;
}

export class Smoke {
  constructor({ rate = 70, opacity = 0.55 } = {}) {
    this.rate = rate; // puffs per second along the whole line
    this.opacity = opacity;
    this.grey = puffSprite(212, 202, 214);
    this.warm = puffSprite(226, 234, 190); // a pale yellow-green tint while a puff is still near the line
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
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /**
   * Advance and draw.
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

    // Backward: opposite to the way the face is turned.
    const turn = f.turn ?? 0;
    const bk = Math.min(1, Math.abs(turn) * 1.6);
    const side = turn > 0 ? -1 : 1;
    const bx = (f.right?.[0] ?? 1) * side;
    const by = (f.right?.[1] ?? 0) * side;

    // Born on the line, spread evenly along its length.
    let total = 0;
    const seg = border.map((p, i) => {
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
      while (i < n - 1 && pick > seg[i]) pick -= seg[i++];
      const a = border[i];
      const b = border[(i + 1) % n];
      const k = this.rand();
      const x = a[0] + (b[0] - a[0]) * k;
      const y = a[1] + (b[1] - a[1]) * k;
      // Outward = perpendicular to the line, away from the face.
      let nx = b[1] - a[1];
      let ny = a[0] - b[0];
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl;
      ny /= nl;
      if (nx * (x - cx) + ny * (y - cy) < 0) {
        nx = -nx;
        ny = -ny;
      }
      const speed = ied * (0.5 + 0.4 * this.rand());
      this.puffs.push({
        x,
        y,
        vx: nx * speed + bx * bk * ied * 0.7,
        vy: ny * speed + by * bk * ied * 0.7 - ied * (0.2 + 0.15 * this.rand()),
        age: 0,
        life: 1.4 + this.rand() * 1.2,
        size: ied * (0.07 + 0.05 * this.rand()),
        grow: ied * (0.6 + 0.45 * this.rand()),
        spin: this.rand() * 6.283,
        warm: this.rand() < 0.4,
      });
    }

    // Draw into the small layer.
    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    const lw = Math.max(1, Math.round(W * this.scale));
    const lh = Math.max(1, Math.round(H * this.scale));
    if (!this.layer || this.layer.width !== lw || this.layer.height !== lh) {
      this.layer = makeCanvas(lw, lh);
      this.lctx = this.layer.getContext('2d');
    }
    const g = this.lctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, lw, lh);
    g.setTransform(lw / W, 0, 0, lh / H, 0, 0);
    let w = 0;
    for (const p of this.puffs) {
      p.age += dt;
      if (p.age >= p.life) continue;
      this.puffs[w++] = p;
      const u = p.age / p.life;
      // A gentle curl, so it doesn't move in straight lines.
      const swirl = Math.sin(t * 2.1 + p.spin) * ied * 0.1;
      p.x += (p.vx + Math.cos(p.spin + t * 1.3) * swirl) * dt;
      p.y += (p.vy + Math.sin(p.spin + t * 1.7) * swirl * 0.5) * dt;
      p.vx *= 1 - 0.6 * dt; // the outward push dies down…
      p.vy = p.vy * (1 - 0.6 * dt) - ied * 0.3 * dt; // …and it rises
      const r = p.size + p.grow * u;
      const alpha = this.opacity * Math.min(1, u * 6) * (1 - u) ** 1.5;
      if (alpha <= 0.004) continue;
      g.globalAlpha = alpha;
      g.drawImage(p.warm && u < 0.35 ? this.warm : this.grey, p.x - r, p.y - r, r * 2, r * 2);
    }
    this.puffs.length = w;

    // Onto the avatar, only outside the mask: it pours out of the line, the face stays clear.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    border.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.clip('evenodd');
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.layer, 0, 0, W, H);
    ctx.restore();
  }
}
