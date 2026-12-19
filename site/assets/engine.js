/* The shipped 1D-CNN and the firmware's alarm rule, ported to JavaScript
   (SmartHelmet/ml_crash_detector.cpp and state_machine.cpp).
   Weights and recordings come from tools/build_site_data.py. */
const H = window.HELMET, FW = H.firmware, M = H.model;
const flat = (a) => Float64Array.from(a.flat(Infinity));
const W1 = flat(M.conv1_w), B1 = flat(M.conv1_b);   // [16][3][6]
const W2 = flat(M.conv2_w), B2 = flat(M.conv2_b);   // [32][3][16]
const D1 = flat(M.dense1_w), DB1 = flat(M.dense1_b); // [16][32]
const D2 = flat(M.dense2_w[0]), DB2 = M.dense2_b[0];
const WIN = FW.window;
export const HZ = 1000 / FW.sample_ms;
export const CANCEL = Math.round(FW.cancel_ms / FW.sample_ms);
const GUARD = Math.round(500 / FW.sample_ms);

function conv(x, len, cin, w, b, cout) {
  const n = len - 2, y = new Float64Array(n * cout);
  for (let t = 0; t < n; t++) for (let o = 0; o < cout; o++) {
    let s = b[o];
    for (let k = 0; k < 3; k++) {
      const xi = (t + k) * cin, wi = (o * 3 + k) * cin;
      for (let c = 0; c < cin; c++) s += x[xi + c] * w[wi + c];
    }
    y[t * cout + o] = s > 0 ? s : 0;
  }
  return y;
}

export function predict(win) { // WIN samples of [ax,ay,az,gx,gy,gz] in model units
  const x = new Float64Array(WIN * 6);
  for (let t = 0; t < WIN; t++) for (let f = 0; f < 6; f++) x[t * 6 + f] = (win[t][f] - FW.mean[f]) / FW.scale[f];
  const h1 = conv(x, WIN, 6, W1, B1, 16);                  // 98 x 16
  const pl = (WIN - 2) >> 1, p = new Float64Array(pl * 16); // max-pool 2 -> 49 x 16
  for (let i = 0; i < pl; i++) for (let c = 0; c < 16; c++) p[i * 16 + c] = Math.max(h1[2 * i * 16 + c], h1[(2 * i + 1) * 16 + c]);
  const h2 = conv(p, pl, 16, W2, B2, 32), n2 = pl - 2;      // 47 x 32
  const g = new Float64Array(32);
  for (let t = 0; t < n2; t++) for (let c = 0; c < 32; c++) g[c] += h2[t * 32 + c] / n2;
  let z = DB2;
  for (let o = 0; o < 16; o++) {
    let s = DB1[o];
    for (let c = 0; c < 32; c++) s += D1[o * 32 + c] * g[c];
    z += D2[o] * (s > 0 ? s : 0);
  }
  return 1 / (1 + Math.exp(-z));
}

export const magG = (s) => Math.hypot(s[0], s[1], s[2]) / FW.accel_units;

// One sample at a time. `x` may keep growing while the engine runs (live mode).
export class Engine {
  constructor(x) {
    Object.assign(this, { x, i: 0, mode: "monitor", buf: [], since: 0, hits: 0, guardUntil: 0, pendStart: -1, cancel: false, spans: [], alarms: [] });
  }
  step() {
    const i = this.i, s = this.x[i];
    if (this.mode === "pending") {
      const span = this.spans.at(-1);
      span.to = i;
      if (this.cancel) this.finish("cancelled");
      else if (i - this.pendStart >= CANCEL) this.finish("confirmed");
    } else if (i >= this.guardUntil) {
      this.buf.push(s);
      if (this.buf.length > WIN) this.buf.shift();
      if (this.buf.length === WIN && ++this.since >= FW.stride) {
        this.since = 0;
        const p = predict(this.buf), mags = this.buf.map(magG);
        const mean = mags.reduce((a, b) => a + b, 0) / WIN;
        const impact = Math.max(...mags.map((m) => Math.abs(m - mean)));
        this.hits = p >= FW.p_threshold && impact >= FW.impact_gate_g ? this.hits + 1 : 0;
        if (this.hits >= FW.hits) {
          this.mode = "pending"; this.pendStart = i; this.cancel = false;
          this.buf = []; this.since = 0; this.hits = 0;
          this.spans.push({ from: i, to: i, outcome: "pending", peak: Math.max(...mags) });
          this.alarms.push(+(i / HZ).toFixed(2));
        }
      }
    }
    this.i++;
  }
  finish(outcome) {
    this.spans.at(-1).outcome = outcome;
    this.mode = "monitor"; this.cancel = false; this.guardUntil = this.i + 1 + GUARD;
    this.buf = []; this.since = 0; this.hits = 0;
  }
  get left() { return Math.max(0, (CANCEL - (this.i - this.pendStart)) / HZ); }
}

// Replays every recording with nobody pressing the button, to compare with results/evaluation.json.
window.helmetCheck = () => H.recordings.map((r) => {
  const e = new Engine(r.x);
  while (e.i < r.x.length) e.step();
  return { name: r.name, page: e.alarms, evaluation: H.results.deployed_alarms[r.name] };
});
