// The avatar skin (Blob). It's built from the face dots:
//   • paint()  draws details (lip colour, nose, a shine) onto a texture laid out like
//              your neutral face. That texture is stretched over ALL the mesh triangles, so
//              it moves with every dot (smile → cheeks lift, jaw drop → chin stretches).
//   • head()   the silhouette: your face outline plus a margin (padding).
//   • eyes, brows and mouth are drawn straight from their own dots, on top.

import { drawMouth } from './lipsync.js';
import { drawAccessory, makeTop } from './accessories.js';
import { headAnchor, pinOffsets, previewAnchor, previewPose } from './props3d.js';
import { extendWithSkirt } from './topology.js';

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const TEXTURE_SIZE = 1024;

// ---------- small helpers ----------

const at = (pts, id) => [pts[id * 3], pts[id * 3 + 1]];
function centroid(pts, ids) {
  let x = 0;
  let y = 0;
  for (const id of ids) {
    x += pts[id * 3];
    y += pts[id * 3 + 1];
  }
  return [x / ids.length, y / ids.length];
}

/** Scale around (cx, cy) along the face's own axes: sx across, sy up/down. Accepts an id or [x, y]. */
function scaler(f, cx, cy, sx, sy) {
  const [rx, ry] = f.right;
  const [ux, uy] = f.up;
  return (p) => {
    const [x, y] = Array.isArray(p) ? p : [f.pts[p * 3], f.pts[p * 3 + 1]];
    const dx = x - cx;
    const dy = y - cy;
    const r = (dx * rx + dy * ry) * sx;
    const u = (dx * ux + dy * uy) * sy;
    return [cx + rx * r + ux * u, cy + ry * r + uy * u];
  };
}

/** Smooth closed curve through points (Catmull-Rom). */
function smoothClosed(ctx, P) {
  const n = P.length;
  ctx.beginPath();
  ctx.moveTo(P[0][0], P[0][1]);
  for (let i = 0; i < n; i++) {
    const p0 = P[(i - 1 + n) % n];
    const p1 = P[i];
    const p2 = P[(i + 1) % n];
    const p3 = P[(i + 2) % n];
    ctx.bezierCurveTo(
      p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6,
      p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6,
      p2[0], p2[1],
    );
  }
  ctx.closePath();
}

/** Face outline dots, in head-relative terms (r = along "right", u = along "up"). */
function outline(f, topo) {
  if (f._outline?.topo === topo) return f._outline.o; // once per frame
  const [cx, cy] = centroid(f.pts, topo.faceOval);
  // The face-outline dots, then grown outward wherever any other dot sticks out past them: when you turn,
  // your nose (and lips, brow) pokes past the outline on that side and would otherwise be cut off.
  const ids = topo.faceOval;
  const m = ids.length;
  const ang = new Float32Array(m);
  const rad = new Float32Array(m);
  ids.forEach((id, i) => {
    const [x, y] = at(f.pts, id);
    ang[i] = Math.atan2(y - cy, x - cx);
    rad[i] = Math.hypot(x - cx, y - cy);
  });
  const reach = Float32Array.from(rad);
  const n = topo.pointCount ?? f.pts.length / 3;
  for (let k = 0; k < n; k++) {
    const x = f.pts[k * 3] - cx;
    const y = f.pts[k * 3 + 1] - cy;
    const r = Math.hypot(x, y);
    const a = Math.atan2(y, x);
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < m; i++) {
      let d = Math.abs(a - ang[i]);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (r > reach[best]) reach[best] = r;
  }
  // Soften so a single dot makes a smooth bump, not a spike (never shrink below the real outline).
  const grown = Array.from(reach, (r, i) => Math.max(rad[i], r * 0.6 + (reach[(i + m - 1) % m] + reach[(i + 1) % m]) * 0.2));
  const pts = ids.map((id, i) => {
    const k = grown[i] / (rad[i] || 1);
    const [x0, y0] = at(f.pts, id);
    const x = cx + (x0 - cx) * k;
    const y = cy + (y0 - cy) * k;
    const dx = x - cx;
    const dy = y - cy;
    return { x, y, dx, dy, r: dx * f.right[0] + dy * f.right[1], u: dx * f.up[0] + dy * f.up[1] };
  });
  const ext = {
    left: Math.min(...pts.map((p) => p.r)),
    right: Math.max(...pts.map((p) => p.r)),
    top: Math.max(...pts.map((p) => p.u)),
    bottom: Math.min(...pts.map((p) => p.u)),
  };
  const to = (r, u) => [cx + f.right[0] * r + f.up[0] * u, cy + f.right[1] * r + f.up[1] * u];
  const o = { cx, cy, pts, ext, to };
  f._outline = { topo, o };
  return o;
}

/** The face outline exactly as the dots give it, as a path builder. */
function maskPath(o) {
  const P = o.pts.map((p) => [p.x, p.y]);
  return (ctx) => smoothClosed(ctx, P);
}

/** The face outline pushed outward by `pad` pixels all round (a margin), as a path builder. */
function paddedPath(o, pad) {
  if (pad <= 0) return maskPath(o);
  const P = paddedPoints(o, pad);
  return (ctx) => smoothClosed(ctx, P);
}

/** The face outline pushed outward by `pad` pixels all round, as points. */
function paddedPoints(o, pad) {
  if (pad <= 0) return o.pts.map((p) => [p.x, p.y]);
  const n = o.pts.length;
  return o.pts.map((p, i) => {
    const a = o.pts[(i - 1 + n) % n];
    const b = o.pts[(i + 1) % n];
    let nx = b.y - a.y;
    let ny = a.x - b.x;
    const len = Math.hypot(nx, ny) || 1;
    nx /= len;
    ny /= len;
    if (nx * p.dx + ny * p.dy < 0) {
      nx = -nx;
      ny = -ny;
    }
    return [p.x + nx * pad, p.y + ny * pad];
  });
}

