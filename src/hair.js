// Hairstyles: original cartoon hair that sits on the mask's border and moves with your head.
// (Invented: the face model has no hair dots.) Pick one before going live; it can also be changed live.
//
// Hair is built around the real border line, not a generic oval: for any angle around the top of the head we
// know how far out the border is (`head.R(θ)`), so the hair hugs your actual head shape and margin.
// θ is measured in head space: 0 = your right side, 90° = straight up, 180° = your left side.
// Each style has a back layer (drawn before the head: volume, buns) and a front layer (drawn after the border).

// `headroom`: how far the style rises above the border, in eye-distances (the framing makes room for it).
export const HAIRSTYLES = [
  { id: 'none', label: 'None', headroom: 0 },
  { id: 'spiky', label: 'Spiky', headroom: 0.75 },
  { id: 'curls', label: 'Curls', headroom: 0.9 },
  { id: 'topknot', label: 'Top knot', headroom: 1.1 },
  { id: 'mohawk', label: 'Mohawk', headroom: 1.2 },
  { id: 'buzz', label: 'Buzz cut', headroom: 0.1 },
  { id: 'swoop', label: 'Swoop', headroom: 0.5 },
  { id: 'long', label: 'Long', headroom: 0.4 },
  { id: 'spacebuns', label: 'Space buns', headroom: 0.75 },
  { id: 'braids', label: 'Braids', headroom: 0.25 },
];

export const hairHeadroom = (id) => HAIRSTYLES.find((h) => h.id === id)?.headroom ?? 0;

const DEG = Math.PI / 180;
const HAIR = '#26212f';
const SHINE = '#4b4262';
const GOLD = '#f2c14e';
const GOLD_DARK = '#a87a12';

/**
 * A head shape to put hair on.
 * @param {[number, number][]} ru   border points in head space (r = right, u = up), relative to anything
 * @param {(r: number, u: number) => [number, number]} to   head space → picture pixels
 * @param {number} ied  eye distance in pixels (sets line widths)
 */
export function makeHead(ru, to, ied) {
  let top = -Infinity;
  let bottom = Infinity;
  let left = Infinity;
  let right = -Infinity;
  for (const [r, u] of ru) {
    top = Math.max(top, u);
    bottom = Math.min(bottom, u);
    left = Math.min(left, r);
    right = Math.max(right, r);
  }
  const rc = (left + right) / 2;
  const uc = (top + bottom) / 2;
  // Polar table of the border around the centre, sorted by angle.
  const polar = ru.map(([r, u]) => [Math.atan2(u - uc, r - rc), Math.hypot(r - rc, u - uc)]).sort((a, b) => a[0] - b[0]);
  // Close the loop so every angle falls between two entries.
  polar.unshift([polar[polar.length - 1][0] - 2 * Math.PI, polar[polar.length - 1][1]]);
  polar.push([polar[1][0] + 2 * Math.PI, polar[1][1]]);
  const R = (th) => {
    const t = Math.atan2(Math.sin(th), Math.cos(th));
    for (let i = 0; i < polar.length - 1; i++) {
      const [a0, r0] = polar[i];
      const [a1, r1] = polar[i + 1];
      if (t >= a0 && t <= a1) return r0 + ((r1 - r0) * (t - a0)) / Math.max(1e-6, a1 - a0);
    }
    return polar[0][1];
  };
  /** Point at angle θ, k × the border distance out from the centre. */
  const P = (th, k = 1) => {
    const d = R(th) * k;
    return to(rc + Math.cos(th) * d, uc + Math.sin(th) * d);
  };
  const o = to(rc, uc);
  const up = to(rc, uc + 1);
  const rt = to(rc + 1, uc);
  return {
    R, P, to, rc, uc, top, bottom, left, right, width: right - left, ied,
    /** Unit vectors in pixels: head-up and head-right. */
    upPx: [up[0] - o[0], up[1] - o[1]],
    rightPx: [rt[0] - o[0], rt[1] - o[1]],
  };
}

function poly(ctx, pts) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

function smoothPoly(ctx, pts) {
  const n = pts.length;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let m = mid(pts[n - 1], pts[0]);
  ctx.beginPath();
  ctx.moveTo(m[0], m[1]);
  for (let i = 0; i < n; i++) {
    m = mid(pts[i], pts[(i + 1) % n]);
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]);
  }
  ctx.closePath();
}

function finish(ctx, h, ink, fill = HAIR) {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = h.ied * 0.06;
  ctx.strokeStyle = ink;
  ctx.stroke();
}

/** Angles from a to b (degrees), n steps. */
const sweep = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => (a + ((b - a) * i) / n) * DEG);

