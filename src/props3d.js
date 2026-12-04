// 3D ears and head props.
//
// Real 3D models (built from simple shapes: tubes, balls, rings, cones), posed every frame exactly like your
// head (FaceRig.frame().head3d: turn, nod, tilt), lit from above like the face with cartoon shading bands,
// and outlined in the mask's ink. Ears are drawn behind the mask (they float beside it); props are drawn on
// top, sitting on the top of the mask. Animated bits (ear bob, halo bob, antenna wobble, sprout sway,
// spinning propeller) move as whole parts, so the geometry is built once per choice: cheap.
//
// All positions are in neutral-face space: eyes centred at the origin, eye distance = 1, y down, z away from
// the camera. Original designs.

// ---------- small vector helpers ----------
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => mul(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));
const DEG = Math.PI / 180;
const UP = [0, -1, 0];

const hex = (h) => {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const GOLD = hex('#f2c14e');
const RED = hex('#c0392b');
const TEAL = hex('#2bb3a3');
const YELLOW = hex('#ffd166');
const PINK = hex('#f78fb3');
const CREAM = hex('#fff8f2');
const ORANGE = hex('#e67e22');
const LEAF = hex('#4caf50');
const HORN = hex('#6e1409');
const GLOWBALL = hex('#ffc65c');
const BLUE = hex('#4a6cf7');
// Colour markers filled in by the shader from the avatar's style.
const SKIN = [-1, 0, 0];
const PATTERN = [-2, 0, 0];

// ---------- mesh building ----------

class Mesh {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.idx = [];
  }
  get count() {
    return this.pos.length / 3;
  }
  vert(p, n, c) {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(c[0], c[1], c[2]);
    return this.count - 1;
  }
  /** Triangle, flipped if needed so it faces the same way as its normals (outward). */
  tri(a, b, c) {
    const P = (i) => [this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]];
    const N = (i) => [this.nor[i * 3], this.nor[i * 3 + 1], this.nor[i * 3 + 2]];
    const fn = cross(sub(P(b), P(a)), sub(P(c), P(a)));
    if (dot(fn, add(add(N(a), N(b)), N(c))) < 0) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }
  grid(f, nu, nv, wrapV = false) {
    const base = this.count;
    const rows = wrapV ? nv : nv + 1;
    for (let j = 0; j < rows; j++) for (let i = 0; i < nu; i++) {
      const { p, n, c } = f(i / nu, j / nv);
      this.vert(p, n, c);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const j2 = wrapV ? (j + 1) % nv : j + 1;
      const a = base + j * nu + i;
      const b = base + j * nu + ((i + 1) % nu);
      const c = base + j2 * nu + i;
      const d = base + j2 * nu + ((i + 1) % nu);
      this.tri(a, b, d);
      this.tri(a, d, c);
    }
  }
}

/** Ellipsoid. axes = its own x, y, z unit vectors. */
function ball(m, center, radii, color, axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], nu = 14, nv = 10) {
  m.grid((u, v) => {
    const th = u * 2 * Math.PI;
    const ph = v * Math.PI;
    const d = [Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)];
    const w = (q) => add(add(mul(axes[0], q[0]), mul(axes[1], q[1])), mul(axes[2], q[2]));
    return { p: add(center, w([d[0] * radii[0], d[1] * radii[1], d[2] * radii[2]])), n: norm(w([d[0] / radii[0], d[1] / radii[1], d[2] / radii[2]])), c: color };
  }, nu, nv);
}

/**
 * Tapered tube along a path. `flat` squashes the cross-section along `flatAxis` (for ears, leaves…).
 * color(t) along the path, t = 0..1.
 */