function groundShadow(ctx, o, f, pad = 0) {
  const x = o.cx;
  const y = o.cy - o.ext.bottom + pad + f.ied * 0.45;
  ctx.save();
  ctx.globalAlpha = 0.13;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(x, y, (o.ext.right - o.ext.left) * 0.55, f.ied * 0.2, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function gradientBackground(ctx, w, h, top, bottom, dots) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = dots;
  const step = Math.round(Math.min(w, h) / 14);
  for (let y = step / 2; y < h; y += step) {
    for (let x = step / 2 + ((y / step) % 2) * (step / 2); x < w; x += step) {
      ctx.beginPath();
      ctx.arc(x, y, step * 0.06, 0, TAU);
      ctx.fill();
    }
  }
}

// ---------- painting the mesh texture (in your neutral face's layout) ----------

/** Shared details every skin gets: lip colour and a nose line. (Shading comes from the lighting.) */
function paintCommon(ctx, ref, topo, T, K, st) {
  const R = (id) => T(ref[id * 3], ref[id * 3 + 1]);
  // Lips
  if (st.lip && topo.lipsOuter.length) {
    ctx.beginPath();
    topo.lipsOuter.forEach((id, i) => (i ? ctx.lineTo(...R(id)) : ctx.moveTo(...R(id))));
    ctx.closePath();
    ctx.fillStyle = st.lip;
    ctx.fill();
  }
  // Nose: a small smile-shaped line under the tip
  let nose = 0;
  for (let i = 1; i < ref.length / 3; i++) if (ref[i * 3 + 2] < ref[nose * 3 + 2]) nose = i;
  const [nx, ny] = T(ref[nose * 3], ref[nose * 3 + 1] + 0.1);
  ctx.beginPath();
  ctx.moveTo(nx - K * 0.13, ny - K * 0.02);
  ctx.quadraticCurveTo(nx, ny + K * 0.08, nx + K * 0.13, ny - K * 0.02);
  ctx.strokeStyle = st.ink;
  ctx.globalAlpha = 0.4;
  ctx.lineWidth = K * 0.03;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/**
 * Paint a skin's texture and work out where every dot sits on it.
 * @returns {{ canvas: HTMLCanvasElement, uvs: Float32Array }}
 */
export function paintSkin(skinId, ref, topo, canvas = document.createElement('canvas'), { pattern = true } = {}) {
  const skin = SKINS[skinId] ?? SKINS.blob;
  const S = TEXTURE_SIZE;
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  const K = S / 4.6; // texture pixels per eye distance
  const T = (x, y) => [S / 2 + x * K, S * 0.38 + y * K];
  paintCommon(ctx, ref, topo, T, K, skin.style);
  if (pattern) skin.paint?.(ctx, T, K, ref, topo);

  const n = ref.length / 3;
  const uvs = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const [u, v] = T(ref[i * 3], ref[i * 3 + 1]);
    uvs[i * 2] = clamp(u / S, 0, 1);
    uvs[i * 2 + 1] = clamp(v / S, 0, 1);
  }
  const edge = edgeWeights(ref, topo);
  const camMask = cameraMask(ref, topo, edge);
  if (!topo.skirt) return { canvas, uvs, edge, camMask };

  // Below the face outline (the skirt): real shadows reach under the chin and jaw, where a
  // double chin sits, fading out towards the sides (background there) and the outer ring.
  const low = (id) => chinZone(ref, id);
  for (const id of topo.faceOval) camMask[id] = Math.max(camMask[id], low(id));
  return {
    canvas,
    uvs: extendWithSkirt(uvs, 2, topo),
    edge: extendWithSkirt(edge, 1, topo, 0),
    camMask: extendWithSkirt(camMask, 1, topo, (ring, k, id) => (ring === 0 ? low(id) * 0.8 : 0)),
  };
}

/**
 * Where real (camera) shadows may show: everywhere on the face except the eyes, brows and
 * the mouth opening (the avatar draws those itself) and the outline (no seam).
 */
function cameraMask(ref, topo, edge) {
  const n = ref.length / 3;
  const near = (ids, inner, outer) => {
    const w = new Float32Array(n).fill(1);
    if (!ids.length) return w;
    for (let i = 0; i < n; i++) {
      let d = Infinity;
      for (const id of ids) d = Math.min(d, Math.hypot(ref[i * 3] - ref[id * 3], ref[i * 3 + 1] - ref[id * 3 + 1]));
      const x = clamp((d - inner) / (outer - inner), 0, 1);
      w[i] = x * x * (3 - 2 * x);
    }
    return w;
  };
  const eyes = near([...topo.eyes.flat(), ...topo.irises.flat()], 0.08, 0.3);
  const brows = near(topo.brows.flat(), 0.04, 0.2);
  const mouth = near(topo.lipsInner, 0.02, 0.12);
  // Under the chin we keep full strength right up to (and past) the outline: that's where a
  // double chin is. Elsewhere we fade out near the outline (background, hair).
  return Float32Array.from(edge, (e, i) => Math.max(e, chinZone(ref, i)) * eyes[i] * brows[i] * mouth[i]);
}

/**
 * 0 on the face outline, rising to 1 a little way inside it. Shading is faded out
 * towards the outline so the lit face blends into the head shape with no visible seam.
 */
function edgeWeights(ref, topo) {
  const n = ref.length / 3;
  const oval = topo.faceOval;
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const px = ref[i * 3];
    const py = ref[i * 3 + 1];
    let d = Infinity;
    for (let k = 0; k < oval.length; k++) {
      const a = oval[k];
      const b = oval[(k + 1) % oval.length];
      const ax = ref[a * 3], ay = ref[a * 3 + 1], bx = ref[b * 3], by = ref[b * 3 + 1];
      const dx = bx - ax, dy = by - ay;
      const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      d = Math.min(d, Math.hypot(px - ax - t * dx, py - ay - t * dy));
    }
    const x = clamp((d - 0.04) / 0.4, 0, 1);
    w[i] = x * x * (3 - 2 * x);
  }
  return w;
}

