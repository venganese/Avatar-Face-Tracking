// The real inside of your mouth, seen through the avatar's mouth opening, with a cartoon filter.
//
// Each tracked camera frame we cut out a small picture around your lips (about 80 px wide, so it's cheap and
// naturally soft), then flatten it into a few tone bands with stronger colour (a "posterize" cartoon look).
// The darkest band becomes the avatar's mouth colour, so the throat matches the cartoon.
// When drawing, that picture is stretched onto the avatar's mouth with the best-fitting 2D transform from your
// lip dots to the avatar's lip dots, and clipped to the inner-lip opening. Anything outside your own inner-lip
// outline is filled with the mouth colour first, so only what's really between your lips shows.
//
// Privacy: this is a small piece of your real camera picture (teeth, tongue). Turn it off with realMouth: false.

const CROP_W = 80;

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
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }
    const g = this.ctx;
    g.imageSmoothingEnabled = true;
    g.drawImage(video, x0, y0, sw, sh, 0, 0, cw, ch);
    this.cartoon(g, cw, ch);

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

  /** Posterize: auto-level, a few flat tone bands, punchier colour, darkest band = cartoon mouth colour. */
  cartoon(g, w, h) {
    const img = g.getImageData(0, 0, w, h);
    const d = img.data;
    // Auto-level from the 3rd to 97th percentile of brightness (mouths are often dim inside).
    const hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 4) hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8]++;
    const total = w * h;
    let lo = 0;
    let hi = 255;
    for (let a = 0, c = 0; a < 256; a++) {
      c += hist[a];
      if (c > total * 0.03) {
        lo = a;
        break;
      }
    }
    for (let a = 255, c = 0; a >= 0; a--) {
      c += hist[a];
      if (c > total * 0.03) {
        hi = a;
        break;
      }
    }
    const span = Math.max(24, hi - lo);
    const [dr, dg, db] = this.dark;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const gg = d[i + 1];
      const b = d[i + 2];
      const L = (r * 77 + gg * 150 + b * 29) >> 8;
      const n = Math.min(1, Math.max(0, (L - lo) / span));
      // Four flat bands.
      const band = n < 0.22 ? 0 : n < 0.5 ? 1 : n < 0.78 ? 2 : 3;
      if (band === 0) {
        d[i] = dr;
        d[i + 1] = dg;
        d[i + 2] = db;
        continue;
      }
      const Lq = [0, 105, 175, 245][band];
      const k = 1.5 * (Lq / Math.max(1, L)); // stronger colour, carried to the new brightness
      let R = Lq + (r - L) * k;
      let G = Lq + (gg - L) * k;
      let B = Lq + (b - L) * k;
      if (band === 1) {
        // Shadowy band leans toward the mouth colour so it blends into the throat.
        R = R * 0.6 + dr * 0.4 + 25;
        G = G * 0.6 + dg * 0.4;
        B = B * 0.6 + db * 0.4;
      }
      d[i] = R < 0 ? 0 : R > 255 ? 255 : R;
      d[i + 1] = G < 0 ? 0 : G > 255 ? 255 : G;
      d[i + 2] = B < 0 ? 0 : B > 255 ? 255 : B;
    }
    g.putImageData(img, 0, 0);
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
