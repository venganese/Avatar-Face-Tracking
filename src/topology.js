// Turns MediaPipe's connection lists (pairs of dot indices) into shapes we can draw:
// the mesh triangles, and the outlines of the face, eyes, irises, brows and lips.
// Nothing here hard-codes a dot number; it all comes from the model's own lists.

/** Group edges into connected chains. Each chain is { ids, closed }. */
export function chains(edges = []) {
  const adj = new Map();
  const link = (a, b) => {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.get(a).includes(b)) adj.get(a).push(b);
  };
  for (const { start, end } of edges) {
    link(start, end);
    link(end, start);
  }
  const seen = new Set();
  const out = [];
  // Open chains first (start at an end), then closed loops.
  const starts = [...adj.keys()].sort((a, b) => adj.get(a).length - adj.get(b).length);
  for (const s of starts) {
    if (seen.has(s)) continue;
    const ids = [s];
    seen.add(s);
    let prev = -1;
    let cur = s;
    for (;;) {
      const next = adj.get(cur).find((n) => n !== prev && !seen.has(n));
      if (next === undefined) break;
      ids.push(next);
      seen.add(next);
      prev = cur;
      cur = next;
    }
    const closed = ids.length > 2 && adj.get(cur).includes(s) && adj.get(s).length === 2;
    out.push({ ids, closed });
  }
  return out;
}

/** Every 3-cycle of the tessellation's edges is one mesh triangle. */
export function trianglesFromEdges(edges = []) {
  const adj = new Map();
  for (const { start, end } of edges) {
    if (!adj.has(start)) adj.set(start, new Set());
    if (!adj.has(end)) adj.set(end, new Set());
    adj.get(start).add(end);
    adj.get(end).add(start);
  }
  const tris = [];
  for (const [a, na] of adj) {
    for (const b of na) {
      if (b <= a) continue;
      for (const c of adj.get(b)) {
        if (c <= b || !na.has(c)) continue;
        tris.push(a, b, c);
      }
    }
  }
  return Uint16Array.from(tris);
}

const unique = (edges = []) => [...new Set(edges.flatMap((e) => [e.start, e.end]))];

/**
 * @param {object} c  connection lists: tesselation, faceOval, lips, leftEye, rightEye,
 *                    leftEyebrow, rightEyebrow, leftIris, rightIris ([{start, end}])
 */
export function buildTopology(c) {
  const lipLoops = chains(c.lips)
    .filter((ch) => ch.closed)
    .sort((a, b) => b.ids.length - a.ids.length)
    .slice(0, 2)
    .map((ch) => ch.ids);
  const firstLoop = (edges) => chains(edges).sort((a, b) => b.ids.length - a.ids.length)[0]?.ids ?? [];
  const triangles = trianglesFromEdges(c.tesselation);
  const pointCount = Math.max(...unique(c.tesselation), ...unique(c.leftIris), ...unique(c.rightIris)) + 1;
  return {
    pointCount,
    triangles,
    faceOval: firstLoop(c.faceOval),
    eyes: [firstLoop(c.leftEye), firstLoop(c.rightEye)],
    irises: [unique(c.leftIris), unique(c.rightIris)],
    browChains: [chains(c.leftEyebrow), chains(c.rightEyebrow)],
    lipLoops,
    // Filled in by finalize(), once we have a neutral face to look at:
    brows: [[], []],
    lipsOuter: lipLoops[0] ?? [],
    lipsInner: lipLoops[1] ?? [],
    eyeArcs: [null, null],
    lipArcs: null,
  };
}