/** 1 under the mouth and around the chin, fading out towards the sides of the jaw. */
function chinZone(ref, id) {
  const s = (x) => {
    x = clamp(x, 0, 1);
    return x * x * (3 - 2 * x);
  };
  return s((ref[id * 3 + 1] - 0.9) / 0.7) * s((1.35 - Math.abs(ref[id * 3])) / 0.55);
}

/** Mix a #rrggbb colour toward white (amt > 0) or toward `dark` (amt < 0). */
function tint(hex, amt, dark = '#000000') {
  const c = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [c(hex), c(amt > 0 ? '#ffffff' : dark)];
  const k = Math.abs(amt);
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(',')})`;
}

/** Mix two #rrggbb colours. */
function mix(a, b, k) {
  const c = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [c(a), c(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(',')})`;
}

/** Head fill lit from above: lighter on top, darker towards the chin and sides. */
function litFill(ctx, o, st, pad = 0) {
  const [x, y] = o.to(0, (o.ext.top + pad) * 0.55);
  const r = (o.ext.top - o.ext.bottom + 2 * pad) * 1.05;
  const g = ctx.createRadialGradient(x, y, r * 0.05, x, y, r);
  g.addColorStop(0, st.glow ? mix(st.skin, st.glow, 0.35) : tint(st.skin, 0.16));
  g.addColorStop(0.55, st.skin);
  g.addColorStop(1, tint(st.skin, -0.3, st.shadow));
  return g;
}

// ---------- eyes and brows, from their own dots ----------

