// 3D cartoon hair.
//
// Each hairstyle is real 3D geometry (clumps, spikes, curls, buns, braids…) built around an invisible head
// shape that's fitted to your face outline + margin. Every frame it's turned, nodded and tilted exactly like
// your head (FaceRig.frame().head3d), lit from above like the face (toon bands + a sheen + a sunset rim
// light), outlined in the same ink as the mask, and drawn BEHIND the mask: so hair only ever shows outside
// the black border line, growing out from it, and never covers your face.
//
// One WebGL draw per pass, geometry built once per style: cheap. Invented: the face model has no hair dots.

// `headroom`: how far a style rises above the border (skull + hair), in eye-distances (the framing makes room).
export const HAIRSTYLES = [
  { id: 'none', label: 'None', headroom: 0 },
  { id: 'spiky', label: 'Spiky', headroom: 1.35 },
  { id: 'quiff', label: 'Quiff', headroom: 1.35 },
  { id: 'curls', label: 'Curls', headroom: 1.05 },
  { id: 'afro', label: 'Afro', headroom: 1.6 },
  { id: 'topknot', label: 'Top knot', headroom: 1.45 },
  { id: 'spacebuns', label: 'Space buns', headroom: 1.25 },
  { id: 'mohawk', label: 'Mohawk', headroom: 1.65 },
  { id: 'long', label: 'Long', headroom: 0.7 },
  { id: 'bob', label: 'Bob', headroom: 0.7 },
  { id: 'braids', label: 'Braids', headroom: 0.7 },
];

export const hairHeadroom = (id) => HAIRSTYLES.find((h) => h.id === id)?.headroom ?? 0;

const HAIR = [0.23, 0.17, 0.31]; // deep plum
const SHAVED = [0.36, 0.3, 0.44];
const GOLD = [0.95, 0.74, 0.28];
const GLOW = [1.0, 0.62, 0.25]; // sunset orange (mohawk tips)
const DEG = Math.PI / 180;
const SKIN = [0, 0, 0]; // marker: the skull, drawn in the mask's skin colour

