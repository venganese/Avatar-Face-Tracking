// Hands: 21 dots per hand from MediaPipe Hand Landmarker (wrist, knuckles, every finger
// joint and tip). Like the face, the cartoon hand is drawn straight from the dots:
// each finger follows its joints, the palm is the shape between the knuckles and the wrist.
//
// Hands are placed with exactly the same mirror, scale and position as your face, so a hand
// next to your cheek shows up next to the avatar's cheek.

import { OneEuro } from './smoothing.js';

const TAU = Math.PI * 2;

// Dot numbers in MediaPipe's hand model.
const PALM = [0, 1, 5, 9, 13, 17];
const FINGERS = [
  [1, 2, 3, 4], // thumb
  [5, 6, 7, 8], // index
  [9, 10, 11, 12], // middle
  [13, 14, 15, 16], // ring
  [17, 18, 19, 20], // little
];
const SMOOTH = { minCutoff: 3, beta: 0.02, dCutoff: 2 }; // px/s units: steady when still, quick when waving
const KEEP_MS = 250; // keep a hand this long after it's last seen (covers skipped frames)

export class HandRig {
  constructor() {
    this.hands = new Map();
  }

  /** Feed a Hand Landmarker result (video pixels, mirrored like the face). */
  update(result, now, videoWidth, videoHeight, mirror) {
    const list = result?.landmarks ?? [];
    const used = new Set();
    list.forEach((lm, i) => {
      if (!lm || lm.length < 21) return;
      let key = result.handedness?.[i]?.[0]?.categoryName ?? `hand${i}`;
      if (used.has(key)) key = `${key}${i}`;
      used.add(key);
      let hand = this.hands.get(key);
      if (!hand) {
        hand = { filters: Array.from({ length: 63 }, () => new OneEuro(SMOOTH)), pts: new Float32Array(63), lastSeen: 0 };
        this.hands.set(key, hand);
      }
      for (let j = 0; j < 21; j++) {
        const x = mirror ? (1 - lm[j].x) * videoWidth : lm[j].x * videoWidth;
        const y = lm[j].y * videoHeight;
        const z = lm[j].z * videoWidth;
        hand.pts[j * 3] = hand.filters[j * 3].filter(x, now);
        hand.pts[j * 3 + 1] = hand.filters[j * 3 + 1].filter(y, now);
        hand.pts[j * 3 + 2] = hand.filters[j * 3 + 2].filter(z, now);
      }
      hand.lastSeen = performance.now();
    });
  }

  /** Hands seen recently, in video pixels. */
  visible() {
    const now = performance.now();
    const out = [];
    for (const [key, hand] of this.hands) {
      if (now - hand.lastSeen < KEEP_MS) out.push(hand.pts);
      else if (now - hand.lastSeen > 2000) this.hands.delete(key); // forget, so it re-smooths fresh
    }
    return out;
  }

  reset() {
    this.hands.clear();
  }
}

/**
 * Draw the hands in front of the avatar.
 * @param {Float32Array[]} hands  from HandRig.visible()
 * @param {object} map            frame.video from FaceRig.frame(): { ox, oy, k, cx, cy }
 */
export function drawHands(ctx, hands, map, st, { wireframe = false } = {}) {
  if (!map) return;
  for (const raw of hands) {
    const P = (j) => [map.cx + (raw[j * 3] - map.ox) * map.k, map.cy + (raw[j * 3 + 1] - map.oy) * map.k];
    const size = Math.hypot(P(9)[0] - P(0)[0], P(9)[1] - P(0)[1]); // wrist → middle knuckle
    if (!(size > 4)) continue;
    const finger = size * 0.26;
    const thumb = size * 0.3;
    const border = Math.max(2, size * 0.07);
    const palm = () => {
      ctx.beginPath();
      PALM.forEach((j, i) => (i ? ctx.lineTo(...P(j)) : ctx.moveTo(...P(j))));
      ctx.closePath();
    };
    const chain = (ids) => {
      ctx.beginPath();
      ctx.moveTo(...P(ids[0]));
      for (let i = 1; i < ids.length; i++) ctx.lineTo(...P(ids[i]));
    };
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Ink silhouette (everything a bit fatter), so the hand gets one clean outline.
    ctx.strokeStyle = ctx.fillStyle = st.ink;
    palm();
    ctx.lineWidth = finger + border * 2;
    ctx.fill();
    ctx.stroke();
    FINGERS.forEach((ids, f) => {
      chain(ids);
      ctx.lineWidth = (f === 0 ? thumb : finger) + border * 2;
      ctx.stroke();
    });

    // 2. Skin on top, lit from above like the face.
    const [wx, wy] = P(0);
    const [mx, my] = P(12);
    const g = ctx.createLinearGradient(mx, my, wx, wy);
    g.addColorStop(0, st.glow ? mix(st.skin, st.glow, 0.25) : st.skin);
    g.addColorStop(1, mix(st.skin, st.shadow, 0.25));
    ctx.strokeStyle = ctx.fillStyle = g;
    palm();
    ctx.lineWidth = finger;
    ctx.fill();
    ctx.stroke();
    FINGERS.forEach((ids, f) => {
      chain(ids);
      ctx.lineWidth = f === 0 ? thumb : finger;
      ctx.stroke();
    });

    // 3. Knuckle creases and the painted ring on the back of the hand.
    ctx.strokeStyle = mix(st.skin, st.shadow, 0.5);
    ctx.lineWidth = Math.max(1, size * 0.025);
    for (const ids of FINGERS.slice(1)) {
      const [ax, ay] = P(ids[1]);
      const [bx, by] = P(ids[0]);
      const dx = ax - bx;
      const dy = ay - by;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * finger * 0.28;
      const ny = (dx / len) * finger * 0.28;
      ctx.beginPath();
      ctx.moveTo(ax - nx, ay - ny);
      ctx.lineTo(ax + nx, ay + ny);
      ctx.stroke();
    }
    if (st.pattern) {
      let cx = 0;
      let cy = 0;
      for (const j of [0, 5, 9, 13, 17]) {
        cx += P(j)[0] / 5;
        cy += P(j)[1] / 5;
      }
      ctx.globalAlpha = st.patternOpacity;
      ctx.strokeStyle = ctx.fillStyle = st.pattern;
      ctx.lineWidth = Math.max(1, size * 0.03);
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.14, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.04, 0, TAU);
      ctx.fill();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * TAU;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * size * 0.23, cy + Math.sin(a) * size * 0.23, size * 0.022, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    if (wireframe) {
      ctx.fillStyle = '#7dffb6';
      for (let j = 0; j < 21; j++) {
        const [x, y] = P(j);
        ctx.fillRect(x - 2, y - 2, 4, 4);
      }
    }
    ctx.restore();
  }
}

function mix(a, b, k) {
  const c = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [c(a), c(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(',')})`;
}