function area(ids, P) {
  let a = 0;
  for (let i = 0; i < ids.length; i++) {
    const p = P(ids[i]);
    const q = P(ids[(i + 1) % ids.length]);
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

/** Split a closed loop at its leftmost and rightmost dots into { upper, lower } arcs. */
function splitArcs(ids, P) {
  if (ids.length < 4) return null;
  let li = 0;
  let ri = 0;
  ids.forEach((id, i) => {
    if (P(id)[0] < P(ids[li])[0]) li = i;
    if (P(id)[0] > P(ids[ri])[0]) ri = i;
  });
  const walk = (from, to) => {
    const out = [];
    for (let i = from; ; i = (i + 1) % ids.length) {
      out.push(ids[i]);
      if (i === to) break;
    }
    return out;
  };
  const a = walk(li, ri);
  const b = walk(ri, li).reverse(); // both run left → right
  const meanY = (arc) => arc.reduce((s, id) => s + P(id)[1], 0) / arc.length;
  return meanY(a) < meanY(b) ? { upper: a, lower: b } : { upper: b, lower: a };
}

/** Join a brow's chains into one outline (MediaPipe gives the top and bottom edges separately). */
function browOutline(browChains, P) {
  if (!browChains.length) return [];
  if (browChains.length === 1) return browChains[0].ids;
  const [A, B] = [browChains[0].ids, browChains[1].ids];
  const d = (i, j) => Math.hypot(P(i)[0] - P(j)[0], P(i)[1] - P(j)[1]);
  const tail = A[A.length - 1];
  return d(tail, B[0]) < d(tail, B[B.length - 1]) ? [...A, ...B] : [...A, ...[...B].reverse()];
}

/**
 * Work out which lip loop is inner/outer, and the upper/lower arcs of eyes and lips,
 * from a face in upright "face space" (x right, y down). P(id) → [x, y].
 */
export function finalize(topo, P) {
  if (topo.lipLoops.length === 2) {
    const [a, b] = topo.lipLoops;
    [topo.lipsOuter, topo.lipsInner] = area(a, P) >= area(b, P) ? [a, b] : [b, a];
  }
  topo.lipArcs = splitArcs(topo.lipsInner, P);
  topo.eyeArcs = topo.eyes.map((ids) => splitArcs(ids, P));
  topo.brows = topo.browChains.map((ch) => browOutline(ch, P));
  return topo;
}

/**
 * A "skirt": two rings of extra mesh points just outside the face outline.
 * The face model's outline stops at the jawline, but a double chin or the shadow under the jaw
 * sits on or below that line. The skirt lets the real (camera) shading reach there.
 */
export function addSkirt(topo, scales = [0.05, 0.1]) {  // stays inside every head silhouette
  const oval = topo.faceOval;
  const m = oval.length;
  const base = topo.pointCount;
  const rings = scales.map((_, r) => oval.map((__, k) => base + r * m + k));
  const tris = Array.from(topo.triangles);
  let inner = oval;
  for (const ring of rings) {
    for (let k = 0; k < m; k++) {
      const a = inner[k];
      const b = inner[(k + 1) % m];
      tris.push(a, b, ring[(k + 1) % m], a, ring[(k + 1) % m], ring[k]);
    }
    inner = ring;
  }
  topo.skirt = { rings, scales };
  topo.meshTriangles = Uint16Array.from(tris);
  topo.meshCount = base + rings.length * m;
  return topo;
}

/**
 * Add the skirt points to a flat array of per-dot values (stride 2 or 3).
 * x, y are pushed outward from the face-outline centre; any further values (depth) copy the
 * outline dot's. Pass `fill` (a number, or (ring, k, outlineId) => number) to set them instead.
 */
export function extendWithSkirt(values, stride, topo, fill) {
  const { rings, scales } = topo.skirt;
  const oval = topo.faceOval;
  const out = new Float32Array(topo.meshCount * stride);
  out.set(values.subarray ? values.subarray(0, topo.pointCount * stride) : values.slice(0, topo.pointCount * stride));
  let cx = 0;
  let cy = 0;
  for (const id of oval) {
    cx += values[id * stride] / oval.length;
    cy += values[id * stride + 1] / oval.length;
  }
  rings.forEach((ring, r) => {
    ring.forEach((target, k) => {
      const src = oval[k];
      if (fill !== undefined) {
        const v = typeof fill === 'function' ? fill(r, k, src) : fill;
        for (let j = 0; j < stride; j++) out[target * stride + j] = v;
        return;
      }
      const s = 1 + scales[r];
      out[target * stride] = cx + (values[src * stride] - cx) * s;
      out[target * stride + 1] = cy + (values[src * stride + 1] - cy) * s;
      for (let j = 2; j < stride; j++) out[target * stride + j] = values[src * stride + j];
    });
  });
  return out;
}
