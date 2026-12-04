// Follows every dot.
//
// Each camera frame gives 478 face dots. We split them into:
//   • head pose: where your eyes are, how far apart (distance to camera) and the tilt
//   • face shape: every dot in "face space" (upright, eyes centred, 1 unit = eye-to-eye distance)
// Both are smoothed (One Euro filter, fast enough for lips) and then re-assembled in the
// output frame, so the avatar stays framed while every dot keeps its own motion.
//
// No dot is summarised into a score: the avatar is drawn from the dots themselves.

import { OneEuro } from './smoothing.js';
import { finalize } from './topology.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const REFERENCE_FRAMES = 12;
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Smoothing settings for a "smoothness" between 0 (fastest, a little jittery) and 1 (silkiest,
 * a bit laggy). Each filter's `beta` is in its own units per second, so it opens up properly
 * when you move: pixels for position/size, radians for tilt, eye-distances for the dots.
 */
function presets(s) {
  const minCutoff = lerp(10, 1.5, s); // Hz when still
  return {
    position: { minCutoff, beta: 0.5, dCutoff: 2 }, // px/s
    tilt: { minCutoff, beta: 40, dCutoff: 2 }, // rad/s
    dots: { minCutoff: lerp(12, 2, s), beta: lerp(5, 1, s), dCutoff: 2 }, // eye-distances/s
  };
}

/** Solve an n×n linear system (row-major m) by Gaussian elimination; null if singular. */
function solve(m, b, n) {
  const A = Array.from({ length: n }, (_, r) => [...m.slice(r * n, r * n + n), b[r]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = A[r][c] / A[c][c];
      for (let j = c; j <= n; j++) A[r][j] -= k * A[c][j];
    }
  }
  return A.map((row, r) => row[n] / row[r]);
}

function centroid(ids, get) {
  let x = 0;
  let y = 0;
  for (const id of ids) {
    const p = get(id);
    x += p[0];
    y += p[1];
  }
  return [x / ids.length, y / ids.length];
}

/** Largest eigenvector of a symmetric 4×4 matrix (Jacobi rotations). */
function topEigen4(A) {
  const a = A.map((r) => r.slice());
  const v = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let sweep = 0; sweep < 12; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p][q] * a[p][q];
    if (off < 1e-18) break;
    for (let p = 0; p < 4; p++) {
      for (let q = p + 1; q < 4; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 4; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 4; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 4; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  let best = 0;
  for (let i = 1; i < 4; i++) if (a[i][i] > a[best][best]) best = i;
  return [v[0][best], v[1][best], v[2][best], v[3][best]];
}

/**
 * Best rotation taking the neutral face to the current one (Horn's method), from the stable dots.
 * Returns { R (3×3 rows), cRef, cFace }.
 */
export function headRotation(ref, face, ids) {
  const cRef = [0, 0, 0];
  const cFace = [0, 0, 0];
  for (const id of ids) for (let k = 0; k < 3; k++) {
    cRef[k] += ref[id * 3 + k] / ids.length;
    cFace[k] += face[id * 3 + k] / ids.length;
  }
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const id of ids) {
    for (let r = 0; r < 3; r++) {
      const a = ref[id * 3 + r] - cRef[r];
      for (let c = 0; c < 3; c++) S[r][c] += a * (face[id * 3 + c] - cFace[c]);
    }
  }
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const N = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  const [w, x, y, z] = topEigen4(N);
  const R = [
    [w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z],
  ];
  return { R, cRef, cFace };
}

export class FaceRig {
  /** @param {object} topo  from buildTopology() */
  /**
   * @param {object} topo  from buildTopology()
   * @param {object} [o]
   * @param {number} [o.smoothness=0.35]  0 = fastest … 1 = smoothest
   */
  constructor(topo, { mirror = true, smoothness = 0.35, expressiveness = 2.5 } = {}) {
    this.topo = topo;
    this.mirror = mirror;
    this.smoothness = smoothness;
    this.expressiveness = expressiveness;
    this.n = topo.pointCount;
    this.face = new Float32Array(this.n * 3); // smoothed face-space dots
    this.reference = null; // face-space dots of your neutral face (for painting the skin)
    this.referenceVersion = 0;
    this.samples = [];
    this.pose = null; // { x, y, ied, angle } smoothed, in video pixels
    this.slow = null; // slower copy of the pose, for framing
    this.lastSeen = -Infinity;
    this.reset();
  }

  reset() {
    const p = presets(this.smoothness);
    this.dotFilters = Array.from({ length: this.n * 3 }, () => new OneEuro(p.dots));
    this.poseFilters = {
      x: new OneEuro(p.position),
      y: new OneEuro(p.position),
      ied: new OneEuro(p.position),
      angle: new OneEuro(p.tilt),
    };
    this.pose = null;
    this.slow = null;
  }