/** The hairline: just inside the border at the sides, dipping a bit into the forehead on top. */
function hairline(h, from, to, depth, n = 24, wave = 0) {
  return sweep(to, from, n).map((th, i) => {
    const s = Math.sin(((th / DEG - from) / (to - from)) * Math.PI);
    return h.P(th, 1 - depth * s + wave * Math.sin(i * 1.7) * s);
  });
}

function circle(ctx, [x, y], r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

const STYLES = {
  spiky: {
    front(ctx, h, ink) {
      const outer = [];
      const tips = 9;
      const span = sweep(12, 168, tips * 2);
      span.forEach((th, i) => {
        const isTip = i % 2 === 1;
        // Tips lean a little toward your left for a swept look.
        outer.push(h.P(th + (isTip ? 7 * DEG : 0), isTip ? 1.32 - 0.1 * Math.abs(Math.cos(th)) : 1.03));
      });
      poly(ctx, [...outer, ...hairline(h, 12, 168, 0.16, 24, 0.012)]);
      finish(ctx, h, ink);
      // Shine streaks on a few spikes.
      ctx.strokeStyle = SHINE;
      ctx.lineCap = 'round';
      ctx.lineWidth = h.ied * 0.045;
      for (const th of [62, 84, 106]) {
        const a = h.P((th + 2) * DEG, 1.02);
        const b = h.P((th + 6) * DEG, 1.18);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
      }
    },
  },

  curls: {
    back(ctx, h, ink) {
      // Volume behind the head: a cloud of big curls.
      const blobs = sweep(-8, 188, 11).map((th) => [h.P(th, 1.12), h.R(th) * 0.3]);
      ctx.fillStyle = HAIR;
      ctx.strokeStyle = ink;
      ctx.lineWidth = h.ied * 0.06;
      for (const [p, r] of blobs) {
        circle(ctx, p, r + h.ied * 0.03);
        ctx.fillStyle = ink;
        ctx.fill();
      }
      for (const [p, r] of blobs) {
        circle(ctx, p, r);
        ctx.fillStyle = HAIR;
        ctx.fill();
      }
    },
    front(ctx, h, ink) {
      // A cap over the top, with a row of small curls along the hairline.
      poly(ctx, [...sweep(8, 172, 24).map((th) => h.P(th, 1.04)), ...hairline(h, 8, 172, 0.14)]);
      finish(ctx, h, ink);
      ctx.lineWidth = h.ied * 0.035;
      for (const th of sweep(20, 160, 9)) {
        const s = Math.sin(((th / DEG - 8) / 164) * Math.PI);
        const p = h.P(th, 1 - 0.14 * s);
        const r = h.ied * 0.16;
        circle(ctx, p, r);
        ctx.fillStyle = HAIR;
        ctx.fill();
        ctx.strokeStyle = ink;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(p[0], p[1], r * 0.5, -2.4, 0.6);
        ctx.strokeStyle = SHINE;
        ctx.stroke();
      }
    },
  },

  topknot: {
    front(ctx, h, ink) {
      // Bun on top, then the slicked-back cap over its base, then a gold band.
      const top = h.P(90 * DEG, 1);
      const up = h.to(h.rc, h.uc + 1);
      const o = h.to(h.rc, h.uc);
      const ux = up[0] - o[0];
      const uy = up[1] - o[1];
      const r = h.width * 0.17;
      const bun = [top[0] + ux * r * 0.95, top[1] + uy * r * 0.95];
      circle(ctx, bun, r);
      finish(ctx, h, ink);
      ctx.beginPath();
      ctx.arc(bun[0], bun[1], r * 0.62, Math.PI * 1.1, Math.PI * 1.75);
      ctx.strokeStyle = SHINE;
      ctx.lineWidth = h.ied * 0.045;
      ctx.lineCap = 'round';
      ctx.stroke();

      const cap = [...sweep(10, 170, 24).map((th) => h.P(th, 1.03)), ...hairline(h, 10, 170, 0.12)];
      poly(ctx, cap);
      finish(ctx, h, ink);
      // Combed lines toward the bun.
      ctx.strokeStyle = SHINE;
      ctx.lineWidth = h.ied * 0.03;
      for (const th of [45, 68, 112, 135]) {
        const a = h.P(th * DEG, 0.95);
        const b = h.P((90 + (th - 90) * 0.35) * DEG, 1.0);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.quadraticCurveTo((a[0] + b[0]) / 2 + ux * h.ied * 0.12, (a[1] + b[1]) / 2 + uy * h.ied * 0.12, b[0], b[1]);
        ctx.stroke();
      }
      // Gold band where the bun meets the head.
      const bw = r * 0.75;
      const rx = -uy;
      const ry = ux;
      const c = [top[0] + ux * r * 0.12, top[1] + uy * r * 0.12];
      poly(ctx, [
        [c[0] - rx * bw - ux * h.ied * 0.07, c[1] - ry * bw - uy * h.ied * 0.07],
        [c[0] + rx * bw - ux * h.ied * 0.07, c[1] + ry * bw - uy * h.ied * 0.07],
        [c[0] + rx * bw + ux * h.ied * 0.07, c[1] + ry * bw + uy * h.ied * 0.07],
        [c[0] - rx * bw + ux * h.ied * 0.07, c[1] - ry * bw + uy * h.ied * 0.07],
      ]);
      ctx.fillStyle = GOLD;
      ctx.fill();
      ctx.lineWidth = h.ied * 0.03;
      ctx.strokeStyle = GOLD_DARK;
      ctx.stroke();
    },
  },

  mohawk: {
    front(ctx, h, ink, glow) {
      // A narrow strip of tall fins down the middle, dark at the root and sunset-orange at the tips.
      const pts = [];
      const fins = 6;
      const span = sweep(52, 128, fins * 2);
      span.forEach((th, i) => {
        const isTip = i % 2 === 1;
        pts.push(h.P(th + (isTip ? 5 * DEG : 0), isTip ? 1.55 - 0.5 * Math.abs(Math.cos(th)) : 1.02));
      });
      const base = sweep(128, 52, 10).map((th) => h.P(th, 0.9 + 0.02 * Math.sin(th * 9)));
      poly(ctx, [...pts, ...base]);
      const o = h.P(90 * DEG, 0.9);
      const tip = h.P(90 * DEG, 1.55);
      const g = ctx.createLinearGradient(o[0], o[1], tip[0], tip[1]);
      g.addColorStop(0, HAIR);
      g.addColorStop(0.45, HAIR);
      g.addColorStop(1, glow);
      finish(ctx, h, ink, g);
    },
  },
  buzz: {
    front(ctx, h, ink) {
      // Short and close: a thin cap with a fine stubble texture.
      poly(ctx, [...sweep(4, 176, 28).map((th) => h.P(th, 1.025)), ...hairline(h, 4, 176, 0.14)]);
      finish(ctx, h, ink, '#3a3346');
      ctx.save();
      ctx.clip();
      ctx.fillStyle = '#1e1a27';
      for (let i = 0; i < 90; i++) {
        // Fixed pseudo-random stubble (same every frame, so it doesn't sparkle).
        const th = (8 + ((i * 97) % 164)) * DEG;
        const k = 0.9 + ((i * 53) % 13) / 100;
        const [x, y] = h.P(th, k);
        ctx.beginPath();
        ctx.arc(x, y, h.ied * 0.018, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    },
  },

  swoop: {
    front(ctx, h, ink) {
      // A big side-swept fringe: rises over your left, sweeps down across the forehead toward your right.
      const outer = sweep(178, 6, 30).map((th) => {
        const d = th / DEG;
        const bump = Math.exp(-(((d - 125) / 35) ** 2));
        return h.P(th, 1.04 + 0.2 * bump);
      });
      const inner = sweep(6, 178, 30).map((th) => {
        const d = th / DEG;
        const t = (d - 6) / 172;
        const dip = Math.exp(-(((d - 70) / 30) ** 2)); // the fringe reaches lowest over your right brow area
        return h.P(th, 1 - 0.12 * Math.sin(t * Math.PI) - 0.2 * dip);
      });
      poly(ctx, [...outer, ...inner]);
      finish(ctx, h, ink);
      ctx.strokeStyle = SHINE;
      ctx.lineCap = 'round';
      ctx.lineWidth = h.ied * 0.04;
      for (const [a, b] of [[150, 85], [135, 70], [160, 100]]) {
        const p = h.P(a * DEG, 1.05);
        const q = h.P(b * DEG, 0.86);
        const c = h.P(((a + b) / 2) * DEG, 1.12);
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.quadraticCurveTo(c[0], c[1], q[0], q[1]);
        ctx.stroke();
      }
    },
  },

  long: {
    back(ctx, h, ink) {
      // Falls behind the head and down both sides, ending in tapered locks around the jaw.
      const e = h.ied;
      const half = h.width / 2;
      const low = h.bottom - h.uc + e * 0.15; // around the jaw (u is up, so this is below the centre)
      const side = (sg) => {
        const S = (r, u) => h.to(h.rc + sg * r, h.uc + u);
        return [
          S(half + e * 0.32, 0),
          S(half + e * 0.38, low * 0.55),
          S(half + e * 0.34, low + e * 0.05),
          S(half + e * 0.18, low - e * 0.12), // lock tip
          S(half + e * 0.08, low + e * 0.18),
          S(half - e * 0.05, low - e * 0.02), // lock tip
          S(half - e * 0.2, low + e * 0.3),
          S(half - e * 0.45, low * 0.5),
          S(half - e * 0.5, 0), // hidden behind the face from here
        ];
      };
      // Top arc runs right → over the top → left, then down the left side, across (hidden), up the right side.
      const topArc = sweep(-8, 188, 30).map((th) => h.P(th, 1.1));
      smoothPoly(ctx, [...topArc, ...side(-1), ...side(1).reverse()]);
      finish(ctx, h, ink);
    },
    front(ctx, h, ink) {
      // Middle part: two curtains framing the forehead.
      const left = [...sweep(92, 200, 18).map((th) => h.P(th, 1.06)), ...sweep(200, 92, 18).map((th) => {
        const t = (th / DEG - 92) / 108;
        return h.P(th, 1 - 0.17 * Math.sin(Math.min(1, t * 1.4) * Math.PI * 0.5) * (1 - t * 0.5));
      })];
      const right = [...sweep(88, -20, 18).map((th) => h.P(th, 1.06)), ...sweep(-20, 88, 18).map((th) => {
        const t = (88 - th / DEG) / 108;
        return h.P(th, 1 - 0.17 * Math.sin(Math.min(1, t * 1.4) * Math.PI * 0.5) * (1 - t * 0.5));
      })];
      poly(ctx, left);
      finish(ctx, h, ink);
      poly(ctx, right);
      finish(ctx, h, ink);
    },
  },

  spacebuns: {
    front(ctx, h, ink) {
      const [ux, uy] = h.upPx;
      const r = h.width * 0.15;
      for (const th of [132, 48]) {
        const p = h.P(th * DEG, 1.0);
        const c = [p[0] + ux * r * 0.6, p[1] + uy * r * 0.6];
        circle(ctx, c, r);
        finish(ctx, h, ink);
        ctx.beginPath();
        ctx.arc(c[0], c[1], r * 0.6, Math.PI * 1.05, Math.PI * 1.7);
        ctx.strokeStyle = SHINE;
        ctx.lineWidth = h.ied * 0.04;
        ctx.lineCap = 'round';
        ctx.stroke();
      }
      capWithPart(ctx, h, ink);
    },
  },

  braids: {
    back(ctx, h, ink) {
      // Two braids hanging from behind the ears: a chain of plaits, each ending in a gold cuff.
      const [ux, uy] = h.upPx;
      const half = h.width / 2;
      const len = (h.uc - h.bottom) * 1.05;
      for (const side of [-1, 1]) {
        const start = h.to(h.rc + side * (half + h.ied * 0.05), h.uc + h.ied * 0.2);
        const n = 7;
        for (let i = n - 1; i >= 0; i--) {
          const t = i / (n - 1);
          const w = h.ied * (0.24 - 0.08 * t);
          const x = start[0] - ux * len * t;
          const y = start[1] - uy * len * t;
          ctx.beginPath();
          ctx.ellipse(x, y, w, w * 0.85, Math.atan2(uy, ux) + (i % 2 ? 0.5 : -0.5), 0, Math.PI * 2);
          finish(ctx, h, ink);
        }
        const endX = start[0] - ux * (len + h.ied * 0.22);
        const endY = start[1] - uy * (len + h.ied * 0.22);
        ctx.beginPath();
        ctx.ellipse(endX, endY, h.ied * 0.14, h.ied * 0.09, Math.atan2(uy, ux) + Math.PI / 2, 0, Math.PI * 2);
        ctx.fillStyle = GOLD;
        ctx.fill();
        ctx.lineWidth = h.ied * 0.03;
        ctx.strokeStyle = GOLD_DARK;
        ctx.stroke();
      }
    },
    front(ctx, h, ink) {
      capWithPart(ctx, h, ink);
    },
  },
};

/** A smooth cap with a middle part line (used by buns and braids). */
function capWithPart(ctx, h, ink) {
  poly(ctx, [...sweep(6, 174, 28).map((th) => h.P(th, 1.03)), ...hairline(h, 6, 174, 0.13)]);
  finish(ctx, h, ink);
  const a = h.P(90 * DEG, 1.0);
  const b = h.P(90 * DEG, 0.89);
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.strokeStyle = SHINE;
  ctx.lineWidth = h.ied * 0.035;
  ctx.lineCap = 'round';
  ctx.stroke();
}

/**
 * Draw one layer of a hairstyle.
 * @param {'back'|'front'} layer
 */
export function drawHair(ctx, styleId, head, layer, { ink = '#1d1b2e', glow = '#ffb347' } = {}) {
  const s = STYLES[styleId];
  if (!s?.[layer]) return;
  ctx.save();
  s[layer](ctx, head, ink, glow);
  ctx.restore();
}

