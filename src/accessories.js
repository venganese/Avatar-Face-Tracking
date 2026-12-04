// Things to wear above the forehead: picked before going live, drawn on top of the mask.
//
// Each one sits on the real top curve of the mask (the border line), overlapping it a little and casting a
// soft shadow onto the forehead, so it looks attached. Everything is placed in head space, so it tilts and
// turns with your head. Original designs, plain 2D canvas drawing: cheap.

export const ACCESSORIES = [
  { id: 'none', label: 'None', headroom: 0 },
  { id: 'crown', label: 'Crown', headroom: 0.6 },
  { id: 'halo', label: 'Halo', headroom: 0.75 },
  { id: 'horns', label: 'Horns', headroom: 0.55 },
  { id: 'partyhat', label: 'Party hat', headroom: 1.1 },
  { id: 'flowers', label: 'Flower crown', headroom: 0.35 },
  { id: 'antennae', label: 'Antennae', headroom: 1.0 },
  { id: 'sprout', label: 'Sprout', headroom: 0.7 },
  { id: 'propeller', label: 'Propeller cap', headroom: 0.75 },
];

export const accessoryHeadroom = (id) => ACCESSORIES.find((a) => a.id === id)?.headroom ?? 0;

const GOLD = '#f2c14e';
const GOLD_DARK = '#b8860b';

/**
 * Head space for an accessory.
 * @param {[number, number][]} ru   border points in head space (r = right, u = up), centred on the head
 * @param {(r: number, u: number) => [number, number]} to   head space → picture pixels
 * @param {number} e   eye distance in pixels (the unit everything is sized in)
 * @param {(ctx) => void} mask   draws the mask's path (for the contact shadow)
 */
export function makeTop(ru, to, e, mask) {
  // The upper chain of the border, sorted left → right, to read the top of the head at any r.
  const upper = ru.filter(([, u]) => u > 0).sort((a, b) => a[0] - b[0]);
  const topAt = (r) => {
    if (!upper.length) return 0;
    if (r <= upper[0][0]) return upper[0][1];
    for (let i = 0; i < upper.length - 1; i++) {
      const [r0, u0] = upper[i];
      const [r1, u1] = upper[i + 1];
      if (r >= r0 && r <= r1) return u0 + ((u1 - u0) * (r - r0)) / Math.max(1e-6, r1 - r0);
    }
    return upper[upper.length - 1][1];
  };
  let half = 0;
  for (const [r] of ru) half = Math.max(half, Math.abs(r));
  return { to, topAt, e, half, mask };
}

function path(ctx, pts, close = true) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  if (close) ctx.closePath();
}

function inked(ctx, A, fill, width = 0.04) {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = A.e * width;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = A.ink;
  ctx.stroke();
}

/** Soft shadow on the forehead under an item's base (r0..r1 across the top). */
function contactShadow(ctx, A, r0, r1, depth = 0.12) {
  ctx.save();
  A.mask(ctx);
  ctx.clip();
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const r = r0 + ((r1 - r0) * i) / 12;
    pts.push(A.to(r, A.topAt(r) - A.e * 0.02));
  }
  for (let i = 12; i >= 0; i--) {
    const r = r0 + ((r1 - r0) * i) / 12;
    pts.push(A.to(r, A.topAt(r) - A.e * depth));
  }
  path(ctx, pts);
  ctx.fillStyle = A.shadow;
  ctx.globalAlpha = 0.35;
  ctx.filter = `blur(${Math.max(1, A.e * 0.04)}px)`;
  ctx.fill();
  ctx.restore();
}

/** Points along the top of the head from r0 to r1, lifted by `lift` (eye distances; negative = into the forehead). */
function along(A, r0, r1, lift, n = 16) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const r = r0 + ((r1 - r0) * i) / n;
    return A.to(r, A.topAt(r) + A.e * lift);
  });
}