function drawEyes(ctx, f, topo, st) {
  const { pts, ied } = f;
  topo.eyes.forEach((ids, k) => {
    if (!ids.length) return;
    const [cx, cy] = centroid(pts, ids);
    // Cartoon eyes: enlarged around their own centre, more in height than width.
    // Still exactly your eyelid dots: when they meet (a blink), the eye closes.
    const P = scaler(f, cx, cy, st.eyeScale[0], st.eyeScale[1]);
    const S = Math.sqrt(st.eyeScale[0] * st.eyeScale[1]);
    const loop = () => {
      ctx.beginPath();
      ids.forEach((id, i) => (i ? ctx.lineTo(...P(id)) : ctx.moveTo(...P(id))));
      ctx.closePath();
    };
    const arcs = topo.eyeArcs[k];
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = st.ink;

    if (!f.present) {
      // Asleep: just the lid line.
      if (arcs) {
        ctx.beginPath();
        arcs.lower.forEach((id, i) => (i ? ctx.lineTo(...P(id)) : ctx.moveTo(...P(id))));
        ctx.lineWidth = ied * st.lid;
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    // ---- Realistic eye ----
    const eyeR = Math.max(...ids.map((id) => Math.hypot(P(id)[0] - cx, P(id)[1] - cy))) || ied * 0.2;
    // Whites: off-white, a little darker toward the corners.
    loop();
    const white = ctx.createRadialGradient(cx, cy, eyeR * 0.1, cx, cy, eyeR * 1.05);
    white.addColorStop(0, st.eyeWhite);
    white.addColorStop(0.7, '#e6e0d4');
    white.addColorStop(1, '#c9c0b2');
    ctx.fillStyle = white;
    ctx.fill();
    ctx.save();
    loop();
    ctx.clip();
    // Pink inner corner (towards the nose).
    {
      const towardNose = Math.sign(f.pts[(topo.eyes[1 - k][0] ?? ids[0]) * 3] - cx) || 1;
      ctx.beginPath();
      ctx.ellipse(cx + towardNose * eyeR * 0.92, cy + eyeR * 0.05, eyeR * 0.22, eyeR * 0.3, 0, 0, TAU);
      ctx.fillStyle = 'rgba(214, 140, 140, 0.55)';
      ctx.fill();
    }
    const iris = topo.irises[k];
    let ix = cx;
    let iy = cy;
    let ir = ied * 0.1;
    if (iris?.length) {
      [ix, iy] = centroid(pts, iris);
      ir = iris.reduce((s2, id) => s2 + Math.hypot(pts[id * 3] - ix, pts[id * 3 + 1] - iy), 0) / iris.length;
      ir *= S * st.irisScale;
      [ix, iy] = gaze(f, ids, iris, cx, cy, ix, iy, ir, P, st);
    } else {
      ir *= S * st.irisScale;
    }
    // Iris: lighter around the pupil, darker toward a crisp limbal ring.
    const ig = ctx.createRadialGradient(ix, iy, ir * 0.3, ix, iy, ir);
    ig.addColorStop(0, st.irisLight ?? st.iris);
    ig.addColorStop(0.55, st.iris);
    ig.addColorStop(0.86, st.iris);
    ig.addColorStop(1, st.irisRing ?? st.ink);
    ctx.beginPath();
    ctx.arc(ix, iy, ir, 0, TAU);
    ctx.fillStyle = ig;
    ctx.fill();
    // Fine radial fibres.
    ctx.lineWidth = Math.max(0.6, ir * 0.04);
    for (let a = 0; a < 28; a++) {
      const th = (a / 28) * TAU + 0.3 * Math.sin(a * 7.1);
      const r0 = ir * (0.42 + 0.06 * Math.sin(a * 3.3));
      const r1 = ir * (0.8 + 0.12 * Math.sin(a * 5.7));
      ctx.beginPath();
      ctx.moveTo(ix + Math.cos(th) * r0, iy + Math.sin(th) * r0);
      ctx.lineTo(ix + Math.cos(th) * r1, iy + Math.sin(th) * r1);
      ctx.strokeStyle = a % 2 ? 'rgba(255, 225, 170, 0.22)' : 'rgba(30, 15, 5, 0.25)';
      ctx.stroke();
    }
    // Pupil.
    ctx.beginPath();
    ctx.arc(ix, iy, ir * 0.38, 0, TAU);
    ctx.fillStyle = '#0b0807';
    ctx.fill();
    // Shadow from the upper lid across the top of the eye.
    {
      const up = f.up;
      const top = [cx + up[0] * eyeR * 0.75, cy + up[1] * eyeR * 0.75];
      const mid = [cx - up[0] * eyeR * 0.1, cy - up[1] * eyeR * 0.1];
      const sh = ctx.createLinearGradient(top[0], top[1], mid[0], mid[1]);
      sh.addColorStop(0, 'rgba(45, 30, 25, 0.45)');
      sh.addColorStop(1, 'rgba(45, 30, 25, 0)');
      loop();
      ctx.fillStyle = sh;
      ctx.fill();
    }
    // Catchlights: a main reflection up and to one side, a faint one opposite.
    ctx.beginPath();
    ctx.ellipse(ix - ir * 0.32, iy - ir * 0.36, ir * 0.2, ir * 0.15, -0.5, 0, TAU);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ix + ir * 0.3, iy + ir * 0.32, ir * 0.07, 0, TAU);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.fill();
    ctx.restore();

    // Lids: a fine upper lid line with a few lashes, a faint lower lid.
    if (arcs) {
      const upper = arcs.upper.map(P);
      ctx.beginPath();
      upper.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
      ctx.lineWidth = ied * st.lid;
      ctx.strokeStyle = st.ink;
      ctx.stroke();
      // A few soft, curved lashes, longer toward the outer corner (which end is outer: away from the nose).
      ctx.lineWidth = Math.max(0.7, ied * 0.009);
      ctx.globalAlpha = 0.75;
      const n = upper.length;
      const otherEye = centroid(pts, topo.eyes[1 - k] ?? ids);
      const outerAtEnd = Math.hypot(upper[n - 1][0] - otherEye[0], upper[n - 1][1] - otherEye[1]) > Math.hypot(upper[0][0] - otherEye[0], upper[0][1] - otherEye[1]);
      for (let i = 1; i < n - 1; i += 2) {
        const t = outerAtEnd ? i / (n - 1) : 1 - i / (n - 1); // 0 = inner corner, 1 = outer corner
        if (t < 0.3) continue;
        const [x, y] = upper[i];
        const out = [(x - cx) / eyeR, (y - cy) / eyeR];
        const len = ied * (0.018 + 0.03 * t);
        const tip = [x + (out[0] * 0.5 + f.up[0]) * len, y + (out[1] * 0.5 + f.up[1]) * len];
        const bend = [x + f.up[0] * len * 0.7, y + f.up[1] * len * 0.7];
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(bend[0], bend[1], tip[0], tip[1]);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      const lower = arcs.lower.map(P);
      ctx.beginPath();
      lower.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
      ctx.lineWidth = ied * 0.012;
      ctx.globalAlpha = 0.45;
      ctx.stroke();
      ctx.globalAlpha = 1;
    } else {
      loop();
      ctx.lineWidth = ied * 0.02;
      ctx.stroke();
    }
    ctx.restore();
  });
}

/**
 * Eyeball tracking. Your iris dots follow your eyeballs, but a real glance only moves them a
 * little, which is hard to see on a cartoon. So: measure where the iris sits in the eye compared
 * with your neutral face (looking at the camera = centred), amplify that by `gazeGain`
 * ([across, up/down]), and keep the iris inside the eye outline.
 */
function gaze(f, eyeIds, irisIds, cx, cy, ix, iy, ir, P, st) {
  const [rx, ry] = f.right;
  const [ux, uy] = f.up;
  const [sx, sy] = st.eyeScale;
  const [gx, gy] = st.gazeGain ?? [1, 1];
  // Where the iris sits in the eye now, along the face's own axes (pixels).
  const r = (ix - cx) * rx + (iy - cy) * ry;
  const u = (ix - cx) * ux + (iy - cy) * uy;
  // ...and where it sat in your neutral face (looking at the camera).
  let r0 = 0;
  let u0 = 0;
  const ref = f.reference;
  if (ref) {
    let ex = 0, ey = 0, qx = 0, qy = 0;
    for (const id of eyeIds) {
      ex += ref[id * 3] / eyeIds.length;
      ey += ref[id * 3 + 1] / eyeIds.length;
    }
    for (const id of irisIds) {
      qx += ref[id * 3] / irisIds.length;
      qy += ref[id * 3 + 1] / irisIds.length;
    }
    r0 = (qx - ex) * f.ied;
    u0 = -(qy - ey) * f.ied; // face space has y pointing down
  }
  let ro = r0 * sx + (r - r0) * sx * gx;
  let uo = u0 * sy + (u - u0) * sy * gy;
  // Keep the iris inside the (enlarged) eye.
  let minR = Infinity, maxR = -Infinity, minU = Infinity, maxU = -Infinity;
  for (const id of eyeIds) {
    const [x, y] = P(id);
    const a = (x - cx) * rx + (y - cy) * ry;
    const b = (x - cx) * ux + (y - cy) * uy;
    minR = Math.min(minR, a);
    maxR = Math.max(maxR, a);
    minU = Math.min(minU, b);
    maxU = Math.max(maxU, b);
  }
  const keepR = ir * 0.55;
  const keepU = ir * 0.25;
  ro = minR + keepR < maxR - keepR ? clamp(ro, minR + keepR, maxR - keepR) : (minR + maxR) / 2;
  uo = minU + keepU < maxU - keepU ? clamp(uo, minU + keepU, maxU - keepU) : (minU + maxU) / 2;
  return [cx + rx * ro + ux * uo, cy + ry * ro + uy * uo];
}

function drawBrows(ctx, f, topo, st) {
  const { pts, ied } = f;
  const sy = 1 + (st.eyeScale[1] - 1) * 0.45;
  topo.brows.forEach((ids, k) => {
    if (!ids?.length) return;
    // Move brows up and out of the way of the (enlarged) eyes; they still follow their dots.
    const eye = topo.eyes[k];
    const [cx, cy] = eye?.length ? centroid(pts, eye) : centroid(pts, ids);
    const P = scaler(f, cx, cy, 1 + (st.eyeScale[0] - 1) * 0.5, sy);
    let poly = ids.map(P);
    const closed = topo.browChains[k].length > 1 || topo.browChains[k][0]?.closed;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = ctx.fillStyle = st.brow;
    if (closed && poly.length % 2 === 0) {
      // The outline is the brow's top edge then its bottom edge (reversed): pair them up and
      // slim the brow around its centre line. Moving the brow up must not make it thicker.
      const n = poly.length;
      const thin = st.browWeight / sy;
      poly = poly.map((p, i) => {
        const q = poly[n - 1 - i];
        const mx = (p[0] + q[0]) / 2;
        const my = (p[1] + q[1]) / 2;
        return [mx + (p[0] - mx) * thin, my + (p[1] - my) * thin];
      });
    }
    ctx.beginPath();
    poly.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    if (closed) {
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = ied * 0.012; // just enough to round the ends
    } else {
      ctx.lineWidth = ied * 0.07 * st.browWeight;
    }
    ctx.stroke();
  });
}

function drawWireframe(ctx, f, topo) {
  const { pts } = f;
  const t = topo.triangles;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < t.length; i += 3) {
    ctx.moveTo(...at(pts, t[i]));
    ctx.lineTo(...at(pts, t[i + 1]));
    ctx.lineTo(...at(pts, t[i + 2]));
    ctx.closePath();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 0.7;
  ctx.stroke();
  ctx.fillStyle = '#7dffb6';
  for (let i = 0; i < f.n; i++) ctx.fillRect(pts[i * 3] - 1, pts[i * 3 + 1] - 1, 2, 2);
  ctx.restore();
}

// ---------- the skins ----------

const blob = {
  id: 'blob',
  label: 'Mask',
  style: {
    // Pale sage-white, like painted marble: soft olive shadows, a faint yellow-green sheen on top.
    skin: '#dde4d3', ink: '#1d1b2e', brow: '#1d1b2e', lip: '#b3a29b', // pale mauve-grey lips
    mouth: '#2e2426', tongue: '#d98c8c', teeth: '#fbfbf5', shadow: '#6f7a62', shade: 0.45, shine: 0.4,
    onBackground: '#e9eaee', // text and marks drawn on the background
    glow: '#eef3b0', // pale yellow-green sheen on top of the head
    pattern: '#7d8870', patternOpacity: 0.35, // painted face pattern: soft olive, low opacity
    eyeWhite: '#f3efe6', iris: '#6b4423', irisLight: '#a8783f', irisRing: '#24160d', eyeScale: [1.12, 1.3], irisScale: 1.0, browWeight: 0.95, gazeGain: [1.6, 1.3], lid: 0.03, mouthLine: 0.045,
  },
  background(ctx, w, h) {
    gradientBackground(ctx, w, h, '#3b3d44', '#26272c', 'rgba(255,255,255,0.05)');
  },
  paint(ctx, T, K, ref, topo) {
    paintPattern(ctx, T, K, ref, topo, this.style);
  },
  head(ctx, f, topo, t, pad) {
    const o = outline(f, topo);
    groundShadow(ctx, o, f, pad);
    // The head is your face outline plus a margin: the border moves with your jaw and cheeks.
    const path = paddedPath(o, pad);
    path(ctx);
    ctx.fillStyle = litFill(ctx, o, this.style, pad);
    ctx.fill();
    return path;
  },
};


// ---------- painted face pattern ----------

/**
 * An original hand-painted-style pattern: dots, concentric rings, dotted lines, chevrons and
 * waves, laid out around YOUR features (from your neutral face), painted onto the face mesh so
 * it stretches with every expression. Dark red at low opacity.
 */
function paintPattern(ctx, T, K, ref, topo, st) {
  const at = (id) => [ref[id * 3], ref[id * 3 + 1]];
  const mean = (ids) => {
    let x = 0;
    let y = 0;
    for (const id of ids) {
      x += ref[id * 3] / ids.length;
      y += ref[id * 3 + 1] / ids.length;
    }
    return [x, y];
  };
  const eyes = topo.eyes.filter((e) => e.length).map(mean).sort((a, b) => a[0] - b[0]);
  if (eyes.length < 2) return;
  const browTop = Math.min(...topo.brows.flat().map((id) => ref[id * 3 + 1]));
  const ovalYs = topo.faceOval.map((id) => ref[id * 3 + 1]);
  const top = Math.min(...ovalYs);
  const chin = Math.max(...ovalYs);
  const lips = topo.lipsOuter.map(at);
  const mouthL = lips.reduce((a, b) => (b[0] < a[0] ? b : a), lips[0] ?? [-0.4, 1.2]);
  const mouthR = lips.reduce((a, b) => (b[0] > a[0] ? b : a), lips[0] ?? [0.4, 1.2]);
  const mouthBottom = Math.max(...lips.map((p) => p[1]));
  let nose = 0;
  for (let i = 1; i < ref.length / 3; i++) if (ref[i * 3 + 2] < ref[nose * 3 + 2]) nose = i;
  const noseY = ref[nose * 3 + 1];

  ctx.save();
  ctx.globalAlpha = st.patternOpacity;
  ctx.fillStyle = ctx.strokeStyle = st.pattern;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const dot = (x, y, r) => {
    const [px, py] = T(x, y);
    ctx.beginPath();
    ctx.arc(px, py, r * K, 0, TAU);
    ctx.fill();
  };
  const ring = (x, y, r, w) => {
    const [px, py] = T(x, y);
    ctx.beginPath();
    ctx.arc(px, py, r * K, 0, TAU);
    ctx.lineWidth = w * K;
    ctx.stroke();
  };
  const dottedRing = (x, y, r, size, count) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU;
      dot(x + Math.cos(a) * r, y + Math.sin(a) * r, size);
    }
  };
  const dottedLine = (pts, size, gap) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / gap));
      for (let k = 0; k < n; k++) dot(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, size);
    }
    dot(...pts[pts.length - 1], size);
  };
  const line = (pts, w) => {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(...T(...p)) : ctx.moveTo(...T(...p))));
    ctx.lineWidth = w * K;
    ctx.stroke();
  };

  // Rings on each cheek: a sun-like motif (centre dot, solid ring, dotted ring, outer ring).
  for (const [ex, ey] of eyes) {
    const side = Math.sign(ex);
    const cx = ex * 1.12;
    const cy = ey + Math.min(0.72, (noseY - ey) * 0.95);
    dot(cx, cy, 0.035);
    ring(cx, cy, 0.09, 0.022);
    dottedRing(cx, cy, 0.15, 0.018, 14);
    ring(cx, cy, 0.215, 0.02);
    // short rays pointing out towards the ear
    for (const a of [-0.5, -0.17, 0.17, 0.5]) {
      const dx = Math.cos(a) * side;
      const dy = Math.sin(a);
      line([[cx + dx * 0.26, cy + dy * 0.26], [cx + dx * 0.36, cy + dy * 0.36]], 0.018);
    }
    // a row of dots under each eye, following the lower lid
    for (let k = -2; k <= 2; k++) dot(ex + k * 0.09, ey + 0.2 + Math.abs(k) * -0.015, 0.016);
  }

  // Forehead: a dotted arc above the brows, and a ring motif in the middle if there's room.
  // (The brows are drawn raised to clear the enlarged eyes, so measure from where they appear.)
  const eyeY = (eyes[0][1] + eyes[1][1]) / 2;
  const browShown = eyeY + (browTop - eyeY) * (1 + (st.eyeScale[1] - 1) * 0.45);
  const arcY = browShown - 0.14;
  const arc = [];
  for (let k = -6; k <= 6; k++) {
    const x = k * 0.13;
    arc.push([x, arcY - 0.12 * (1 - (x / 0.8) ** 2)]);
  }
  dottedLine(arc, 0.017, 0.065);
  const room = arcY - 0.25 - (top + 0.15);
  if (room > 0.05) {
    const fy = arcY - 0.22 - Math.min(room, 0.35) / 2;
    const r = Math.min(0.17, room / 2 + 0.05);
    dot(0, fy, 0.03);
    ring(0, fy, r * 0.5, 0.018);
    dottedRing(0, fy, r, 0.016, 12);
  }

  // Down the nose: a dotted line between the brows to halfway down the nose.
  dottedLine([[0, browTop + 0.12], [0, (browTop + noseY) / 2 + 0.1]], 0.016, 0.07);

  // Chin: three nested chevrons under the mouth, pointing down.
  const chinTop = mouthBottom + 0.12;
  const room2 = chin - 0.12 - chinTop;
  if (room2 > 0.1) {
    for (let k = 0; k < 3; k++) {
      const y = chinTop + (room2 * k) / 3;
      const w = 0.28 - k * 0.06;
      line([[-w, y], [0, y + room2 * 0.28], [w, y]], 0.022);
    }
  }

  // Jaw: a wave from below each cheek towards the chin, with dots alongside.
  for (const m of [mouthL, mouthR]) {
    const side = Math.sign(m[0]);
    const start = [m[0] + side * 0.45, m[1] - 0.05];
    const end = [m[0] + side * 0.08, chin - 0.28];
    const wave = [];
    for (let k = 0; k <= 16; k++) {
      const t = k / 16;
      const x = start[0] + (end[0] - start[0]) * t;
      const y = start[1] + (end[1] - start[1]) * t;
      const off = Math.sin(t * Math.PI * 3) * 0.035;
      wave.push([x + off * 0.7, y + off * side * 0.4]);
    }
    line(wave, 0.016);
    dottedLine(wave.map(([x, y]) => [x + side * 0.07, y + 0.03]), 0.012, 0.06);
  }
  ctx.restore();
}