// ---------- small vector helpers ----------
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => mul(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rnd = (i) => {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const UP = [0, -1, 0]; // neutral-face space: x right, y down, z away from the camera
const DOWN = [0, 1, 0];
const BACK = [0, 0, 1];

// ---------- the head the hair grows on ----------

/**
 * Fit an egg-shaped head to your neutral face outline (+ margin), in neutral-face space (eye distance = 1).
 * @param {Float32Array} ref   neutral face dots (x, y, z)
 * @param {number[]} oval      face-outline dot ids
 * @param {number} pad         margin, in eye distances
 */
export function headFromFace(ref, oval, pad, brows = null) {
  // Neutral-face space: eyes centred at the origin, y down, eye distance = 1, z away from the camera.
  let minX = Infinity, maxX = -Infinity, maxY = -Infinity, topId = oval[0];
  for (const id of oval) {
    const x = ref[id * 3];
    const y = ref[id * 3 + 1];
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    if (y < ref[topId * 3 + 1]) topId = id;
  }
  void brows;
  const maskTop = ref[topId * 3 + 1] - pad; // the top of the black border line
  // A real head: the top of the skull is ~1.9 eye-distances above the eyes, well above where the face
  // outline stops (that's around the hairline). Width = the mask at its widest; length ≈ 3.1 eye-distances.
  // (Halved from full anatomy, which looked too big on the avatar: the skull rises half as far above the mask.)
  const fullTop = Math.min(maskTop - 0.45, -1.85 - pad);
  const top = maskTop - (maskTop - fullTop) / 2;
  const cy = -0.1;
  const rx = (maxX - minX) / 2 + pad;
  const rz = 1.1;
  // Sideburn paths: the face outline's left and right edges from the temple down to earlobe level,
  // pushed out by the margin (so they run along the black border line).
  const cx = (minX + maxX) / 2;
  const sides = [-1, 1].map((sg) => oval
    .filter((id) => (ref[id * 3] - cx) * sg > 0 && ref[id * 3 + 1] > maskTop + 0.15 && ref[id * 3 + 1] < 0.55)
    .map((id) => [ref[id * 3] + sg * pad, ref[id * 3 + 1], ref[id * 3 + 2]])
    .sort((p, q) => p[1] - q[1]));
  return {
    sides,
    c: [(minX + maxX) / 2, cy, ref[topId * 3 + 2] + rz * 0.95],
    r: [rx, cy - top, rz],
    chinY: maxY + pad,
    maskTop,
    // Nothing grows below this on the front and sides (the temples, a little under the border's top).
    hairY: maskTop + 0.3,
    sideY: 0.5, // sideburns end about here (earlobe level; the eyes are at 0)
    pad,
  };
}

/** A generic head for the preview before the camera starts (face: an oval from y = -1.15 to 1.75). */
export function previewHead() {
  const sides = [-1, 1].map((sg) => Array.from({ length: 8 }, (_, i) => {
    const y = -0.95 + (i / 7) * 1.45;
    return [sg * 1.15 * Math.sqrt(Math.max(0, 1 - ((y - 0.3) / 1.45) ** 2)), y, 0.25];
  }));
  return {
    sides, c: [0, -0.1, 1.05], r: [1.2, 1.43, 1.1], chinY: 1.75, maskTop: -1.15, hairY: -0.85, sideY: 0.5, pad: 0.2 };
}

/**
 * The upper skull: the part of the head above and behind the face that the face outline doesn't cover.
 * Same skin as the mask. Below eye level (front and sides) it tucks in so it never shows under the mask;
 * at the back it comes down a little further for turned views.
 */
function cranium(m, head) {
  const S = scalpFns(head);
  m.grid((u, v) => {
    const th = u * 2 * Math.PI;
    const ph = v * Math.PI;
    const d = [Math.sin(ph) * Math.cos(th), -Math.cos(ph), Math.sin(ph) * Math.sin(th)];
    const y = head.c[1] + head.r[1] * d[1];
    const back = smooth(0.2, 0.9, d[2]);
    const lowest = head.c[1] + 0.05 + back * 0.6;
    const k = 0.8 + 0.2 * smooth(lowest + 0.25, lowest, y);
    return { p: S.at(d, k), n: S.normal(d), c: SKIN };
  }, 36, 24);
}

function scalpFns(head) {
  const { c, r } = head;
  /** Unit direction from azimuth (0 = front, 90 = your right, 180 = back) and elevation (90 = top). */
  const dir = (az, el) => [Math.sin(az * DEG) * Math.cos(el * DEG), -Math.sin(el * DEG), -Math.cos(az * DEG) * Math.cos(el * DEG)];
  const at = (d, k = 1) => [c[0] + r[0] * d[0] * k, c[1] + r[1] * d[1] * k, c[2] + r[2] * d[2] * k];
  const normal = (d) => norm([d[0] / r[0], d[1] / r[1], d[2] / r[2]]);
  return { dir, at, normal };
}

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
    // SKIN marks the skull (coloured with the mask's skin colour in the shader); encoded as a negative red.
    if (c === SKIN) this.col.push(-1, 0, 0);
    else this.col.push(c[0], c[1], c[2]);
    return this.count - 1;
  }
  /** A triangle, flipped if needed so it faces the same way as its normals (outward). */
  tri(a, b, c) {
    const P = (i) => [this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]];
    const N = (i) => [this.nor[i * 3], this.nor[i * 3 + 1], this.nor[i * 3 + 2]];
    const fn = cross(sub(P(b), P(a)), sub(P(c), P(a)));
    if (dot(fn, add(add(N(a), N(b)), N(c))) < 0) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }
  /** A grid surface: f(u, v) → { p, n, c }, u wraps around. */
  grid(f, nu, nv) {
    const base = this.count;
    for (let j = 0; j <= nv; j++) for (let i = 0; i < nu; i++) {
      const { p, n, c } = f(i / nu, j / nv);
      this.vert(p, n, c);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * nu + i;
      const b = base + j * nu + ((i + 1) % nu);
      const c = a + nu;
      const d = b + nu;
      this.tri(a, b, d);
      this.tri(a, d, c);
    }
  }
}