  /** 1 = your real movements … 3 = very cartoony. Brows get the full amount, mouth/cheeks less, eyes none. */
  setExpressiveness(e) {
    this.expressiveness = clamp(e, 1, 4);
    this.gainVersion = -1;
  }

  /**
   * Per-dot boost for the current expressiveness, worked out from your neutral face:
   * brows get the full amount, the mouth and the rest of the face about a third of it,
   * and the eyes none (so blinks still close exactly and eye shapes stay yours).
   */
  gains() {
    if (this.gainVersion === this.referenceVersion && this.gainE === this.expressiveness) return this.gainArr;
    const ref = this.reference;
    const topo = this.topo;
    const n = this.n;
    const E = this.expressiveness;
    const s = (x) => {
      x = clamp(x, 0, 1);
      return x * x * (3 - 2 * x);
    };
    const nearest = (ids) => {
      const d = new Float32Array(n).fill(Infinity);
      for (let i = 0; i < n; i++) {
        for (const id of ids) d[i] = Math.min(d[i], Math.hypot(ref[i * 3] - ref[id * 3], ref[i * 3 + 1] - ref[id * 3 + 1]));
      }
      return d;
    };
    const dBrow = nearest(topo.brows.flat());
    const dMouth = nearest(topo.lipsOuter);
    const dEye = nearest([...topo.eyes.flat(), ...topo.irises.flat()]);
    const gBrow = E;
    const gMouth = 1 + (E - 1) * 0.35;
    const gFace = 1 + (E - 1) * 0.3;
    const g = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const brow = 1 - s((dBrow[i] - 0.05) / 0.35);
      const mouth = (1 - s((dMouth[i] - 0.1) / 0.5)) * (1 - brow);
      const eye = 1 - s(dEye[i] / 0.12);
      const v = gFace + brow * (gBrow - gFace) + mouth * (gMouth - gFace);
      g[i] = v + (1 - v) * eye;
    }
    // Dots that don't change with expressions: the eye corners, the upper face outline, the nose tip.
    const stable = new Set();
    for (const arcs of topo.eyeArcs) if (arcs) stable.add(arcs.upper[0]).add(arcs.upper[arcs.upper.length - 1]);
    for (const id of topo.faceOval) if (ref[id * 3 + 1] < 0.6) stable.add(id);
    let nose = 0;
    for (let i = 1; i < n; i++) if (ref[i * 3 + 2] < ref[nose * 3 + 2]) nose = i;
    stable.add(nose);
    this.stableIds = [...stable];
    this.gainArr = g;
    this.gainVersion = this.referenceVersion;
    this.gainE = E;
    return g;
  }

  /**
   * Your face with expressions amplified. First fit how your neutral face has simply moved
   * (head turn/tilt/lean, from the stable dots), then amplify only what's left over: the expression.
   */
  boosted() {
    if (!this.reference || this.expressiveness === 1) return this.face;
    const g = this.gains();
    const ref = this.reference;
    const face = this.face;
    // Least-squares fit (using depth too, so head turns are captured exactly):
    // neutral face (x, y, z) → current face (x, y), from the stable dots.
    const S = new Float64Array(16);
    const bx = new Float64Array(4);
    const by = new Float64Array(4);
    for (const id of this.stableIds) {
      const v = [ref[id * 3], ref[id * 3 + 1], ref[id * 3 + 2], 1];
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) S[r * 4 + c] += v[r] * v[c];
        bx[r] += v[r] * face[id * 3];
        by[r] += v[r] * face[id * 3 + 1];
      }
    }
    for (let r = 0; r < 4; r++) S[r * 4 + r] += 1e-6; // keep it solvable
    const ax = solve(S, bx, 4);
    const ay = solve(S, by, 4);
    if (!ax || !ay) return face;
    const out = new Float32Array(face);
    for (let i = 0; i < this.n; i++) {
      const rx = ref[i * 3];
      const ry = ref[i * 3 + 1];
      const rz = ref[i * 3 + 2];
      const px = ax[0] * rx + ax[1] * ry + ax[2] * rz + ax[3]; // where this dot would be with no expression
      const py = ay[0] * rx + ay[1] * ry + ay[2] * rz + ay[3];
      out[i * 3] = px + (face[i * 3] - px) * g[i];
      out[i * 3 + 1] = py + (face[i * 3 + 1] - py) * g[i];
    }
    return out;
  }

  /** 0 = fastest (least delay) … 1 = smoothest. Takes effect immediately. */
  setSmoothness(s) {
    this.smoothness = clamp(s, 0, 1);
    const p = presets(this.smoothness);
    for (const f of this.dotFilters) f.set(p.dots);
    for (const [k, f] of Object.entries(this.poseFilters)) f.set(k === 'angle' ? p.tilt : p.position);
  }

  setMirror(on) {
    if (on === this.mirror) return;
    this.mirror = on;
    this.reset();
    this.recenter();
  }

  /** Capture a new neutral face (look straight ahead, mouth closed). */
  recenter() {
    this.samples = [];
  }

  get calibrating() {
    return this.samples.length < REFERENCE_FRAMES;
  }

  get present() {
    return this.pose !== null && performance.now() - this.lastSeen < 400;
  }

  /** Feed a Face Landmarker result. */
  update(result, now, videoWidth, videoHeight) {
    const lm = result?.faceLandmarks?.[0];
    if (!lm || lm.length < this.n) return;
    const W = videoWidth;
    const H = videoHeight;
    const vx = (i) => (this.mirror ? (1 - lm[i].x) * W : lm[i].x * W);
    const vy = (i) => lm[i].y * H;
    const get = (i) => [vx(i), vy(i)];

    // Head pose from the two eye outlines.
    let eyeA = centroid(this.topo.eyes[0], get);
    let eyeB = centroid(this.topo.eyes[1], get);
    if (eyeA[0] > eyeB[0]) [eyeA, eyeB] = [eyeB, eyeA];
    const mx = (eyeA[0] + eyeB[0]) / 2;
    const my = (eyeA[1] + eyeB[1]) / 2;
    // Eye distance in 3D (MediaPipe's z is in the same units as x): it stays the same when you turn your head,
    // where the on-screen distance would shrink toward zero in profile and blow the whole avatar up.
    const ez = (ids) => ids.reduce((sum, i) => sum + lm[i].z * W, 0) / ids.length;
    const [ezA, ezB] = this.topo.eyes.map(ez);
    const ied = Math.hypot(eyeB[0] - eyeA[0], eyeB[1] - eyeA[1], ezB - ezA) || 1;
    const angle = Math.atan2(eyeB[1] - eyeA[1], eyeB[0] - eyeA[0]);

    const f = this.poseFilters;
    this.pose = { x: f.x.filter(mx, now), y: f.y.filter(my, now), ied: f.ied.filter(ied, now), angle: f.angle.filter(angle, now) };
    if (!this.slow) this.slow = { ...this.pose };
    const k = 1 - Math.exp(-(now - (this.slowTime ?? now)) / 700); // ~0.7 s catch-up
    this.slowTime = now;
    for (const key of ['x', 'y', 'ied']) this.slow[key] += (this.pose[key] - this.slow[key]) * k;

    // Every dot in face space (upright, eyes centred, eye distance = 1).
    const c = Math.cos(-angle);
    const s = Math.sin(-angle);
    const zSign = 1; // MediaPipe: smaller z = closer to the camera
    const raw = new Float32Array(this.n * 3);
    for (let i = 0; i < this.n; i++) {
      const dx = vx(i) - mx;
      const dy = vy(i) - my;
      raw[i * 3] = (dx * c - dy * s) / ied;
      raw[i * 3 + 1] = (dx * s + dy * c) / ied;
      raw[i * 3 + 2] = (zSign * lm[i].z * W) / ied;
    }
    for (let j = 0; j < raw.length; j++) this.face[j] = this.dotFilters[j].filter(raw[j], now);
    this.lastSeen = performance.now();

    // Neutral face for the skin: the first frame right away, then an average of the first few.
    if (this.samples.length < REFERENCE_FRAMES) {
      this.samples.push(raw);
      if (this.samples.length === 1 || this.samples.length === REFERENCE_FRAMES) {
        const ref = new Float32Array(raw.length);
        for (const sample of this.samples) for (let j = 0; j < ref.length; j++) ref[j] += sample[j] / this.samples.length;
        this.reference = ref;
        this.referenceVersion++;
        finalize(this.topo, (id) => [ref[id * 3], ref[id * 3 + 1]]);
      }
    }
  }

  /**
   * Where everything goes in the output picture.
   * Returns null until the first face is seen.
   */
  /**
   * @param {number} width
   * @param {number} height
   * @param {number} [padding=0]  space around the face outline, in eye-distances (the whole head must fit)
   */
  frame(width, height, padding = 0, headroom = 0) {
    if (!this.pose) return null;
    const { pose, slow, topo } = this;
    // Height of your face outline (in eye-distances), from your neutral face.
    if (this.extentVersion !== this.referenceVersion) {
      const src = this.reference ?? this.face;
      let top = Infinity;
      let bottom = -Infinity;
      for (const id of topo.faceOval) {
        top = Math.min(top, src[id * 3 + 1]);
        bottom = Math.max(bottom, src[id * 3 + 1]);
      }
      this.extent = { top, bottom };
      this.extentVersion = this.referenceVersion;
    }
    const { top, bottom } = this.extent;
    // Size: the whole head (face + padding) fills ~80% of the picture height; leaning in zooms a little.
    const ABOVE = 0.2 + headroom; // a little headroom (+ room for hair)
    const iedOut = Math.min(height * 0.2, (height * 0.8) / (bottom - top + 2 * padding + ABOVE)) * clamp(pose.ied / slow.ied, 0.85, 1.2);
    // Position: head centred (a touch low, for sprouts / box flaps), but quick moves still show before it re-centres.
    const drift = iedOut / pose.ied;
    const cx = width / 2 + clamp((pose.x - slow.x) * drift, -width * 0.2, width * 0.2);
    const cy = height * 0.5 + (ABOVE / 2) * iedOut - ((top + bottom) / 2) * iedOut + clamp((pose.y - slow.y) * drift, -height * 0.15, height * 0.15);
    const cos = Math.cos(pose.angle);
    const sin = Math.sin(pose.angle);

    // Face lost: relax every dot back to your neutral face as the avatar dozes off.
    const lost = performance.now() - this.lastSeen;
    const relax = this.reference ? clamp((lost - 400) / 800, 0, 1) : 0;
    if (relax > 0) for (let j = 0; j < this.face.length; j++) this.face[j] += (this.reference[j] - this.face[j]) * relax * 0.2;

    const shown = this.boosted(); // expressions amplified
    const pts = new Float32Array(this.n * 3);
    for (let i = 0; i < this.n; i++) {
      const x = shown[i * 3];
      const y = shown[i * 3 + 1];
      pts[i * 3] = cx + (x * cos - y * sin) * iedOut;
      pts[i * 3 + 1] = cy + (x * sin + y * cos) * iedOut;
      pts[i * 3 + 2] = shown[i * 3 + 2]; // depth, in eye distances
    }

    // A few handy measurements, all taken straight from the dots.
    const F = (id) => [this.face[id * 3], this.face[id * 3 + 1], this.face[id * 3 + 2]];
    // Nose tip: picked once from your neutral face (re-picking every frame can flip between
    // neighbouring dots and make anything that uses it jump).
    if (this.noseVersion !== this.referenceVersion) {
      const src = this.reference ?? this.face;
      let best = 0;
      for (let i = 1; i < this.n; i++) if (src[i * 3 + 2] < src[best * 3 + 2]) best = i;
      this.noseId = best;
      this.noseVersion = this.referenceVersion;
    }
    const nose = this.noseId;
    const refNoseX = this.reference ? this.reference[nose * 3] : 0;
    let mouthArea = 0;
    const inner = topo.lipsInner;
    for (let i = 0; i < inner.length; i++) {
      const p = F(inner[i]);
      const q = F(inner[(i + 1) % inner.length]);
      mouthArea += p[0] * q[1] - q[0] * p[1];
    }

    // Full 3D head pose (turn, nod, tilt) for anything 3D attached to the head (hair):
    // a matrix taking neutral-face space (eye distance = 1) straight to picture pixels (+ depth).
    let head3d = null;
    if (this.reference) {
      if (!this.stableIds) this.gains();
      const { R, cRef, cFace } = headRotation(this.reference, this.face, this.stableIds);
      // Picture = centre + iedOut · Roll · (R · (p − cRef) + cFace)
      const Rl = [[cos, -sin, 0], [sin, cos, 0], [0, 0, 1]];
      const N = Rl.map((row) => [0, 1, 2].map((c) => row[0] * R[0][c] + row[1] * R[1][c] + row[2] * R[2][c]));
      const A = N.map((row) => row.map((v) => v * iedOut));
      const RcRef = [0, 1, 2].map((r) => R[r][0] * cRef[0] + R[r][1] * cRef[1] + R[r][2] * cRef[2]);
      const off = [0, 1, 2].map((k) => cFace[k] - RcRef[k]);
      const t = [0, 1, 2].map((r) => Rl[r][0] * off[0] + Rl[r][1] * off[1] + Rl[r][2] * off[2]);
      head3d = { A, N, t: [cx + t[0] * iedOut, cy + t[1] * iedOut, t[2] * iedOut], scale: iedOut };
    }

    return {
      present: this.present,
      pts,
      head3d,
      n: this.n,
      ied: iedOut,
      center: [cx, cy],
      angle: pose.angle,
      right: [cos, sin],
      up: [sin, -cos],
      turn: clamp((F(nose)[0] - refNoseX) / 0.35, -1, 1), // + = face turned to screen right
      mouthOpen: clamp(Math.abs(mouthArea) / 2 / 0.25, 0, 1),
      noseTip: nose,
      reference: this.reference,
      referenceVersion: this.referenceVersion,
      calibrating: this.calibrating,
    };
  }
}
