// One Euro filter: smooth when you're still, responsive when you move fast.
// https://gery.casiez.net/1euro/

class LowPass {
  constructor() {
    this.y = null;
  }
  filter(x, a) {
    this.y = this.y === null ? x : a * x + (1 - a) * this.y;
    return this.y;
  }
}

const alpha = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

export class OneEuro {
  /**
   * @param {object} o
   * @param {number} o.minCutoff  Hz. Smoothing when still: lower = smoother but laggier.
   * @param {number} o.beta       How fast the filter opens up when you move (in the value's units per second).
   * @param {number} o.dCutoff    Hz. Smoothing of the speed estimate.
   */
  constructor({ minCutoff = 1.5, beta = 0.3, dCutoff = 1 } = {}) {
    this.set({ minCutoff, beta, dCutoff });
    this.x = new LowPass();
    this.dx = new LowPass();
    this.tPrev = null;
  }
  set({ minCutoff, beta, dCutoff }) {
    if (minCutoff !== undefined) this.minCutoff = minCutoff;
    if (beta !== undefined) this.beta = beta;
    if (dCutoff !== undefined) this.dCutoff = dCutoff;
  }
  /** Smoothed speed (units per second). */
  get speed() {
    return this.dx.y ?? 0;
  }
  filter(value, nowMs) {
    if (this.tPrev === null) {
      this.tPrev = nowMs;
      this.dx.filter(0, 1);
      return this.x.filter(value, 1);
    }
    const dt = Math.max((nowMs - this.tPrev) / 1000, 1e-3);
    this.tPrev = nowMs;
    const derivative = (value - this.x.y) / dt;
    const smoothedDerivative = this.dx.filter(derivative, alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(smoothedDerivative);
    return this.x.filter(value, alpha(cutoff, dt));
  }
}