/** Ellipsoid blob. `axes` = 3 unit vectors (its own x, y, z), radii along them. */
function blob(m, center, radii, color, axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], nu = 14, nv = 10) {
  m.grid((u, v) => {
    const th = u * 2 * Math.PI;
    const ph = v * Math.PI;
    const d = [Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)];
    const local = [d[0] * radii[0], d[1] * radii[1], d[2] * radii[2]];
    const ln = norm([d[0] / radii[0], d[1] / radii[1], d[2] / radii[2]]);
    const w = (q) => add(add(mul(axes[0], q[0]), mul(axes[1], q[1])), mul(axes[2], q[2]));
    return { p: add(center, w(local)), n: norm(w(ln)), c: color };
  }, nu, nv);
}

/** Tapered tube along a path (a lock, spike or curl). radii per point; color(t) along it. */
function tube(m, path, radii, color, sides = 8, closed = false) {
  const n = path.length;
  const tangents = path.map((p, i) => norm(sub(path[Math.min(n - 1, i + 1)], path[Math.max(0, i - 1)])));
  if (closed) for (let i = 0; i < n; i++) tangents[i] = norm(sub(path[(i + 1) % n], path[(i - 1 + n) % n]));
  // Parallel-transport frames so the tube doesn't twist.
  let ref = Math.abs(tangents[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let nrm = norm(cross(tangents[0], ref));
  const frames = [];
  for (let i = 0; i < n; i++) {
    const t = tangents[i];
    nrm = norm(sub(nrm, mul(t, dot(nrm, t))));
    frames.push([nrm, cross(t, nrm)]);
  }
  const base = m.count;
  for (let i = 0; i < n; i++) {
    const [a, b] = frames[i];
    const col = color(i / (n - 1));
    for (let k = 0; k < sides; k++) {
      const th = (k / sides) * 2 * Math.PI;
      const d = add(mul(a, Math.cos(th)), mul(b, Math.sin(th)));
      m.vert(add(path[i], mul(d, radii[i])), d, col);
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
}

/** Smooth path through control points (Catmull-Rom), `per` samples per segment. */
function curve(pts, per = 4) {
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

const lerpRadii = (path, rs) => path.map((_, i) => {
  const t = (i / (path.length - 1)) * (rs.length - 1);
  const k = Math.min(rs.length - 2, Math.floor(t));
  return rs[k] + (rs[k + 1] - rs[k]) * (t - k);
});

/**
 * The hair cap: the head shape, grown outward by `thick` above the hairline and tucked inside below it
 * (so below the hairline it hides behind the mask). The hairline is high at the front and sides, low at the back.
 */
function cap(m, head, thick, color = HAIR, napeEl = -50) {
  const S = scalpFns(head);
  m.grid((u, v) => {
    const th = u * 2 * Math.PI;
    const ph = v * Math.PI;
    const d = [Math.sin(ph) * Math.cos(th), -Math.cos(ph), Math.sin(ph) * Math.sin(th)]; // v=0 top
    // Hairline: high on the forehead; on the sides the whole skull is hair down to sideburn (earlobe) level,
    // and lower still at the back (the nape).
    const side = smooth(-0.85, -0.45, d[2]); // 0 = facing forward (the forehead), 1 = the sides and back
    const back = smooth(0.2, 0.9, d[2]);
    const y = head.c[1] + head.r[1] * d[1];
    const sideY = head.sideY ?? 0.5;
    const napeY = Math.max(sideY, head.c[1] - head.r[1] * Math.sin(napeEl * DEG));
    const lineY = head.hairY + (sideY - head.hairY) * side + (napeY - sideY) * back;
    // Below the hairline the cap tucks inside the skull (which itself tucks to 0.8), so it never shows.
    const k = 0.72 + (0.28 + thick) * smooth(lineY + 0.18, lineY - 0.04, y);
    return { p: S.at(d, k), n: S.normal(d), c: color };
  }, 32, 20);
}

/** Sideburn width (eye distances) from the temple (t = 0) to the bottom (t = 1): it fills the margin
 * between the black line and the face (`pad`), narrowing toward the bottom. */
const burnWidth = (t, pad = 0.2) => Math.max(0.08, pad) * (1 - 0.45 * t * t);

/** The sideburn centre-lines (left, right): just inside the black border, from the temple down to earlobe level. */
function burnPaths(head) {
  return (head.sides ?? []).map((pts, si) => {
    if (pts.length < 2) return null;
    const sg = si === 0 ? -1 : 1;
    const top = pts[0];
    // Start up inside the hair so it grows out of it.
    const path = curve([[top[0] + sg * 0.05, top[1] - 0.35, top[2] + 0.1], ...pts], 3);
    return { sg, path };
  });
}

/**
 * Sideburns: on the face, along the inner side of the black border, from the temple down to the ear.
 * (The avatar draws this part of the hair over the mask, clipped to `sideburnBands`.)
 */
function sideHair(m, head, color = HAIR, width = 1) {
  for (const b of burnPaths(head)) {
    if (!b) continue;
    const { sg, path } = b;
    const n = path.length;
    const radii = path.map((_, i) => (width * burnWidth(i / (n - 1), head.pad)) / 2);
    // Centre each point half a width inside the border, and in front of the skull (it lies on the face; the
    // avatar only shows it inside its band, so being forward doesn't make it poke out anywhere else).
    const placed = path.map((p, i) => [p[0] - sg * radii[i] * 0.9, p[1], Math.min(p[2], head.c[2] - head.r[2]) - 0.25]);
    radii[n - 1] *= 0.35;
    tube(m, placed, radii, () => color, 8);
  }
}

/**
 * Where sideburns may be drawn over the mask: one band per side, from the border line inward by the sideburn's
 * width (+ a little, so its ink outline shows). Points are in neutral-face space; pose them like the head.
 */
export function sideburnBands(head, width = 1) {
  return burnPaths(head).filter(Boolean).map(({ sg, path }) => {
    const n = path.length;
    const outer = path.map((p) => [p[0] + sg * 0.08, p[1], p[2]]);
    const inner = path.map((p, i) => [p[0] - sg * (width * burnWidth(i / (n - 1), head.pad) + 0.05), p[1], p[2]]);
    return [...outer, ...inner.reverse()];
  });
}

/** Gold ring (a closed tube) around `axis` at `center`. */
function ring(m, center, axis, radius, thickness) {
  const a = norm(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const b = cross(axis, a);
  const path = Array.from({ length: 16 }, (_, i) => {
    const th = (i / 16) * 2 * Math.PI;
    return add(center, add(mul(a, Math.cos(th) * radius), mul(b, Math.sin(th) * radius)));
  });
  tube(m, path, path.map(() => thickness), () => GOLD, 6, true);
}

/** True if a scalp point may grow hair: above the hairline at the front and sides (the back can go lower). */
function above(head, p, az = 0) {
  const back = smooth(0.1, -0.7, Math.cos(az * DEG)); // 0 at the front/sides, 1 at the back
  return p[1] < head.hairY + back * 1.2;
}

// ---------- the styles ----------

const STYLES = {
  spiky(m, head) {
    const S = scalpFns(head);
    cap(m, head, 0.1);
    let i = 0;
    for (let el = 10; el <= 88; el += 13) {
      const n = Math.max(1, Math.round(12 * Math.cos(el * DEG)));
      for (let k = 0; k < n; k++, i++) {
        const az = -165 + (330 * (k + 0.5 * (el % 28 ? 1 : 0))) / n + (rnd(i) - 0.5) * 12;
        const d = S.dir(az, el + (rnd(i + 50) - 0.5) * 6);
        if (!above(head, S.at(d), az)) continue;
        const base = S.at(d, 0.97);
        const nn = S.normal(d);
        const dirn = norm(add(add(nn, mul(UP, 0.55)), mul(BACK, 0.45)));
        const len = 0.55 + 0.4 * rnd(i + 9);
        const tip = add(base, mul(dirn, len));
        const mid = add(add(base, mul(dirn, len * 0.5)), mul(BACK, 0.06));
        tube(m, [base, mid, tip], [0.24, 0.13, 0.0], () => HAIR, 7);
      }
    }
  },

  quiff(m, head) {
    // Sides short, a big swept-up wave on top that rolls back.
    const S = scalpFns(head);
    cap(m, head, 0.07);
    for (let k = 0; k < 9; k++) {
      const az = -48 + k * 12;
      const d = S.dir(az, 64);
      const p0 = S.at(d, 0.96);
      const nn = S.normal(d);
      const h = 1 - Math.abs(az) / 70;
      const p1 = add(add(p0, mul(nn, 0.3)), mul(UP, 0.32 * h));
      const p2 = add(add(p1, mul(UP, 0.4 * h)), mul(BACK, 0.3));
      const p3 = add(add(p2, mul(BACK, 0.55)), mul(UP, 0.05));
      const p4 = add(add(p3, mul(BACK, 0.5)), mul(DOWN, 0.25));
      tube(m, curve([p0, p1, p2, p3, p4], 4), lerpRadii(curve([p0, p1, p2, p3, p4], 4), [0.28, 0.32, 0.3, 0.22, 0.02]), () => HAIR, 8);
    }
  },

  curls(m, head) {
    const S = scalpFns(head);
    cap(m, head, 0.05);
    let i = 0;
    for (let el = -8; el <= 90; el += 13) {
      const n = Math.max(1, Math.round(16 * Math.cos(el * DEG)));
      for (let k = 0; k < n; k++, i++) {
        const az = (360 * (k + (el % 26 ? 0.5 : 0))) / n + (rnd(i) - 0.5) * 10;
        if (Math.abs(((az + 180) % 360) - 180) < 50 && el < 30) continue; // under the mask anyway
        const d = S.dir(az, el);
        if (!above(head, S.at(d), az)) continue;
        const r = 0.22 + 0.08 * rnd(i + 3);
        blob(m, add(S.at(d, 1.0), mul(S.normal(d), 0.08)), [r, r, r], HAIR, undefined, 10, 7);
      }
    }
  },

  afro(m, head) {
    const S = scalpFns(head);
    // Core: from well above the head down to just above brow level.
    const topY = head.c[1] - head.r[1] - 0.8;
    const botY = head.hairY + 0.25;
    const big = { c: [head.c[0], (topY + botY) / 2, head.c[2] + head.r[2] * 0.1], r: [head.r[0] * 1.38, (botY - topY) / 2, head.r[2] * 1.3], chinY: head.chinY, hairY: head.hairY };
    const B = scalpFns(big);
    blob(m, big.c, big.r, HAIR, undefined, 28, 18);
    // A fluffy edge: puffs around its outline.
    let i = 0;
    for (let el = -30; el <= 90; el += 15) {
      const n = Math.max(1, Math.round(14 * Math.cos(el * DEG)));
      for (let k = 0; k < n; k++, i++) {
        const az = (360 * (k + (el % 30 ? 0.5 : 0))) / n;
        const d = B.dir(az, el);
        if (B.at(d)[1] > head.hairY + 0.1 && Math.cos(az * DEG) > -0.3) continue;
        const r = 0.3 + 0.1 * rnd(i);
        blob(m, B.at(d, 0.97), [r, r, r], HAIR, undefined, 9, 6);
      }
    }
    void S;
  },

  topknot(m, head) {
    const S = scalpFns(head);
    cap(m, head, 0.06);
    const d = S.dir(180, 72);
    const nn = S.normal(d);
    const base = S.at(d, 1.0);
    blob(m, add(base, mul(nn, 0.42)), [0.44, 0.4, 0.44], HAIR, undefined, 16, 12);
    ring(m, add(base, mul(nn, 0.1)), nn, 0.27, 0.07);
  },

  spacebuns(m, head) {
    const S = scalpFns(head);
    cap(m, head, 0.06);
    for (const az of [-58, 58]) {
      const d = S.dir(az, 64);
      const nn = S.normal(d);
      const base = S.at(d, 1.0);
      blob(m, add(base, mul(nn, 0.34)), [0.37, 0.37, 0.37], HAIR, undefined, 14, 10);
      ring(m, add(base, mul(nn, 0.06)), nn, 0.22, 0.06);
    }
  },

  mohawk(m, head) {
    const S = scalpFns(head);
    cap(m, head, 0.025, SHAVED);
    const fins = 9;
    for (let k = 0; k < fins; k++) {
      const s = k / (fins - 1);
      const phi = (45 + s * 110) * DEG; // from the front hairline, over the top, to the back
      const d = [0, -Math.sin(phi), -Math.cos(phi)];
      const base = S.at(d, 0.97);
      const nn = S.normal(d);
      const dirn = norm(add(add(nn, mul(BACK, 0.3)), mul(UP, 0.35)));
      const len = 1.45 * (1 - 0.4 * Math.abs(s - 0.3));
      const tip = add(base, mul(dirn, len));
      const mid = add(add(base, mul(dirn, len * 0.5)), mul(BACK, 0.05));
      tube(m, [base, mid, tip], [0.34, 0.22, 0.0], (t) => mix(HAIR, GLOW, smooth(0.35, 1, t)), 7);
    }
  },

  long(m, head) {
    lockStyle(m, head, { end: 1.0, step: 15, thick: [0.24, 0.3, 0.26, 0.04], curl: 0.05 });
  },

  bob(m, head) {
    lockStyle(m, head, { end: 0.45, step: 13, thick: [0.3, 0.38, 0.38, 0.16], curl: 0.32 });
  },

  braids(m, head) {
    const S = scalpFns(head);
    cap(m, head, 0.06, HAIR, -30);
    for (const side of [-1, 1]) {
      const d = S.dir(side * 125, 48);
      const out = norm([d[0], 0, d[2]]);
      const start = add(S.at(d, 0.98), mul(out, 0.08));
      const beads = 8;
      const step = (head.chinY - start[1] + 0.35) / beads;
      let last = start;
      for (let i = 0; i < beads; i++) {
        const c = add(add(add(start, mul(DOWN, step * (i + 0.5))), mul(out, 0.06 + 0.015 * i)), mul(BACK, 0.1));
        const tilt = (i % 2 ? 1 : -1) * 0.5;
        const ax = norm(add(mul(out, Math.cos(tilt)), mul(DOWN, Math.sin(tilt))));
        const az2 = norm(cross(ax, DOWN));
        const ay = cross(az2, ax);
        const r = 0.2 - 0.06 * (i / beads);
        blob(m, c, [r, r * 1.15, r * 0.9], HAIR, [ax, ay, az2], 10, 7);
        last = c;
      }
      const cuff = add(last, mul(DOWN, step * 0.65));
      ring(m, cuff, DOWN, 0.1, 0.06);
      tube(m, [add(cuff, mul(DOWN, 0.02)), add(cuff, mul(DOWN, 0.2)), add(cuff, mul(DOWN, 0.34))], [0.11, 0.09, 0.0], () => HAIR, 7);
    }
  },
};

/** Long / bob: locks from the sides and back, falling outward then down. */
function lockStyle(m, head, { end, step, thick, curl }) {
  const S = scalpFns(head);
  cap(m, head, 0.07, HAIR, -20);
  let i = 0;
  for (let az = 52; az <= 308; az += step, i++) {
    for (const el of [52, 70]) {
      const d = S.dir(az + (el === 70 ? step / 2 : 0), el);
      const out = norm([d[0], 0, d[2]]);
      const p0 = S.at(d, 0.96);
      // end: 1 = just past the chin, 0 = head centre (eye level).
      const endY = head.c[1] + (head.chinY + 0.3 - head.c[1]) * end;
      const L = Math.max(0.3, endY - p0[1] - 0.15);
      const wob = (rnd(i + el) - 0.5) * 0.08;
      // Tucked behind the head: from the front only a slim edge shows down the sides.
      const p1 = add(add(add(p0, mul(out, 0.14)), mul(BACK, 0.25)), mul(DOWN, 0.15));
      const p2 = add(add(add(p1, mul(out, 0.02 + wob)), mul(BACK, 0.1)), mul(DOWN, L * 0.45));
      const p3 = add(add(p2, mul(out, -0.02)), mul(DOWN, L * 0.4));
      const p4 = add(add(p3, mul(out, -curl)), mul(DOWN, L * 0.15));
      const path = curve([p0, p1, p2, p3, p4], 3);
      tube(m, path, lerpRadii(path, thick), () => HAIR, 8);
    }
  }
}

// ---------- rendering ----------

const VS = `
attribute vec3 aPos;
attribute vec3 aNor;
attribute vec3 aCol;
uniform mat3 uA;      // neutral-face space -> picture pixels (rotation x scale)
uniform mat3 uN;      // rotation only, for normals
uniform vec3 uT;
uniform vec2 uSize;
uniform float uDepth;
uniform float uOutline;
varying vec3 vN;
varying vec3 vC;
void main() {
  vec3 n = normalize(uN * aNor);
  vec3 p = uA * aPos + uT + n * uOutline;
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
uniform vec3 uRim;
uniform vec3 uSkin;
void main() {
  if (uInk > 0.5) { gl_FragColor = vec4(uInkColor, 1.0); return; }
  vec3 n = normalize(vN);
  vec3 L = normalize(vec3(0.0, -1.0, -0.85));   // light from above, a little in front (same as the face)
  float d = dot(n, L);
  if (vC.r < -0.5) {
    // The skull: the mask's colour, softly lit, no sheen.
    gl_FragColor = vec4(uSkin * (0.78 + 0.3 * clamp(d * 0.5 + 0.5, 0.0, 1.0)), 1.0);
    return;
  }
  vec3 c = vC;
  // Three toon bands.
  vec3 col = d > 0.5 ? c * 1.45 + 0.03 : d > -0.1 ? c : c * 0.55;
  // A cartoon sheen band.
  vec3 H = normalize(L + vec3(0.0, 0.0, -1.0));
  float s = dot(n, H);
  if (s > 0.9 && s < 0.97) col = mix(col, vec3(1.0), 0.18);
  // Sunset rim light on the upper silhouette.
  float rim = 1.0 - abs(n.z);
  if (rim > 0.8 && n.y < 0.25) col = mix(col, uRim, 0.35);
  gl_FragColor = vec4(col, 1.0);
}`;

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * @returns null if WebGL isn't available (hair is then unavailable).
 */
export function createHairRenderer(width, height) {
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
  const U = (name) => gl.getUniformLocation(prog, name);
  const u = { A: U('uA'), N: U('uN'), T: U('uT'), size: U('uSize'), depth: U('uDepth'), outline: U('uOutline'), ink: U('uInk'), inkColor: U('uInkColor'), rim: U('uRim'), skin: U('uSkin') };
  const attrs = { pos: gl.getAttribLocation(prog, 'aPos'), nor: gl.getAttribLocation(prog, 'aNor'), col: gl.getAttribLocation(prog, 'aCol') };
  const uint = gl.getExtension('OES_element_index_uint');
  const bufs = { pos: gl.createBuffer(), nor: gl.createBuffer(), col: gl.createBuffer(), idx: gl.createBuffer() };
  let key = '';
  let count = 0;
  let indexType = gl.UNSIGNED_SHORT;

  function build(styleId, head) {
    const k = `${styleId}|${head.c.map((v) => v.toFixed(2))}|${head.r.map((v) => v.toFixed(2))}|${head.chinY.toFixed(2)}|${head.hairY.toFixed(2)}|${(head.sides ?? []).map((p) => p.length).join(',')}`;
    if (k === key) return;
    key = k;
    const m = new Mesh();
    // The upper skull first (the head continues above the forehead), then the hair on it.
    cranium(m, head);
    STYLES[styleId]?.(m, head);
    // Every style fills the sides down to the ears (the mohawk's are shaved short).
    if (styleId === 'mohawk') sideHair(m, head, SHAVED, 0.6);
    else sideHair(m, head);
    const upload = (buf, data) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    };
    upload(bufs.pos, m.pos);
    upload(bufs.nor, m.nor);
    upload(bufs.col, m.col);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufs.idx);
    const big = m.count > 65535;
    if (big && !uint) {
      count = 0;
      return;
    }
    indexType = big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, big ? new Uint32Array(m.idx) : new Uint16Array(m.idx), gl.STATIC_DRAW);
    count = m.idx.length;
  }

  const colMajor = (M) => new Float32Array([M[0][0], M[1][0], M[2][0], M[0][1], M[1][1], M[2][1], M[0][2], M[1][2], M[2][2]]);

  return {
    canvas,
    get triangles() {
      return count / 3;
    },
    /**
     * Render a hairstyle. Returns the canvas to draw behind the mask, or null for none.
     * @param {string} styleId
     * @param {object} head   from headFromFace() / previewHead()
     * @param {object} pose   { A (3×3, space → pixels), N (3×3 rotation), t [x, y, z], scale (px per eye distance) }
     * @param {object} style  { ink, glow }
     */
    draw(styleId, head, pose, style = {}) {
      if (!styleId || styleId === 'none' || !STYLES[styleId]) return null;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      build(styleId, head);
      if (!count) return null;
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.useProgram(prog);
      for (const [name, loc] of Object.entries(attrs)) {
        if (loc < 0) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, bufs[name]);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufs.idx);
      gl.uniformMatrix3fv(u.A, false, colMajor(pose.A));
      gl.uniformMatrix3fv(u.N, false, colMajor(pose.N));
      gl.uniform3fv(u.T, pose.t);
      gl.uniform2f(u.size, width, height);
      gl.uniform1f(u.depth, pose.scale * 10);
      gl.uniform3fv(u.inkColor, hexRgb(style.ink ?? '#1d1b2e'));
      gl.uniform3fv(u.rim, hexRgb(style.glow ?? '#ffb347'));
      gl.uniform3fv(u.skin, hexRgb(style.skin ?? '#e34234'));
      gl.enable(gl.CULL_FACE);
      // Outward-facing triangles (built counter-clockwise seen from outside) stay counter-clockwise on screen.
      gl.frontFace(gl.CCW);
      // Pass 1: the hair, toon-lit.
      gl.cullFace(gl.BACK);
      gl.uniform1f(u.ink, 0);
      gl.uniform1f(u.outline, 0);
      gl.drawElements(gl.TRIANGLES, count, indexType, 0);
      // Pass 2: ink outline (back faces pushed outward: only their rim shows past the hair).
      gl.cullFace(gl.FRONT);
      gl.uniform1f(u.ink, 1);
      gl.uniform1f(u.outline, pose.scale * 0.045);
      gl.drawElements(gl.TRIANGLES, count, indexType, 0);
      gl.disable(gl.CULL_FACE);
      return canvas;
    },
  };
}

/** Pose for the preview: a slow turntable, centred at (x, y), `scale` px per eye distance. */
export function previewPose(x, y, scale, yaw) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const N = [[c, 0, s], [0, 1, 0], [-s, 0, c]];
  return { A: N.map((r) => r.map((v) => v * scale)), N, t: [x, y, 0], scale };
}