function tube(m, path, radii, color, { sides = 10, closed = false, flat = 1, flatAxis = null, caps = true } = {}) {
  const n = path.length;
  const tangents = path.map((_, i) =>
    closed ? norm(sub(path[(i + 1) % n], path[(i - 1 + n) % n])) : norm(sub(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)])));
  const frames = [];
  let nrm = flatAxis ? norm(flatAxis) : norm(cross(tangents[0], Math.abs(tangents[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  for (let i = 0; i < n; i++) {
    const t = tangents[i];
    const seed = flatAxis ? norm(flatAxis) : nrm;
    nrm = norm(sub(seed, mul(t, dot(seed, t))));
    frames.push([nrm, cross(t, nrm)]); // [flat axis, the other]
  }
  const base = m.count;
  for (let i = 0; i < n; i++) {
    const [a, b] = frames[i];
    const c = color(i / Math.max(1, n - 1));
    for (let k = 0; k < sides; k++) {
      const th = (k / sides) * 2 * Math.PI;
      const pa = Math.cos(th) * flat;
      const pb = Math.sin(th);
      const p = add(path[i], add(mul(a, pa * radii[i]), mul(b, pb * radii[i])));
      const nn = norm(add(mul(a, Math.cos(th) / flat), mul(b, Math.sin(th))));
      m.vert(p, nn, c);
    }
  }
  const rings = closed ? n : n - 1;
  for (let i = 0; i < rings; i++) {
    const i2 = (i + 1) % n;
    for (let k = 0; k < sides; k++) {
      const a = base + i * sides + k;
      const b = base + i * sides + ((k + 1) % sides);
      const c = base + i2 * sides + k;
      const d = base + i2 * sides + ((k + 1) % sides);
      m.tri(a, b, d);
      m.tri(a, d, c);
    }
  }
  // Cap a blunt end with a little ball so tubes never look hollow.
  if (!closed && caps) {
    if (radii[0] > 0.01) ball(m, path[0], [radii[0] * flat, radii[0], radii[0]].map((r) => Math.max(r, 0.005)), color(0), [frames[0][0], tangents[0], frames[0][1]], 8, 6);
    if (radii[n - 1] > 0.01) ball(m, path[n - 1], [radii[n - 1] * flat, radii[n - 1], radii[n - 1]].map((r) => Math.max(r, 0.005)), color(1), [frames[n - 1][0], tangents[n - 1], frames[n - 1][1]], 8, 6);
  }
}

/** Smooth path through points (Catmull-Rom). */
function curve(pts, per = 5) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 0; s < per; s++) {
      const t = s / per;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push([0, 1, 2].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
const taper = (path, rs) => path.map((_, i) => {
  const t = (i / (path.length - 1)) * (rs.length - 1);
  const k = Math.min(rs.length - 2, Math.floor(t));
  return rs[k] + (rs[k + 1] - rs[k]) * (t - k);
});

/** Horizontal ring (torus) with an elliptical cross-section: `w` across, `h` tall. */
function band(m, center, R, w, h, color) {
  m.grid((u, v) => {
    const th = u * 2 * Math.PI;
    const ph = v * 2 * Math.PI;
    const radial = [Math.sin(th), 0, -Math.cos(th)];
    const p = add(add(center, mul(radial, R + Math.cos(ph) * w)), mul(UP, Math.sin(ph) * h));
    const n = norm(add(mul(radial, Math.cos(ph) / w), mul(UP, Math.sin(ph) / h)));
    return { p, n, c: typeof color === 'function' ? color(th) : color };
  }, 40, 10, true);
}

/** Ring around `axis` (for hoops). */
function hoop(m, center, axis, R, r, color) {
  const a = norm(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const b = cross(axis, a);
  const path = Array.from({ length: 18 }, (_, i) => {
    const th = (i / 18) * 2 * Math.PI;
    return add(center, add(mul(a, Math.cos(th) * R), mul(b, Math.sin(th) * R)));
  });
  tube(m, path, path.map(() => r), () => color, { sides: 6, closed: true });
}

/** Direction around the head: 0° = front, 90° = your right, horizontal. */
const around = (deg) => [Math.sin(deg * DEG), 0, -Math.cos(deg * DEG)];

// ---------- where things go on your head ----------

/**
 * Measure your neutral face: where the top of the mask is, how wide it is, where ears go.
 * @param {Float32Array} ref  neutral-face dots
 * @param {object} topo
 * @param {number} pad   margin, eye distances
 */
export function headAnchor(ref, topo, pad) {
  const oval = topo.faceOval;
  const P = (id) => [ref[id * 3], ref[id * 3 + 1], ref[id * 3 + 2]];
  let minX = Infinity, maxX = -Infinity, topId = oval[0], chinId = oval[0];
  for (const id of oval) {
    minX = Math.min(minX, ref[id * 3]);
    maxX = Math.max(maxX, ref[id * 3]);
    if (ref[id * 3 + 1] < ref[topId * 3 + 1]) topId = id;
    if (ref[id * 3 + 1] > ref[chinId * 3 + 1]) chinId = id;
  }
  // Your head's own axes (not the camera's): across the eyes, chin → forehead, and the way the face points.
  // With a phone held low the camera looks up at you, and these differ a lot from the camera's axes.
  const eyeC = (ids) => ids.reduce((a, id) => add(a, mul(P(id), 1 / ids.length)), [0, 0, 0]);
  let [eL, eR] = topo.eyes.map(eyeC);
  if (eL[0] > eR[0]) [eL, eR] = [eR, eL];
  const across = norm(sub(eR, eL));
  const upRaw = sub(P(topId), P(chinId));
  const up = norm(sub(upRaw, mul(across, dot(upRaw, across))));
  const fwd = norm(cross(across, up)); // toward the camera
  const B = { across, down: mul(up, -1), away: mul(fwd, -1) };
  const half = (maxX - minX) / 2 + pad;
  const topRef = add(P(topId), mul(up, pad)); // the top of the border line
  const earY = 0.25;
  const cx = (minX + maxX) / 2;
  const earIds = [-1, 1].map((sg) => {
    let best = null;
    for (const id of oval) {
      if ((ref[id * 3] - cx) * sg <= 0) continue;
      if (best == null || Math.abs(ref[id * 3 + 1] - earY) < Math.abs(ref[best * 3 + 1] - earY)) best = id;
    }
    return best;
  });
  const ears = earIds.map((id, i) => (id == null ? [cx + (i ? 1 : -1), earY, 0.6] : add(P(id), mul(across, (i ? 1 : -1) * pad))));
  return anchorFrom({ half, topRef, B, ears, earIds, topId, pad });
}

/** Wrap measurements: `local` is the same head upright, with the top of the border at the origin. */
function anchorFrom(H) {
  const toLocal = (p) => {
    const d = sub(p, H.topRef);
    return [dot(d, H.B.across), dot(d, H.B.down), dot(d, H.B.away)];
  };
  H.local = { cx: 0, top: 0, zTop: 0, half: H.half, ears: H.ears.map(toLocal) };
  return H;
}

/** A generic head for the preview before the camera starts. */
export function previewAnchor() {
  return anchorFrom({
    half: 1.16,
    topRef: [0, -1.15, 0],
    B: { across: [1, 0, 0], down: [0, 1, 0], away: [0, 0, 1] },
    ears: [[-1.16, 0.25, 0.35], [1.16, 0.25, 0.35]],
    earIds: [null, null],
    pad: 0,
  });
}

/**
 * How far (in picture pixels) the head pose puts each pinned part away from its actual dot this frame.
 * The mask is drawn from the dots (smoothed, expressions boosted), so we shift each part onto its dot.
 * @returns { prop: [dx, dy], ears: [[dx, dy], [dx, dy]] }
 */
export function pinOffsets(H, f) {
  const P = (p) => [
    f.head3d.A[0][0] * p[0] + f.head3d.A[0][1] * p[1] + f.head3d.A[0][2] * p[2] + f.head3d.t[0],
    f.head3d.A[1][0] * p[0] + f.head3d.A[1][1] * p[1] + f.head3d.A[1][2] * p[2] + f.head3d.t[1],
  ];
  const dotAt = (id) => [f.pts[id * 3], f.pts[id * 3 + 1]];
  const padPx = H.pad * f.ied;
  // Top: the top dot pushed up by the margin (that's the top of the border line).
  const top = dotAt(H.topId);
  const topActual = [top[0] + f.up[0] * padPx, top[1] + f.up[1] * padPx];
  const topPred = P(H.topRef);
  const ears = H.earIds.map((id, i) => {
    if (id == null) return [0, 0];
    const sg = i ? 1 : -1;
    const d = dotAt(id);
    const actual = [d[0] + f.right[0] * sg * padPx, d[1] + f.right[1] * sg * padPx];
    const pred = P(H.ears[i]);
    return [actual[0] - pred[0], actual[1] - pred[1]];
  });
  return { prop: [topActual[0] - topPred[0], topActual[1] - topPred[1]], ears };
}

// ---------- the models ----------

/** Ears: one group per side, floating a small gap outside the border, angled to face out and forward. */
function buildEars(H) {
  return H.local.ears.map((p, i) => {
    const sg = i === 0 ? -1 : 1;
    const m = new Mesh();
    const gap = 0.07;
    const origin = add(p, [sg * gap, 0, 0.15]);
    const facing = norm([sg * 0.55, 0, -0.85]); // the ear's flat side faces out + toward the camera
    const out = norm(cross(UP, facing));
    const w = dot(out, [sg, 0, 0]) < 0 ? mul(out, -1) : out; // across the ear, pointing away from the head
    const E = (a, u) => add(add(origin, mul(w, a)), mul(UP, u)); // a = outward, u = up
    // Outer ear: lobe → pointed tip.
    const outer = curve([E(0.06, -0.36), E(0.13, -0.12), E(0.18, 0.14), E(0.27, 0.4), E(0.38, 0.62)], 5);
    tube(m, outer, taper(outer, [0.09, 0.15, 0.15, 0.09, 0.0]), () => SKIN, { flat: 0.35, flatAxis: facing });
    // Inner swoosh, slightly in front, in the pattern colour.
    const inner = curve([E(0.09, -0.2), E(0.15, 0.02), E(0.2, 0.22), E(0.27, 0.42)], 5).map((q) => add(q, mul(facing, -0.04)));
    tube(m, inner, taper(inner, [0.035, 0.06, 0.05, 0.0]), () => PATTERN, { flat: 0.35, flatAxis: facing });
    // Gold stud and a hoop hanging from the lobe.
    const lobe = E(0.06, -0.44);
    ball(m, add(lobe, mul(facing, -0.03)), [0.04, 0.04, 0.04], GOLD, undefined, 8, 6);
    hoop(m, add(lobe, [0, 0.1, 0]), facing, 0.085, 0.018, GOLD);
    return { mesh: m, pivot: origin, side: sg };
  });
}

/** Props: groups of meshes (a group can move on its own each frame). */
function buildProp(id, H0) {
  const H = H0.local;
  const T = [0, 0.02, 0.5]; // the crown of the head, just behind the top of the mask
  const R = Math.min(H.half * 0.72, 0.72);
  const at = (deg, r = R, lift = 0) => add(add(T, mul(around(deg), r)), mul(UP, lift));
  const G = [];
  const group = (pivot = T) => {
    const g = { mesh: new Mesh(), pivot };
    G.push(g);
    return g.mesh;
  };

  if (id === 'crown') {
    const m = group();
    band(m, add(T, mul(UP, 0.08)), R, 0.05, 0.11, GOLD);
    for (let k = 0; k < 8; k++) {
      const deg = k * 45;
      const front = Math.cos(deg * DEG) * 0.5 + 0.5;
      const base = at(deg, R, 0.17);
      const tip = add(base, mul(UP, 0.28 + 0.14 * front));
      tube(m, [base, add(base, mul(UP, 0.14)), tip], [0.11, 0.07, 0.0], () => GOLD, { sides: 8 });
      ball(m, add(tip, mul(UP, 0.02)), [0.045, 0.045, 0.045], CREAM, undefined, 8, 6);
    }
    [-35, 0, 35].forEach((deg, i) => ball(m, add(at(deg, R + 0.05, 0.08), [0, 0, 0]), [0.05, 0.05, 0.035], i === 1 ? TEAL : RED, [around(deg + 90), UP, around(deg)], 10, 8));
  } else if (id === 'halo') {
    const m = group();
    // Tipped back a little so it reads as a ring from the front, not a flat line.
    hoop(m, add(T, mul(UP, 0.5)), norm([0, -1, -0.45]), R * 0.85, 0.06, GOLD);
    G[0].anim = 'bob';
  } else if (id === 'horns') {
    for (const sg of [-1, 1]) {
      const m = group();
      const base = at(sg * 52, R * 0.95, 0.07);
      const out = around(sg * 90);
      const path = curve([base, add(add(base, mul(UP, 0.22)), mul(out, 0.03)), add(add(base, mul(UP, 0.4)), mul(out, 0.14)), add(add(add(base, mul(UP, 0.48)), mul(out, 0.3)), [0, 0, -0.04])], 5);
      tube(m, path, taper(path, [0.13, 0.1, 0.06, 0.0]), (t) => HORN.map((c) => c * (1 - 0.55 * t)), { sides: 10 });
    }
  } else if (id === 'partyhat') {
    const m = group();
    const axis = norm([0.22, -1, 0.05]);
    const base = add(T, [0.12, 0.02, 0]);
    const path = Array.from({ length: 13 }, (_, i) => add(base, mul(axis, (i / 12) * 1.0)));
    tube(m, path, path.map((_, i) => 0.33 * (1 - i / 12)), (t) => (Math.floor(t * 6) % 2 ? YELLOW : TEAL), { sides: 16, caps: false });
    const tip = add(base, mul(axis, 1.0));
    for (const d of [[0, 0, 0], [0.07, 0.02, 0], [-0.07, 0.02, 0], [0, 0.03, 0.07], [0, 0.03, -0.07], [0, -0.06, 0]]) {
      ball(m, add(tip, d), [0.075, 0.075, 0.075], CREAM, undefined, 9, 7);
    }
  } else if (id === 'flowers') {
    const m = group();
    const cols = [YELLOW, PINK, CREAM];
    for (let k = 0; k < 11; k++) {
      const deg = -125 + k * 25;
      const c = at(deg, R * 1.02, 0.1);
      const face = norm(add(around(deg), mul(UP, 0.6)));
      const a = norm(cross(face, UP));
      const b = cross(face, a);
      for (let p = 0; p < 5; p++) {
        const th = (p / 5) * 2 * Math.PI + k;
        ball(m, add(c, add(mul(a, Math.cos(th) * 0.075), mul(b, Math.sin(th) * 0.075))), [0.055, 0.055, 0.03], cols[k % 3], [a, b, face], 8, 6);
      }
      ball(m, add(c, mul(face, 0.02)), [0.04, 0.04, 0.03], ORANGE, [a, b, face], 8, 6);
      if (k < 10) {
        const lc = at(deg + 12.5, R * 1.0, 0.02);
        ball(m, lc, [0.1, 0.035, 0.05], LEAF, [around(deg + 102.5), UP, around(deg + 12.5)], 10, 6);
      }
    }
  } else if (id === 'antennae') {
    for (const sg of [-1, 1]) {
      const base = at(sg * 30, R * 0.55, -0.02);
      const m = group(base);
      const out = around(sg * 90);
      const tip = add(add(base, mul(UP, 0.8)), mul(out, 0.28));
      const path = curve([base, add(add(base, mul(UP, 0.45)), mul(out, 0.04)), tip], 6);
      tube(m, path, path.map(() => 0.03), () => SKIN, { sides: 8 });
      ball(m, add(tip, mul(UP, 0.06)), [0.12, 0.12, 0.12], GLOWBALL, undefined, 14, 10);
      G[G.length - 1].anim = 'wobble';
      G[G.length - 1].side = sg;
    }
  } else if (id === 'sprout') {
    const base = add(T, mul(UP, 0.16)); // on the dome's surface
    const m = group(base);
    const top = add(base, mul(UP, 0.45));
    const path = curve([base, add(base, [-0.05, -0.22, 0]), top], 6);
    tube(m, path, path.map(() => 0.035), () => LEAF.map((c) => c * 0.85), { sides: 8 });
    for (const sg of [-1, 1]) {
      const dir = norm([sg, -0.45, 0]);
      const c = add(top, mul(dir, 0.2));
      ball(m, c, [0.22, 0.035, 0.1], sg < 0 ? LEAF.map((v) => Math.min(1, v * 1.15)) : LEAF, [dir, norm(cross([0, 0, 1], dir)), [0, 0, 1]], 14, 8);
    }
    G[0].anim = 'sway';
  } else if (id === 'propeller') {
    const m = group();
    const cols = [hex('#e34234'), YELLOW, TEAL, BLUE];
    const c = add(T, mul(UP, -0.06));
    const rad = R * 1.08;
    m.grid((u, v) => {
      const th = u * 2 * Math.PI;
      const el = v * (Math.PI / 2);
      const d = [Math.sin(th) * Math.cos(el), -Math.sin(el), -Math.cos(th) * Math.cos(el)];
      const p = add(c, [d[0] * rad, d[1] * 0.38, d[2] * rad]);
      const n = norm([d[0] / rad, d[1] / 0.38, d[2] / rad]);
      return { p, n, c: cols[Math.floor(((th + Math.PI / 4) / (Math.PI / 2)) % 4)] };
    }, 40, 10);
    band(m, c, rad, 0.035, 0.035, BLUE); // the rim
    const hubBase = add(c, mul(UP, 0.38));
    const hub = add(hubBase, mul(UP, 0.16));
    tube(m, [hubBase, hub], [0.025, 0.025], () => hex('#3b3550'), { sides: 6 });
    const p = group(hub);
    for (const sg of [-1, 1]) {
      ball(p, add(hub, [sg * 0.17, 0, 0]), [0.17, 0.02, 0.06], sg < 0 ? hex('#e34234') : YELLOW, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], 12, 6);
    }
    ball(p, hub, [0.045, 0.045, 0.045], CREAM, undefined, 8, 6);
    G[1].anim = 'spin';
  }
  return G;
}


/** Move models built upright (local space) onto the head: rotate into its axes, then to the top of the border. */
function place(groups, H) {
  const { across, down, away } = H.B;
  const R = (v) => add(add(mul(across, v[0]), mul(down, v[1])), mul(away, v[2]));
  for (const g of groups) {
    const m = g.mesh;
    for (let i = 0; i < m.pos.length; i += 3) {
      const p = add(H.topRef, R([m.pos[i], m.pos[i + 1], m.pos[i + 2]]));
      const n = R([m.nor[i], m.nor[i + 1], m.nor[i + 2]]);
      m.pos[i] = p[0]; m.pos[i + 1] = p[1]; m.pos[i + 2] = p[2];
      m.nor[i] = n[0]; m.nor[i + 1] = n[1]; m.nor[i + 2] = n[2];
    }
    g.pivot = add(H.topRef, R(g.pivot));
    g.up = mul(down, -1);
    g.away = away;
  }
  return groups;
}

/**
 * An invisible head dome (depth only): hides whatever is behind your head (the back of a crown ring,
 * the far side of a hat), so props look worn rather than pasted on.
 */
function occluder(H) {
  const m = new Mesh();
  const half = H.local.half;
  ball(m, [0, 0.62, 0.5], [half * 0.95, 0.8, 0.95], [0, 0, 0], undefined, 24, 16);
  return place([{ mesh: m, pivot: [0, 0, 0] }], H);
}

// ---------- rendering ----------

const VS = `
attribute vec3 aPos;
attribute vec3 aNor;
attribute vec3 aCol;
uniform mat3 uA;      // neutral-face space -> picture pixels (rotation x scale)
uniform mat3 uN;      // rotation only, for normals
uniform vec3 uT;
uniform mat3 uLocal;  // a part's own motion (spin, sway) about uPivot
uniform vec3 uPivot;
uniform vec3 uOff;
uniform vec2 uPix;     // shift in picture pixels: pins a part to its dot
uniform vec2 uSize;
uniform float uDepth;
uniform float uOutline;
varying vec3 vN;
varying vec3 vC;
void main() {
  vec3 q = uLocal * (aPos - uPivot) + uPivot + uOff;
  vec3 n = normalize(uN * (uLocal * aNor));
  vec3 p = uA * q + uT + n * uOutline;
  p.xy += uPix;
  vN = n;
  vC = aCol;
  gl_Position = vec4(p.x / uSize.x * 2.0 - 1.0, 1.0 - p.y / uSize.y * 2.0, clamp((p.z - uT.z) / uDepth, -1.0, 1.0), 1.0);
}`;

const FS = `
precision mediump float;
varying vec3 vN;
varying vec3 vC;
uniform float uInk;
uniform vec3 uInkColor;
uniform vec3 uSkin;
uniform vec3 uPattern;
void main() {
  if (uInk > 0.5) { gl_FragColor = vec4(uInkColor, 1.0); return; }
  vec3 c = vC.r < -1.5 ? uPattern : vC.r < -0.5 ? uSkin : vC;
  vec3 n = normalize(vN);
  vec3 L = normalize(vec3(0.0, -1.0, -0.85));   // light from above, a little in front (same as the face)
  float d = dot(n, L);
  // Highlight = a step toward white (not a multiply, which turns pale colours pure white).
  vec3 col = d > 0.45 ? mix(c, vec3(1.0), 0.22) : d > -0.15 ? c : c * 0.72;
  vec3 H = normalize(L + vec3(0.0, 0.0, -1.0));
  float s = dot(n, H);
  if (s > 0.95) col = mix(col, vec3(1.0), 0.3);   // a small cartoon shine
  gl_FragColor = vec4(col, 1.0);
}`;

const I3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const colMajor = (M) => new Float32Array([M[0][0], M[1][0], M[2][0], M[0][1], M[1][1], M[2][1], M[0][2], M[1][2], M[2][2]]);
const rotAbout = (axis, a) => {
  const [x, y, z] = norm(axis);
  const c = Math.cos(a);
  const s = Math.sin(a);
  const C = 1 - c;
  return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]];
};

/** @returns null if WebGL isn't available (the 2D ears/props are used instead). */
export function createPropRenderer(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const gl = canvas.getContext('webgl', { antialias: true, premultipliedAlpha: true, alpha: true, depth: true });
  if (!gl) return null;
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  const U = (n) => gl.getUniformLocation(prog, n);
  const u = {};
  for (const n of ['uA', 'uN', 'uT', 'uLocal', 'uPivot', 'uOff', 'uPix', 'uSize', 'uDepth', 'uOutline', 'uInk', 'uInkColor', 'uSkin', 'uPattern']) u[n] = U(n);
  const attrs = { pos: gl.getAttribLocation(prog, 'aPos'), nor: gl.getAttribLocation(prog, 'aNor'), col: gl.getAttribLocation(prog, 'aCol') };
  const uint = gl.getExtension('OES_element_index_uint');

  const cache = new Map(); // key -> uploaded groups
  function upload(groups) {
    return groups.map((g) => {
      const m = g.mesh;
      const b = { pos: gl.createBuffer(), nor: gl.createBuffer(), col: gl.createBuffer(), idx: gl.createBuffer() };
      for (const k of ['pos', 'nor', 'col']) {
        gl.bindBuffer(gl.ARRAY_BUFFER, b[k]);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m[k]), gl.STATIC_DRAW);
      }
      const big = m.count > 65535 && uint;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.idx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, big ? new Uint32Array(m.idx) : new Uint16Array(m.idx), gl.STATIC_DRAW);
      return { ...g, bufs: b, count: m.idx.length, type: big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT };
    });
  }
  function groupsFor(key, build) {
    let g = cache.get(key);
    if (!g) {
      for (const [k, old] of cache) {
        if (k.split('|')[0] === key.split('|')[0]) {
          for (const x of old) for (const buf of Object.values(x.bufs)) gl.deleteBuffer(buf);
          cache.delete(k);
        }
      }
      g = upload(build());
      cache.set(key, g);
    }
    return g;
  }

  function render(groups, pose, style, t, pix = () => [0, 0]) {
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!groups.length) return canvas;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.useProgram(prog);
    gl.uniformMatrix3fv(u.uA, false, colMajor(pose.A));
    gl.uniformMatrix3fv(u.uN, false, colMajor(pose.N));
    gl.uniform3fv(u.uT, pose.t);
    gl.uniform2f(u.uSize, width, height);
    gl.uniform1f(u.uDepth, pose.scale * 10);
    gl.uniform3fv(u.uInkColor, hex(style.ink ?? '#1d1b2e'));
    gl.uniform3fv(u.uSkin, hex(style.skin ?? '#e34234'));
    gl.uniform3fv(u.uPattern, hex(style.pattern ?? '#6e0f0b'));
    gl.enable(gl.CULL_FACE);
    gl.frontFace(gl.CCW);
    for (const g of groups) {
      // This part's own motion.
      let local = I3;
      let off = [0, 0, 0];
      const up = g.up ?? UP;
      const away = g.away ?? [0, 0, 1];
      if (g.anim === 'bob') off = mul(up, Math.sin(t * 2) * 0.04);
      else if (g.anim === 'earbob') off = mul(up, Math.sin(t * 2.1 + g.side * 1.3) * 0.06);
      else if (g.anim === 'wobble') local = rotAbout(away, Math.sin(t * 3.1 + g.side) * 0.12);
      else if (g.anim === 'sway') local = rotAbout(away, Math.sin(t * 1.8) * 0.12);
      else if (g.anim === 'spin') local = rotAbout(up, t * 14);
      gl.uniformMatrix3fv(u.uLocal, false, colMajor(local));
      gl.uniform3fv(u.uPivot, g.pivot);
      gl.uniform3fv(u.uOff, off);
      gl.uniform2fv(u.uPix, pix(g));
      for (const [name, loc] of Object.entries(attrs)) {
        if (loc < 0) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, g.bufs[name]);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.bufs.idx);
      gl.cullFace(gl.BACK);
      if (g.hidden) {
        // Depth only: hides what's behind it, draws nothing.
        gl.colorMask(false, false, false, false);
        gl.uniform1f(u.uOutline, 0);
        gl.drawElements(gl.TRIANGLES, g.count, g.type, 0);
        gl.colorMask(true, true, true, true);
        continue;
      }
      gl.uniform1f(u.uInk, 0);
      gl.uniform1f(u.uOutline, 0);
      gl.drawElements(gl.TRIANGLES, g.count, g.type, 0);
      // Ink outline: back faces pushed outward, only their rim shows.
      gl.cullFace(gl.FRONT);
      gl.uniform1f(u.uInk, 1);
      gl.uniform1f(u.uOutline, pose.scale * 0.028);
      gl.drawElements(gl.TRIANGLES, g.count, g.type, 0);
    }
    gl.disable(gl.CULL_FACE);
    return canvas;
  }

  const keyOf = (H) => [H.half, ...H.topRef, ...H.B.across, ...H.B.down, ...H.ears.flat()].map((v) => v.toFixed(2)).join(',');

  return {
    canvas,
    /** Draw the two ears (floating, bobbing). Returns the canvas to draw behind the mask. */
    ears(H, pose, style, t, earPix = null) {
      const groups = groupsFor(`ears|${keyOf(H)}`, () => place(buildEars(H).map((g) => ({ ...g, anim: 'earbob' })), H));
      return render(groups, pose, style, t, (g) => (earPix ? earPix[g.side < 0 ? 0 : 1] : [0, 0]));
    },
    /** Draw a head prop. Returns the canvas to draw on top of the mask, or null for none. */
    prop(id, H, pose, style, t, pix = null) {
      if (!id || id === 'none') return null;
      const groups = groupsFor(`prop:${id}|${keyOf(H)}`, () => {
        const parts = place(buildProp(id, H), H);
        // The head dome first (depth only), then the prop: anything behind your head stays hidden.
        return parts.length ? [{ ...occluder(H)[0], hidden: true }, ...parts] : parts;
      });
      if (!groups.length) return null;
      return render(groups, pose, style, t, () => pix ?? [0, 0]);
    },
  };
}

/** Pose for the preview: centred at (x, y) = the eyes, `scale` px per eye distance, a gentle turntable. */
export function previewPose(x, y, scale, yaw) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const N = [[c, 0, s], [0, 1, 0], [-s, 0, c]];
  return { A: N.map((r) => r.map((v) => v * scale)), N, t: [x, y, 0], scale };
}