// ---------- ears (invented: the face model has no ear dots) ----------

/**
 * Cartoon ears placed from the dots we do have: on the sides of the head (the border), from
 * about brow height to the bottom of the nose. They tilt with your head; when you turn, the ear
 * on the side you turn away from shows more and the other tucks behind the head.
 * Drawn before the head so the head's border covers where they attach.
 */
function drawEars(ctx, f, topo, o, pad, st, t = 0) {
  const { ied } = f;
  const U = (x, y) => (x - o.cx) * f.up[0] + (y - o.cy) * f.up[1];
  const R = (x, y) => (x - o.cx) * f.right[0] + (y - o.cy) * f.right[1];
  // Height of the eye corners along the head's "up" (corners don't move when you blink).
  let eyeU = 0;
  let count = 0;
  for (const arcs of topo.eyeArcs) {
    if (!arcs) continue;
    for (const id of [arcs.upper[0], arcs.upper[arcs.upper.length - 1]]) {
      eyeU += U(f.pts[id * 3], f.pts[id * 3 + 1]);
      count++;
    }
  }
  if (!count) return;
  eyeU /= count;
  // Real ears run from about brow height to the bottom of the nose: centre a little below the
  // eye line, about one eye-distance tall. Sized from the eye distance, so nods and expressions
  // don't make them grow and shrink.
  const centreU = eyeU - ied * 0.25;
  const head = paddedPoints(o, pad);
  const n = head.length;
  const state = (topo.earState ??= {});

  for (const side of [-1, 1]) {
    // Exactly where the border crosses the ear's height on this side (slides along the border
    // smoothly instead of snapping from dot to dot).
    let edge = -Infinity;
    for (let i = 0; i < n; i++) {
      const [x0, y0] = head[i];
      const [x1, y1] = head[(i + 1) % n];
      const u0 = U(x0, y0) - centreU;
      const u1 = U(x1, y1) - centreU;
      if (u0 * u1 > 0 || u0 === u1) continue;
      const t = u0 / (u0 - u1);
      const r = R(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t) * side;
      if (r > edge) edge = r;
    }
    if (!Number.isFinite(edge)) continue;
    // Turning towards screen-right shows more of the screen-left ear, and vice versa.
    const showNow = clamp(1 - side * f.turn * 0.9, 0, 1.3);
    // A little smoothing, in head-relative terms (so the ears stay attached when you move fast).
    const prev = state[side];
    const k = prev ? 0.35 : 1;
    const cur = {
      edge: prev ? prev.edge + (edge - prev.edge) * k : edge,
      show: prev ? prev.show + (showNow - prev.show) * k : showNow,
    };
    state[side] = cur;
    if (cur.show < 0.08) continue;
    // Floating: the ear hovers a gap away from the head and bobs gently (each ear on its own rhythm).
    const tuck = 0;
    const gap = ied * 0.07;
    const bob = Math.sin(t * 2.1 + side * 1.3) * ied * 0.06;
    const sway = Math.sin(t * 1.6 + side * 0.7) * 0.09; // a slight rock, in radians
    const [bx, by] = o.to(side * cur.edge, centreU);
    const ox = bx + f.right[0] * side * gap + f.up[0] * bob;
    const oy = by + f.right[1] * side * gap + f.up[1] * bob;
    const span = ied * 0.65; // only used for the ear's height below
    // Ear space: x = outward from the head, y = up (rocked a little).
    const cs = Math.cos(sway);
    const sn = Math.sin(sway) * side;
    const ax = [f.right[0] * side * cs + f.up[0] * sn, f.right[1] * side * cs + f.up[1] * sn];
    const ay = [f.up[0] * cs - f.right[0] * side * sn, f.up[1] * cs - f.right[1] * side * sn];
    const E = (x, y) => [ox + ax[0] * x + ay[0] * y, oy + ax[1] * x + ay[1] * y];
    const h = (span * 1.55) / 2;
    const w = ied * 0.32 * cur.show + tuck;

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // Sleek outline: soft point at the top, slim back edge, narrow lobe.
    const outline = () => {
      ctx.beginPath();
      ctx.moveTo(...E(0, h * 0.8));
      ctx.bezierCurveTo(...E(w * 0.35, h * 1.05), ...E(w * 0.85, h * 1.2), ...E(w * 1.02, h * 1.12)); // up to the point
      ctx.bezierCurveTo(...E(w * 1.0, h * 0.6), ...E(w * 0.9, h * 0.05), ...E(w * 0.72, -h * 0.35)); // down the back
      ctx.bezierCurveTo(...E(w * 0.62, -h * 0.62), ...E(w * 0.5, -h * 0.95), ...E(w * 0.32, -h * 0.92)); // lobe
      ctx.bezierCurveTo(...E(w * 0.15, -h * 0.9), ...E(w * 0.05, -h * 0.75), ...E(0, -h * 0.55));
      // Rounded inner edge: it's floating now, so this side shows.
      ctx.bezierCurveTo(...E(-w * 0.14, -h * 0.25), ...E(-w * 0.14, h * 0.5), ...E(0, h * 0.8));
      ctx.closePath();
    };
    outline();
    const [gx0, gy0] = E(0, h);
    const [gx1, gy1] = E(0, -h);
    const g = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
    g.addColorStop(0, st.glow ? mix(st.skin, st.glow, 0.25) : st.skin);
    g.addColorStop(0.6, st.skin);
    g.addColorStop(1, tint(st.skin, -0.22, st.shadow));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = st.ink;
    ctx.lineWidth = ied * 0.05;
    ctx.stroke();

    // One clean inner swoosh, in the pattern's brownish red.
    ctx.beginPath();
    ctx.moveTo(...E(w * 0.3, h * 0.7));
    ctx.bezierCurveTo(...E(w * 0.8, h * 0.85), ...E(w * 0.78, h * 0.1), ...E(w * 0.52, -h * 0.4));
    ctx.strokeStyle = st.pattern ?? tint(st.skin, -0.45, st.shadow);
    ctx.globalAlpha = st.pattern ? Math.min(1, st.patternOpacity * 1.8) : 1;
    ctx.lineWidth = ied * 0.04;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Gold: a stud near the top, and a hoop through the lobe that always hangs down.
    const gold = '#f2c14e';
    const goldDark = '#a87a12';
    const [sx, sy] = E(w * 0.78, h * 0.82);
    ctx.beginPath();
    ctx.arc(sx, sy, ied * 0.035, 0, TAU);
    ctx.fillStyle = gold;
    ctx.fill();
    ctx.lineWidth = ied * 0.012;
    ctx.strokeStyle = goldDark;
    ctx.stroke();
    const [lx, ly] = E(w * 0.38, -h * 0.82);
    const r = ied * 0.1;
    ctx.beginPath();
    ctx.arc(lx, ly + r * 0.85, r, 0, TAU); // hangs straight down on screen, whatever the tilt
    ctx.lineWidth = ied * 0.03;
    ctx.strokeStyle = goldDark;
    ctx.stroke();
    ctx.lineWidth = ied * 0.018;
    ctx.strokeStyle = gold;
    ctx.stroke();
    ctx.restore();
  }
}

