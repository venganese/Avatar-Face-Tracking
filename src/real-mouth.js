// The real inside of your mouth, seen through the avatar's mouth opening, with a cartoon filter.
//
// Each tracked camera frame we cut out a small picture around your lips (48 px wide: cheap, and blocky-soft
// when stretched), and give it a cartoon look with GPU filters (more contrast and colour, a warm tint).
// No pixels are ever read back to the CPU: on phones that stalls the whole pipeline and costs frames.
// When drawing, that picture is stretched onto the avatar's mouth with the best-fitting 2D transform from your
// lip dots to the avatar's lip dots, and clipped to the inner-lip opening. Anything outside your own inner-lip
// outline is filled with the mouth colour first, so only what's really between your lips shows.
//
// Privacy: this is a small piece of your real camera picture (teeth, tongue). Turn it off with realMouth: false.

const CROP_W = 48;

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function makeCanvas(w, h) {
  return typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
}

export class RealMouth {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.src = null; // crop-space x,y of each lip dot (Float32Array, per id in `ids`)
    this.ids = null;
    this.at = -Infinity;
    this.dark = [58, 13, 12];
  }

  reset() {
    this.at = -Infinity;
  }

  setStyle(style) {
    if (style?.mouth) this.dark = hexToRgb(style.mouth);
  }

  /**
   * Cut the mouth out of the camera frame that `lm` was tracked on.
   * @param video  the camera <video>
   * @param lm     the tracker's landmarks for that frame (normalised 0..1)
   * @param topo   topology (lipsOuter, lipsInner)
   * @param now    ms
   */
  grab(video, lm, topo, now) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh || !topo.lipsOuter?.length) return;
    if (!this.ids) this.ids = [...new Set([...topo.lipsOuter, ...topo.lipsInner])];
    const ids = this.ids;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const id of ids) {
      const x = lm[id].x * vw;
      const y = lm[id].y * vh;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const mx = (x1 - x0) * 0.12 + 2;
    const my = (y1 - y0) * 0.12 + 2;
    x0 = Math.max(0, Math.floor(x0 - mx));
    y0 = Math.max(0, Math.floor(y0 - my));
    x1 = Math.min(vw, Math.ceil(x1 + mx));
    y1 = Math.min(vh, Math.ceil(y1 + my));
    const sw = x1 - x0;
    const sh = y1 - y0;
    if (sw < 4 || sh < 4) return;
    const cw = CROP_W;
    const ch = Math.max(8, Math.min(96, Math.round((CROP_W * sh) / sw)));
    if (!this.canvas || this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas = makeCanvas(cw, ch);
      this.ctx = this.canvas.getContext('2d'); // GPU-backed: never read back
    }
    const g = this.ctx;
    g.imageSmoothingEnabled = true;
    g.globalCompositeOperation = 'source-over';
    // Cartoon look, all on the GPU (browsers without canvas filters just get the plain picture).
    g.filter = 'contrast(1.7) saturate(1.7) brightness(1.15)';
    g.drawImage(video, x0, y0, sw, sh, 0, 0, cw, ch);
    g.filter = 'none';
    // Warm it toward the mask's mouth colour in the shadows.
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = 'rgb(255, 205, 195)';
    g.fillRect(0, 0, cw, ch);
    g.globalCompositeOperation = 'source-over';

    const kx = cw / sw;
    const ky = ch / sh;
    if (!this.src || this.src.length !== ids.length * 2) this.src = new Float32Array(ids.length * 2);
    ids.forEach((id, i) => {
      this.src[i * 2] = (lm[id].x * vw - x0) * kx;
      this.src[i * 2 + 1] = (lm[id].y * vh - y0) * ky;
    });
    // Keep only what's between your lips: everything outside your inner-lip outline becomes the mouth colour
    // (the avatar's opening is boosted bigger than yours, so it would otherwise show lip and skin).
    const inner = topo.lipsInner;
    const idx = new Map(ids.map((id, i) => [id, i]));
    g.save();
    g.globalCompositeOperation = 'destination-in';
    g.beginPath();
    inner.forEach((id, i) => {
      const j = idx.get(id);
      i ? g.lineTo(this.src[j * 2], this.src[j * 2 + 1]) : g.moveTo(this.src[j * 2], this.src[j * 2 + 1]);
    });
    g.closePath();
    g.fill();
    g.globalCompositeOperation = 'destination-over';
    g.fillStyle = `rgb(${this.dark.join(',')})`;
    g.fillRect(0, 0, cw, ch);
    g.restore();
    this.at = now;
  }

  /**
   * Draw the cartoon mouth picture into the avatar's mouth opening (the caller has clipped to it).
   * Returns false if there's no fresh picture (the caller then draws cartoon teeth instead).
   */
  draw(ctx, f, now) {
    if (!this.canvas || !this.src || now - this.at > 300 || !f.present) return false;
    // Least-squares affine from crop-space lip dots to avatar lip dots: [X Y] = [x y 1] · M.
    const { pts } = f;
    const ids = this.ids;
    let sxx = 0, sxy = 0, sx = 0, syy = 0, sy = 0, n = 0;
    let bxX = 0, byX = 0, b1X = 0, bxY = 0, byY = 0, b1Y = 0;
    for (let i = 0; i < ids.length; i++) {
      const x = this.src[i * 2];
      const y = this.src[i * 2 + 1];
      const X = pts[ids[i] * 3];
      const Y = pts[ids[i] * 3 + 1];
      sxx += x * x; sxy += x * y; sx += x; syy += y * y; sy += y; n++;
      bxX += x * X; byX += y * X; b1X += X;
      bxY += x * Y; byY += y * Y; b1Y += Y;
    }
    const A = [
      [sxx, sxy, sx],
      [sxy, syy, sy],
      [sx, sy, n],
    ];
    const solve3 = (b) => {
      const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const D = det(A);
      if (Math.abs(D) < 1e-9) return null;
      return [0, 1, 2].map((c) => det(A.map((row, r) => row.map((v, k) => (k === c ? b[r] : v)))) / D);
    };
    const mx = solve3([bxX, byX, b1X]);
    const my = solve3([bxY, byY, b1Y]);
    if (!mx || !my) return false;
    ctx.save();
    ctx.transform(mx[0], my[0], mx[1], my[1], mx[2], my[2]);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.canvas, 0, 0);
    ctx.restore();
    return true;
  }
}
