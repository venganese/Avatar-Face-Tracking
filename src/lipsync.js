// Lip sync = your lips. The mouth is drawn from the lip dots themselves:
// the opening is exactly your inner-lip outline, so it opens, rounds, stretches,
// purses and closes exactly when yours does. Nothing is guessed from sound or scores.
//
// Inside the opening you see your real mouth (teeth, tongue) through a cartoon filter (real-mouth.js).
// If that isn't available (turned off, face lost) we draw a cartoon tongue and two rows of teeth that hug
// your upper and lower inner lip instead, so teeth still show exactly when your lips part.

function path(ctx, ids, pts, closed = true) {
  ctx.beginPath();
  ids.forEach((id, i) => {
    const x = pts[id * 3];
    const y = pts[id * 3 + 1];
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  if (closed) ctx.closePath();
}

const at = (pts, id) => [pts[id * 3], pts[id * 3 + 1]];
const mid = (pts, ids) => at(pts, ids[Math.floor(ids.length / 2)]);

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} f      frame from FaceRig.frame()
 * @param {object} topo   topology (lipsInner, lipsOuter, lipArcs)
 * @param {object} style  skin colours: ink, mouth, tongue, teeth, lipLine
 * @param {object} [real] { mouth: RealMouth, now } to show your real mouth through the opening
 */
export function drawMouth(ctx, f, topo, style, real = null) {
  const { pts, ied } = f;
  const inner = topo.lipsInner;
  if (!inner.length) return;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Outer lip line (lip colour itself is painted on the mesh).
  if (style.lipLine && topo.lipsOuter.length) {
    path(ctx, topo.lipsOuter, pts);
    ctx.strokeStyle = style.lipLine;
    ctx.lineWidth = ied * 0.022;
    ctx.stroke();
  }

  // The opening.
  path(ctx, inner, pts);
  ctx.fillStyle = style.mouth;
  ctx.fill();

  const arcs = topo.lipArcs;
  let shown = false;
  if (real?.mouth) {
    ctx.save();
    path(ctx, inner, pts);
    ctx.clip();
    shown = real.mouth.draw(ctx, f, real.now);
    ctx.restore();
  }
  if (!shown && arcs && f.mouthOpen > 0.005) {
    ctx.save();
    path(ctx, inner, pts);
    ctx.clip();

    const up = mid(pts, arcs.upper);
    const low = mid(pts, arcs.lower);
    const left = at(pts, arcs.upper[0]);
    const right = at(pts, arcs.upper[arcs.upper.length - 1]);
    const width = Math.hypot(right[0] - left[0], right[1] - left[1]);
    const gap = Math.hypot(low[0] - up[0], low[1] - up[1]);

    // Tongue, resting on the lower lip.
    ctx.beginPath();
    ctx.ellipse(low[0] - f.up[0] * gap * 0.12, low[1] - f.up[1] * gap * 0.12, width * 0.3, Math.max(gap * 0.4, ied * 0.05), f.angle, 0, Math.PI * 2);
    ctx.fillStyle = style.tongue;
    ctx.fill();

    // Teeth: a fat white stroke along each inner lip, clipped to the opening.
    ctx.strokeStyle = style.teeth;
    path(ctx, arcs.upper, pts, false);
    ctx.lineWidth = ied * 0.17;
    ctx.stroke();
    path(ctx, arcs.lower, pts, false);
    ctx.lineWidth = ied * 0.1;
    ctx.stroke();
    ctx.restore();
  }

  // The mouth line: when your lips touch this is all you see.
  path(ctx, inner, pts);
  ctx.strokeStyle = style.ink;
  ctx.lineWidth = ied * style.mouthLine;
  ctx.stroke();
  ctx.restore();
}