export const SKINS = { blob };
export const AVATAR_LIST = Object.values(SKINS).map(({ id, label }) => ({ id, label }));

// ---------- overlays ----------

function drawSleep(ctx, x, y, size, t, ink) {
  ctx.save();
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  for (let i = 0; i < 3; i++) {
    const p = (t * 0.6 + i / 3) % 1;
    ctx.globalAlpha = Math.sin(p * Math.PI) * 0.8;
    ctx.font = `800 ${Math.round(size * (0.5 + p * 0.5))}px system-ui, sans-serif`;
    ctx.fillText('z', x + p * size * 1.2, y - p * size * 2);
  }
  ctx.restore();
}

export function drawBadge(ctx, w, h) {
  const fs = Math.round(h * 0.03);
  const label = 'AVATAR ON · camera stays on device';
  ctx.save();
  ctx.font = `700 ${fs}px system-ui, sans-serif`;
  const tw = ctx.measureText(label).width;
  const pad = fs * 0.7;
  const x = fs;
  const y = h - fs * 2.6;
  ctx.fillStyle = 'rgba(20,18,40,0.72)';
  ctx.beginPath();
  ctx.roundRect(x, y, tw + pad * 2 + fs, fs * 1.8, fs * 0.9);
  ctx.fill();
  ctx.fillStyle = '#3ddc84';
  ctx.beginPath();
  ctx.arc(x + pad + fs * 0.3, y + fs * 0.9, fs * 0.28, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + pad + fs, y + fs * 0.93);
  ctx.restore();
}