const ITEMS = {
  crown(ctx, A) {
    const e = A.e;
    const w = Math.min(A.half * 0.62, e * 0.6);
    contactShadow(ctx, A, -w, w);
    const base = along(A, -w, w, -0.05);
    const band = along(A, w, -w, 0.14);
    // Five points along the top of the band.
    const tips = [];
    for (let i = 0; i <= 8; i++) {
      const r = -w + (2 * w * i) / 8;
      const isTip = i % 2 === 0;
      const hgt = isTip ? 0.48 - 0.12 * Math.abs(r / w) : 0.2;
      tips.push(A.to(r, A.topAt(r) + e * hgt));
    }
    path(ctx, [...base, ...tips.reverse()]);
    const g = ctx.createLinearGradient(...A.to(0, A.topAt(0) + e * 0.5), ...A.to(0, A.topAt(0)));
    g.addColorStop(0, '#ffe28a');
    g.addColorStop(1, GOLD_DARK);
    inked(ctx, A, g);
    path(ctx, [...along(A, -w, w, 0.02), ...band], true);
    inked(ctx, A, GOLD, 0.03);
    // Jewels on the band, balls on the tips.
    ['#c0392b', '#1abc9c', '#c0392b'].forEach((c, i) => {
      const r = -w * 0.55 + w * 0.55 * i;
      const [x, y] = A.to(r, A.topAt(r) + e * 0.08);
      ctx.beginPath();
      ctx.arc(x, y, e * 0.045, 0, Math.PI * 2);
      inked(ctx, A, c, 0.02);
    });
    for (let i = 0; i <= 8; i += 2) {
      const r = -w + (2 * w * i) / 8;
      const [x, y] = A.to(r, A.topAt(r) + e * (0.48 - 0.12 * Math.abs(r / w)));
      ctx.beginPath();
      ctx.arc(x, y, e * 0.035, 0, Math.PI * 2);
      inked(ctx, A, '#fff2c0', 0.02);
    }
  },

  halo(ctx, A, t) {
    // Floats above the head (bobbing), no contact: that's the point of a halo.
    const e = A.e;
    const [cx, cy] = A.to(0, A.topAt(0) + e * (0.42 + 0.04 * Math.sin(t * 2)));
    const [rx0, ry0] = A.to(1, 0);
    const [ox, oy] = A.to(0, 0);
    const ang = Math.atan2(ry0 - oy, rx0 - ox);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    ctx.shadowColor = 'rgba(255, 210, 90, 0.9)';
    ctx.shadowBlur = e * 0.25;
    ctx.beginPath();
    ctx.ellipse(0, 0, e * 0.55, e * 0.15, 0, 0, Math.PI * 2);
    ctx.lineWidth = e * 0.1;
    ctx.strokeStyle = GOLD;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.lineWidth = e * 0.03;
    ctx.strokeStyle = '#fff6cf';
    ctx.stroke();
    ctx.restore();
  },

  horns(ctx, A) {
    const e = A.e;
    for (const side of [-1, 1]) {
      const r = side * Math.min(A.half * 0.48, e * 0.48);
      contactShadow(ctx, A, r - e * 0.12, r + e * 0.12);
      const P = (dr, du) => A.to(r + side * dr * e, A.topAt(r) + du * e);
      ctx.beginPath();
      ctx.moveTo(...P(-0.11, -0.05));
      ctx.quadraticCurveTo(...P(-0.08, 0.3), ...P(0.12, 0.5)); // inner curve up to the tip
      ctx.quadraticCurveTo(...P(0.1, 0.22), ...P(0.13, -0.05)); // outer curve back down
      ctx.closePath();
      const g = ctx.createLinearGradient(...P(0, 0), ...P(0.12, 0.5));
      g.addColorStop(0, '#8e1d10');
      g.addColorStop(1, '#2b0705');
      inked(ctx, A, g);
      // A shine streak.
      ctx.beginPath();
      ctx.moveTo(...P(-0.04, 0.05));
      ctx.quadraticCurveTo(...P(-0.02, 0.25), ...P(0.07, 0.38));
      ctx.lineWidth = e * 0.025;
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.stroke();
    }
  },

  partyhat(ctx, A, t) {
    const e = A.e;
    const r0 = e * 0.1; // a bit off-centre, tilted: more fun
    const w = e * 0.3;
    contactShadow(ctx, A, r0 - w, r0 + w);
    const tilt = 0.18 + 0.03 * Math.sin(t * 2.3);
    const tip = [r0 + Math.sin(tilt) * e * 1.0, A.topAt(r0) + Math.cos(tilt) * e * 1.0];
    const baseL = [r0 - w, A.topAt(r0 - w) - e * 0.04];
    const baseR = [r0 + w, A.topAt(r0 + w) - e * 0.04];
    const cone = [A.to(...baseL), A.to(...tip), A.to(...baseR)];
    path(ctx, cone);
    inked(ctx, A, '#2bb3a3');
    // Stripes.
    ctx.save();
    path(ctx, cone);
    ctx.clip();
    for (let i = 1; i < 6; i += 2) {
      const a = i / 6;
      const b = (i + 1) / 6;
      const L = (k) => [baseL[0] + (tip[0] - baseL[0]) * k, baseL[1] + (tip[1] - baseL[1]) * k];
      const R = (k) => [baseR[0] + (tip[0] - baseR[0]) * k, baseR[1] + (tip[1] - baseR[1]) * k];
      path(ctx, [A.to(...L(a)), A.to(...R(a)), A.to(...R(b)), A.to(...L(b))]);
      ctx.fillStyle = '#ffd166';
      ctx.fill();
    }
    ctx.restore();
    path(ctx, cone);
    ctx.lineWidth = e * 0.04;
    ctx.strokeStyle = A.ink;
    ctx.stroke();
    // Pom-pom.
    const [px, py] = A.to(...tip);
    for (const [dx, dy] of [[0, 0], [0.06, 0.04], [-0.06, 0.04], [0.04, -0.05], [-0.04, -0.05]]) {
      ctx.beginPath();
      ctx.arc(px + dx * e, py + dy * e, e * 0.07, 0, Math.PI * 2);
      ctx.fillStyle = '#fff8f2';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(px, py, e * 0.11, 0, Math.PI * 2);
    ctx.lineWidth = e * 0.03;
    ctx.strokeStyle = A.ink;
    ctx.stroke();
  },

  flowers(ctx, A) {
    const e = A.e;
    const w = Math.min(A.half * 0.85, e * 0.85);
    contactShadow(ctx, A, -w, w, 0.1);
    const n = 7;
    const colors = ['#ffd166', '#f78fb3', '#fff8f2', '#f78fb3', '#ffd166', '#fff8f2', '#f78fb3'];
    // Leaves first, between the flowers.
    for (let i = 0; i < n - 1; i++) {
      const r = -w + (2 * w * (i + 0.5)) / (n - 1);
      const [x, y] = A.to(r, A.topAt(r) + e * 0.03);
      const [x2, y2] = A.to(r + e * 0.12, A.topAt(r) + e * 0.12);
      ctx.beginPath();
      ctx.ellipse((x + x2) / 2, (y + y2) / 2, e * 0.09, e * 0.04, Math.atan2(y2 - y, x2 - x), 0, Math.PI * 2);
      inked(ctx, A, '#4caf50', 0.025);
    }
    for (let i = 0; i < n; i++) {
      const r = -w + (2 * w * i) / (n - 1);
      const [x, y] = A.to(r, A.topAt(r) + e * 0.06);
      const pr = e * (0.065 + 0.015 * (i % 2));
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + i;
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * pr, y + Math.sin(a) * pr, pr * 0.75, 0, Math.PI * 2);
        inked(ctx, A, colors[i], 0.02);
      }
      ctx.beginPath();
      ctx.arc(x, y, pr * 0.5, 0, Math.PI * 2);
      inked(ctx, A, '#e67e22', 0.02);
    }
  },

  antennae(ctx, A, t) {
    const e = A.e;
    for (const side of [-1, 1]) {
      const r = side * e * 0.22;
      contactShadow(ctx, A, r - e * 0.06, r + e * 0.06, 0.08);
      const wob = Math.sin(t * 3.1 + side) * 0.07;
      const base = A.to(r, A.topAt(r) - e * 0.03);
      const mid = A.to(r + side * e * (0.05 + wob), A.topAt(r) + e * 0.45);
      const tip = A.to(r + side * e * (0.25 + wob * 2), A.topAt(r) + e * 0.78);
      ctx.beginPath();
      ctx.moveTo(...base);
      ctx.quadraticCurveTo(...mid, ...tip);
      ctx.lineCap = 'round';
      ctx.lineWidth = e * 0.06;
      ctx.strokeStyle = A.ink;
      ctx.stroke();
      ctx.lineWidth = e * 0.032;
      ctx.strokeStyle = A.skin; // same colour as the head, so they read on the dark background
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(tip[0], tip[1], e * 0.11, 0, Math.PI * 2);
      const g = ctx.createRadialGradient(tip[0] - e * 0.03, tip[1] - e * 0.03, e * 0.01, tip[0], tip[1], e * 0.11);
      g.addColorStop(0, '#fff3c4');
      g.addColorStop(1, '#ffb347');
      inked(ctx, A, g);
    }
  },

  sprout(ctx, A, t) {
    const e = A.e;
    contactShadow(ctx, A, -e * 0.08, e * 0.08, 0.08);
    const sway = Math.sin(t * 1.8) * 0.08;
    const base = A.to(0, A.topAt(0) - e * 0.03);
    const top = A.to(sway * e, A.topAt(0) + e * 0.42);
    ctx.beginPath();
    ctx.moveTo(...base);
    ctx.quadraticCurveTo(...A.to(-e * 0.06, A.topAt(0) + e * 0.22), ...top);
    ctx.lineCap = 'round';
    ctx.lineWidth = e * 0.07;
    ctx.strokeStyle = A.ink;
    ctx.stroke();
    ctx.lineWidth = e * 0.04;
    ctx.strokeStyle = '#3f9b48';
    ctx.stroke();
    for (const side of [-1, 1]) {
      const P = (dr, du) => A.to(sway * e + side * dr * e, A.topAt(0) + (0.42 + du) * e);
      ctx.beginPath();
      ctx.moveTo(...P(0, 0));
      ctx.quadraticCurveTo(...P(0.12, 0.2), ...P(0.36, 0.14));
      ctx.quadraticCurveTo(...P(0.2, -0.04), ...P(0, 0));
      inked(ctx, A, side < 0 ? '#5cbf62' : '#4caf50');
      ctx.beginPath();
      ctx.moveTo(...P(0.03, 0.02));
      ctx.lineTo(...P(0.26, 0.11));
      ctx.lineWidth = e * 0.02;
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.stroke();
    }
  },

  propeller(ctx, A, t) {
    const e = A.e;
    const w = Math.min(A.half * 0.78, e * 0.75);
    contactShadow(ctx, A, -w, w, 0.1);
    // Beanie: a dome over the top of the head, four coloured panels.
    const rim = along(A, -w, w, -0.06, 20);
    const domeTop = A.topAt(0) + e * 0.3;
    const dome = Array.from({ length: 21 }, (_, i) => {
      const a = Math.PI * (1 - i / 20);
      const r = Math.cos(a) * w;
      return A.to(r, A.topAt(r) - e * 0.06 + Math.sin(a) * (domeTop - A.topAt(r) + e * 0.06));
    });
    const panel = ['#e34234', '#ffd166', '#2bb3a3', '#4a6cf7'];
    for (let p = 0; p < 4; p++) {
      const i0 = p * 5;
      const i1 = p * 5 + 5;
      path(ctx, [...rim.slice(i0, i1 + 1), ...dome.slice(i0, i1 + 1).reverse()]);
      ctx.fillStyle = panel[p];
      ctx.fill();
    }
    path(ctx, [...rim, ...dome.slice().reverse()]);
    ctx.lineWidth = e * 0.04;
    ctx.strokeStyle = A.ink;
    ctx.stroke();
    // Stick + spinning propeller (blades foreshortened as they spin).
    const stickBase = A.to(0, domeTop);
    const hub = A.to(0, domeTop + e * 0.16);
    ctx.beginPath();
    ctx.moveTo(...stickBase);
    ctx.lineTo(...hub);
    ctx.lineWidth = e * 0.05;
    ctx.strokeStyle = A.ink;
    ctx.stroke();
    const spin = t * 14;
    const [rx, ry] = A.to(1, 0);
    const [ox, oy] = A.to(0, 0);
    const ang = Math.atan2(ry - oy, rx - ox);
    for (const k of [0, Math.PI]) {
      const c = Math.cos(spin + k);
      ctx.save();
      ctx.translate(...hub);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.ellipse((c * e * 0.3) / 2, 0, Math.abs(c) * e * 0.15 + e * 0.01, e * 0.05, 0, 0, Math.PI * 2);
      ctx.fillStyle = k ? '#e34234' : '#ffd166';
      ctx.fill();
      ctx.lineWidth = e * 0.03;
      ctx.strokeStyle = A.ink;
      ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(hub[0], hub[1], e * 0.045, 0, Math.PI * 2);
    inked(ctx, A, '#fff8f2', 0.03);
  },
};

/** Draw an accessory on top of the mask. */
export function drawAccessory(ctx, id, A, t, style) {
  const item = ITEMS[id];
  if (!item) return;
  ctx.save();
  A.e *= 1.35; // items read better a bit bigger than one eye distance
  A.ink = style.ink ?? '#1d1b2e';
  A.shadow = style.shadow ?? '#000';
  A.skin = style.skin ?? '#e34234';
  item(ctx, A, t);
  ctx.restore();
}