/** Shown before the first face arrives. */
export function drawWaiting(ctx, w, h, skinId, message, t = 0, accessory = 'none', r3d = null) {
  const skin = SKINS[skinId] ?? blob;
  skin.background(ctx, w, h, t);
  const r = Math.min(w, h) * 0.2;
  ctx.save();
  ctx.translate(w / 2, h * 0.45);
  ctx.setLineDash([r * 0.08, r * 0.08]);
  ctx.lineDashOffset = -t * 20;
  ctx.lineWidth = r * 0.04;
  ctx.strokeStyle = skin.style.onBackground ?? skin.style.ink;
  ctx.globalAlpha = 0.5;
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.8, r, 0, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = skin.style.onBackground ?? skin.style.ink;
  ctx.font = `800 ${Math.round(h * 0.04)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(message, 0, r + h * 0.09);
  ctx.restore();
  // Preview of the picked accessory on the empty outline (3D, slowly turning, when WebGL is available).
  if (accessory && accessory !== 'none' && r3d) {
    const s = r / 1.45; // the outline is 1.45 eye-distances tall (half)
    const img = r3d.prop(accessory, previewAnchor(), previewPose(w / 2, h * 0.45 - 0.3 * s, s, Math.sin(t * 0.9) * 0.5), skin.style, t);
    if (img) ctx.drawImage(img, 0, 0, w, h);
  } else if (accessory && accessory !== 'none') {
    const ru = Array.from({ length: 48 }, (_, k) => [Math.cos((k / 48) * TAU) * r * 0.8, Math.sin((k / 48) * TAU) * r]);
    const to = (a, b) => [w / 2 + a, h * 0.45 - b];
    const mask = (c) => {
      c.beginPath();
      c.ellipse(w / 2, h * 0.45, r * 0.8, r, 0, 0, TAU);
    };
    drawAccessory(ctx, accessory, makeTop(ru, to, r * 0.55, mask), t, skin.style);
  }
}

/**
 * Draw one frame.
 * @param {object|null} f   from FaceRig.frame()
 * @param {object} mesh     from createMeshRenderer(), already holding this skin's texture
 */
export function drawAvatarFrame(ctx, w, h, f, t, skinId, topo, mesh, { badge = true, wireframe = false, padding = 0, ears = true, pattern = true, smoke = null, mouth = null, accessory = 'none', r3d = null } = {}) {
  const skin = SKINS[skinId] ?? blob;
  if (!f) {
    drawWaiting(ctx, w, h, skinId, 'Looking for your face…', t, accessory, r3d);
    if (badge) drawBadge(ctx, w, h);
    return;
  }
  skin.background(ctx, w, h, t);
  ctx.save();
  const pad = padding * f.ied; // padding is in eye-distances
  // 3D models (ears, head prop) posed like your head; 2D versions if WebGL isn't available.
  const use3d = Boolean(r3d && f.head3d && f.reference);
  const anchor = use3d ? headAnchor(f.reference, topo, padding) : null;
  const pins = use3d ? pinOffsets(anchor, f) : null; // keeps ears/props glued to their dots
  const styleNoPattern = pattern ? skin.style : { ...skin.style, pattern: null };
  if (ears) {
    if (use3d) ctx.drawImage(r3d.ears(anchor, f.head3d, styleNoPattern, t, pins.ears), 0, 0, w, h);
    else drawEars(ctx, f, topo, outline(f, topo), pad, styleNoPattern, t);
  }
  const border = skin.head(ctx, f, topo, t, pad);
  ctx.restore();
  // Face mesh (skin details, shadows), kept inside your face outline.
  mesh.draw(f.meshPts ?? f.pts, f.ied);
  ctx.save();
  maskPath(outline(f, topo))(ctx);
  ctx.clip();
  ctx.drawImage(mesh.canvas, 0, 0, w, h);
  ctx.restore();
  if (mouth) mouth.setStyle(skin.style);
  drawMouth(ctx, f, topo, skin.style, mouth ? { mouth, now: performance.now() } : null);
  drawEyes(ctx, f, topo, skin.style);
  drawBrows(ctx, f, topo, skin.style);
  // The border goes on last, so nothing covers it: a thin, semi-transparent line.
  ctx.save();
  border(ctx);
  ctx.lineJoin = 'round';
  ctx.lineWidth = f.ied * (skin.style.border ?? 0.035);
  ctx.globalAlpha = skin.style.borderOpacity ?? 0.5;
  ctx.strokeStyle = skin.style.ink;
  ctx.stroke();
  ctx.restore();
  // The border line smokes: puffs born on the line, drifting outward (never over the face).
  if (smoke) smoke.draw(ctx, paddedPoints(outline(f, topo), pad), f, t);
  // Something worn on top of the head (picked before going live), sitting on the border's top curve.
  if (accessory && accessory !== 'none' && use3d) {
    const img = r3d.prop(accessory, anchor, f.head3d, skin.style, t, pins.prop);
    if (img) ctx.drawImage(img, 0, 0, w, h);
  } else if (accessory && accessory !== 'none') {
    const o = outline(f, topo);
    const ru = paddedPoints(o, pad).map(([x, y]) => {
      const dx = x - o.cx;
      const dy = y - o.cy;
      return [dx * f.right[0] + dy * f.right[1], dx * f.up[0] + dy * f.up[1]];
    });
    drawAccessory(ctx, accessory, makeTop(ru, o.to, f.ied, border), t, skin.style);
  }
  if (wireframe) drawWireframe(ctx, f, topo);
  if (!f.present) {
    const o = outline(f, topo);
    const [x, y] = o.to(o.ext.right + pad, o.ext.top + pad);
    drawSleep(ctx, x, y, f.ied * 0.5, t, skin.style.onBackground ?? skin.style.ink);
  }
  if (badge) drawBadge(ctx, w, h);
}
