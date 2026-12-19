import { Engine, HZ, magG } from "./engine.js?v=5";

const H = window.HELMET, R = H.results, root = document.documentElement;
const $ = (id) => document.getElementById(id);
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const css = (n) => getComputedStyle(root).getPropertyValue(n).trim();
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ---------- what the helmet goes through ---------- */
const takes = {
  hard: H.recordings.filter((r) => r.label === "accident"),
  soft: H.recordings.filter((r) => r.label === "normal"),
};
const turn = { hard: 0, soft: 0 };
let mode = "hard", eng, carry = 0, happy = 0, sent = 0, helmet = null;
const drag = { on: false, x: 0, y: 0, px: 0, py: 0, sx: 0, sy: 0, vx: 0, vy: 0 };

function start(next, again) {
  if (next !== "live" && again && next === mode) turn[next] = (turn[next] + 1) % takes[next].length;
  mode = next; carry = 0; happy = sent = 0;
  const rec = mode === "live" ? null : takes[mode][turn[mode]];
  eng = new Engine(rec ? rec.x : []);
  document.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === mode));
  $("which").textContent = rec
    ? `Real recording ${turn[mode] + 1} of ${takes[mode].length}, ${Math.round(rec.x.length / HZ)} seconds. The helmet's own network is deciding.`
    : "Grab the helmet and shake it hard. Your pointer stands in for the motion sensor.";
  if (reduced && rec) step(5 * HZ);
}

// In live mode: quiet sensor noise from a real recording, plus the drag.
function liveSample(i) {
  const s = takes.soft[0].x[40 + i % 60].slice();
  drag.sx += (drag.x - drag.sx) * 0.5; drag.sy += (drag.y - drag.sy) * 0.5;
  const vx = (drag.sx - drag.px) * HZ, vy = (drag.sy - drag.py) * HZ;
  drag.px = drag.sx; drag.py = drag.sy;
  const raw = (dv) => dv * HZ * 0.0008 / 9.81 * 0.5; // a pixel counts as 0.8 mm
  s[0] = clamp(s[0] + raw(vx - drag.vx), -2, 2);
  s[1] = clamp(s[1] - raw(vy - drag.vy), -2, 2);
  s[2] = clamp(s[2] + raw(vx - drag.vx) * 0.4, -2, 2);
  s[5] = clamp(s[5] + vx * 0.3, -250, 250);
  s[4] = clamp(s[4] + vy * 0.3, -250, 250);
  s[3] = clamp(s[3] - vx * 0.12, -250, 250);
  drag.vx = vx; drag.vy = vy;
  return s;
}

function step(n) {
  for (let k = 0; k < n; k++) {
    if (mode === "live") eng.x.push(liveSample(eng.i));
    if (eng.i >= eng.x.length) { start(mode, true); return; }
    const was = eng.mode;
    eng.step();
    helmet?.feel(eng.x[eng.i - 1]);
    if (was === "pending" && eng.mode === "monitor") {
      if (eng.spans.at(-1).outcome === "confirmed") sent = eng.i + 3.5 * HZ; else happy = eng.i + 3 * HZ;
    }
  }
}

/* ---------- the visor: a grid of lights ---------- */
const GW = 92, GH = 28, DOT = 14;
const low = document.createElement("canvas"); low.width = GW; low.height = GH;
const lx = low.getContext("2d", { willReadFrequently: true });
const screen = document.createElement("canvas"); screen.width = GW * DOT; screen.height = GH * DOT;
const sx = screen.getContext("2d");
const face = { x: 0, y: 0, blink: 0, next: 2 };

function text(s, size, width) {
  lx.font = `900 ${size}px Anybody, sans-serif`; lx.textAlign = "center"; lx.textBaseline = "middle";
  lx.save(); lx.translate(GW / 2, GH / 2 + 1);
  const w = lx.measureText(s).width;
  if (width && w > width) lx.scale(width / w, 1);
  lx.fillText(s, 0, 0); lx.restore();
}
function visor(shake) {
  lx.clearRect(0, 0, GW, GH); lx.fillStyle = lx.strokeStyle = "#fff";
  let col = "#d9f536";
  if (eng.mode === "pending") {
    col = eng.left <= 3 ? "#ff3b1f" : "#ffb02e";
    text(String(Math.ceil(eng.left)), 32);
    const f = eng.left / 10 * 25; // the bars beside the number run out with the time
    lx.fillRect(4, 13, f, 4); lx.fillRect(GW - 4 - f, 13, f, 4);
  } else if (eng.i < sent) {
    col = "#ff3b1f"; text("HELP", 25, 66);
  } else {
    const ex = face.x * 5, ey = face.y * 3;
    for (const s of [-1, 1]) {
      const x = GW / 2 + s * 15 + ex, y = GH / 2 + ey;
      lx.beginPath();
      if (eng.i < happy) { lx.lineWidth = 3.4; lx.arc(x, y + 5, 6.5, Math.PI * 1.1, Math.PI * 1.9); lx.stroke(); }
      else if (shake > 1.2) { lx.lineWidth = 3.2; lx.moveTo(x + s * 5, y - 6); lx.lineTo(x - s * 5, y); lx.lineTo(x + s * 5, y + 6); lx.stroke(); }
      else { lx.ellipse(x, y, 5.2, Math.max(1, 8.5 * (1 - face.blink)), 0, 0, 7); lx.fill(); }
    }
  }
  const d = lx.getImageData(0, 0, GW, GH).data;
  sx.fillStyle = "#000"; sx.fillRect(0, 0, screen.width, screen.height);
  sx.fillStyle = col;
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const a = d[(j * GW + i) * 4 + 3] / 255;
    if (a < 0.2) continue;
    sx.globalAlpha = a; sx.beginPath(); sx.arc((i + 0.5) * DOT, (j + 0.5) * DOT, DOT * 0.41, 0, 7); sx.fill();
  }
  sx.globalAlpha = 1;
}

/* ---------- the road whose bumps are the sensor ---------- */
const road = $("bumps"), rx = road.getContext("2d"), rider = $("rider");
let C = {};
const colours = () => { C = Object.fromEntries(["asphalt", "orange", "line"].map((n) => [n, css("--" + n)])); };
function bumps() {
  const dpr = Math.min(devicePixelRatio || 1, 2), w = road.clientWidth, h = road.clientHeight;
  if (road.width !== Math.round(w * dpr) || road.height !== Math.round(h * dpr)) { road.width = Math.round(w * dpr); road.height = Math.round(h * dpr); }
  rx.setTransform(dpr, 0, 0, dpr, 0, 0); rx.clearRect(0, 0, w, h);
  const px = w < 700 ? 2 : 3.2, here = Math.round(w * (w < 700 ? 0.62 : 0.46)), base = h * 0.62, k = h * (w < 700 ? 0.07 : 0.095);
  const at = (i) => { // a light smoothing, so the surface reads as a road
    let s = 0, n = 0;
    for (let j = i - 1; j <= i + 1; j++) if (j >= 0 && j < eng.i) { s += magG(eng.x[j]); n++; }
    return n ? base - clamp(s / n - 1, -1, 5.5) * k : base;
  };
  const first = eng.i - Math.ceil(here / px) - 2, end = at(eng.i - 1), surface = new Path2D();
  surface.moveTo(-10, h);
  for (let i = first; i < eng.i; i++) surface.lineTo(here - (eng.i - i) * px, at(i));
  surface.bezierCurveTo(here + 40, end, here + 60, base, here + 120, base);
  surface.lineTo(w + 10, base); surface.lineTo(w + 10, h); surface.closePath();
  rx.fillStyle = C.asphalt; rx.fill(surface);
  rx.save(); rx.clip(surface);
  for (const s of eng.spans) { // the ten seconds, painted on the road
    const a = here - (eng.i - s.from) * px, b = here - (eng.i - s.to) * px;
    if (b > 0) { rx.fillStyle = C.orange; rx.fillRect(a, 0, b - a, h); }
  }
  rx.restore();
  rx.fillStyle = C.line;
  const dash = 46, gap = 44, o = (eng.i * px) % (dash + gap);
  for (let x = -o; x < w; x += dash + gap) { rx.beginPath(); rx.roundRect(x, h * 0.8, dash, 7, 3); rx.fill(); }
  // the bike sits on the two points under its wheels
  const rw = rider.clientWidth, span = rw * 0.59;
  const y0 = at(eng.i - Math.round(span / px)), tilt = clamp(Math.atan2(end - y0, span), -0.45, 0.45);
  rider.style.transform = `translate(${here - rw * 0.79}px, ${(y0 + end) / 2 - rw * 0.75}px) rotate(${tilt}rad)`;
}

/* ---------- words ---------- */
const stateEl = $("state"), box = $("answer"), fine = $("fine");
let said = "";
function words() {
  let s = "monitor", t = mode === "live" ? "Give it a shake" : "All quiet";
  if (eng.mode === "pending") { s = "pending"; t = "Crash? Are you OK?"; }
  else if (eng.i < sent) { s = "sent"; t = `Alert sent: a ${eng.spans.at(-1).peak.toFixed(1)} g hit`; }
  else if (eng.i < happy) { s = "ok"; t = "Good. Logged as a false alarm"; }
  if (t === said) return;
  said = t; stateEl.textContent = t; box.dataset.s = s; fine.disabled = s !== "pending";
  helmet?.setAlarm(s === "pending");
}
fine.addEventListener("click", () => {
  if (eng.mode !== "pending") return;
  eng.cancel = true; helmet?.press();
  if (reduced) { step(1); still(); }
});
document.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => { start(b.dataset.mode, true); if (reduced) still(); }));

/* ---------- loop ---------- */
let last = performance.now(), frame = 0, heroOn = true;
function still() { visor(0); bumps(); words(); helmet?.render(0, true); }
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!heroOn || document.hidden) return;
  carry += dt * HZ; const n = Math.floor(carry); carry -= n; step(n);
  let shake = 0;
  for (let i = Math.max(0, eng.i - 12); i < eng.i; i++) shake = Math.max(shake, Math.abs(magG(eng.x[i]) - 1));
  face.next -= dt; if (face.next < 0) face.next = 2 + Math.random() * 3;
  face.blink += ((face.next < 0.13 ? 1 : 0) - face.blink) * 0.5;
  const lights = frame++ % 2 === 0;
  if (lights) visor(shake);
  bumps(); words(); helmet?.render(now / 1000, lights);
}

const stage = $("stage");
addEventListener("pointermove", (e) => {
  const b = stage.getBoundingClientRect();
  face.x = clamp((e.clientX - b.left - b.width / 2) / innerWidth * 2, -1, 1);
  face.y = clamp((e.clientY - b.top - b.height / 2) / innerHeight * 2, -1, 1);
  helmet?.look(face.x, face.y);
  if (drag.on) { drag.x = e.clientX; drag.y = e.clientY; }
}, { passive: true });
stage.addEventListener("pointerdown", (e) => {
  if (reduced) return;
  if (mode !== "live") start("live");
  drag.on = true; drag.x = drag.px = drag.sx = e.clientX; drag.y = drag.py = drag.sy = e.clientY; drag.vx = drag.vy = 0;
  stage.setPointerCapture(e.pointerId); stage.classList.add("held");
});
for (const ev of ["pointerup", "pointercancel"]) stage.addEventListener(ev, () => { drag.on = false; stage.classList.remove("held"); });

/* ---------- day and night ---------- */
function theme(t, save) {
  root.dataset.theme = t;
  if (save) try { localStorage.setItem("helmet-theme", t); } catch {}
  $("theme").setAttribute("aria-label", t === "dark" ? "Switch to day" : "Switch to night");
  colours(); helmet?.setNight(t === "dark");
  if (reduced && eng) still();
}
$("theme").addEventListener("click", () => theme(root.dataset.theme === "dark" ? "light" : "dark", true));

/* ---------- results ---------- */
const TRI = '<svg viewBox="0 0 60 54"><path d="M30 5 56 49H4Z" fill="#fff" stroke="var(--orange)" stroke-width="8" stroke-linejoin="round"/><path d="M30 19v15" stroke="#201d29" stroke-width="6" stroke-linecap="round"/><circle cx="30" cy="42" r="3.4" fill="#201d29"/></svg>';
function triangles(v, where, label) {
  let h = "";
  for (let k = v; k > 0.02; k--) h += `<span style="--f:${Math.min(1, k)}">${TRI}</span>`;
  $(where).innerHTML = h; $(label).textContent = `${v.toFixed(1)} a minute`;
}
triangles(R.replay_threshold.false_alarms_per_min, "tri-rule", "n-rule");
triangles(R.replay_ml.false_alarms_per_min, "tri-net", "n-net");
const wait = R.latency.pending_to_dashboard_ms;
$("ms").textContent = Math.round(wait.median);
$("slow").textContent = Math.round(wait.max);

const acc = R.grouped.balanced_acc_mean * 100, deg = (v) => -210 + v * 2.4; // 0 to 100 over 240 degrees
const P = (v, r) => `${200 + Math.cos(deg(v) * Math.PI / 180) * r} ${190 + Math.sin(deg(v) * Math.PI / 180) * r}`;
const arc = (a, b, r) => `M${P(a, r)}A${r} ${r} 0 ${b - a > 75 ? 1 : 0} 1 ${P(b, r)}`;
let dial = `<path d="${arc(0, 100, 150)}" class="d-back"/><path d="${arc(R.grouped.balanced_acc_min * 100, R.grouped.balanced_acc_max * 100, 150)}" class="d-range"/>`;
for (let v = 0; v <= 100; v += 5) dial += `<path d="M${P(v, v % 20 ? 122 : 114)}L${P(v, 130)}" class="d-tick"/>`;
for (let v = 0; v <= 100; v += 20) { const [x, y] = P(v, 94).split(" "); dial += `<text x="${x}" y="${+y + 6}" class="d-num">${v}</text>`; }
dial += `<g id="needle" style="transform:rotate(${deg(0)}deg)"><path d="M186 183 318 190 186 197Z"/></g><circle cx="200" cy="190" r="17" class="d-hub"/><text x="200" y="305" class="d-big">${acc.toFixed(1)}%</text>`;
$("dial").innerHTML = dial;
new IntersectionObserver((e, o) => {
  if (!e[0].isIntersecting) return;
  $("needle").style.transform = `rotate(${deg(acc)}deg)`; o.disconnect();
}, { threshold: 0.5 }).observe($("dial").ownerSVGElement);

$("send").addEventListener("click", () => {
  const dot = $("wire").firstElementChild, wide = $("wire").clientWidth - 34;
  dot.getAnimations().forEach((a) => a.cancel());
  dot.animate([{ transform: "translateX(0)" }, { transform: `translateX(${wide}px)` }], { duration: wait.median, fill: "forwards" })
    .finished.then(() => dot.animate([{ scale: 1 }, { scale: 1.7 }, { scale: 1 }], 300)).catch(() => {});
});
$("copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("cmd").textContent); $("copy").textContent = "Copied"; }
  catch { getSelection().selectAllChildren($("cmd")); $("copy").textContent = "Selected"; }
  setTimeout(() => ($("copy").textContent = "Copy"), 1600);
});

/* ---------- the road down the page ---------- */
const trip = $("trip"), map = $("road");
const BIKE = `<g id="bike"><path class="beam" d="M0-44-74-290 74-290Z"/>
<ellipse cx="0" cy="-46" rx="7" ry="16" fill="var(--tyre)"/><ellipse cx="0" cy="40" rx="8" ry="15" fill="var(--tyre)"/>
<path d="M-10-34Q0-48 10-34C14-14 11 14 6 42H-6C-11 14-14-14-10-34Z" fill="var(--bike)"/><ellipse cx="0" cy="-36" rx="6" ry="4" fill="#fff"/>
<path d="M-30-14Q0-34 30-14" stroke="var(--tyre)" stroke-width="6" fill="none" stroke-linecap="round"/>
<path d="M-27-13C-29 4-18 22 0 22S29 4 27-13" fill="none" stroke="var(--suit)" stroke-width="10" stroke-linecap="round"/>
<ellipse cx="0" cy="20" rx="18" ry="13" fill="var(--suit)"/><path d="M-16 24Q0 33 16 24" stroke="var(--glow)" stroke-width="5" fill="none"/>
<ellipse cx="0" cy="7" rx="13" ry="14" fill="#ff5a1f"/><path d="M-4-5V20H4V-5Z" fill="#fff"/><path d="M-11 0Q0-11 11 0L8 5H-8Z" fill="var(--tyre)"/></g>`;
let table = [], pos = 0, scale = 1;
function layRoad() {
  const w = trip.clientWidth, h = trip.offsetHeight, o = trip.getBoundingClientRect(), small = w < 800;
  const pts = [...trip.querySelectorAll(".rd")].map((e) => { const b = e.getBoundingClientRect(); return [b.left - o.left, b.top - o.top]; }).sort((a, b) => a[1] - b[1]);
  pts[0][1] = -60; pts.at(-1)[1] = h + 4;
  let d = `M${pts[0]}`;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], m = (by - ay) * 0.5;
    d += `C${ax} ${ay + m} ${bx} ${by - m} ${bx} ${by}`;
  }
  const W = small ? 46 : 112;
  scale = small ? 0.62 : 1.15;
  map.setAttribute("viewBox", `0 0 ${w} ${h}`); map.style.height = h + "px";
  map.innerHTML = `<path d="${d}" stroke="var(--line)" stroke-width="${W + 16}"/><path d="${d}" stroke="var(--kerb)" stroke-width="${W + 16}" stroke-dasharray="26 26"/><path d="${d}" stroke="var(--asphalt)" stroke-width="${W}"/><path id="mid" d="${d}" stroke="var(--line)" stroke-width="${small ? 4 : 6}" stroke-dasharray="34 32"/>${BIKE}`;
  const line = $("mid"), len = line.getTotalLength();
  table = [];
  for (let s = 0; s <= len; s += 12) { const p = line.getPointAtLength(s); table.push([p.x, p.y]); }
  ride(true);
}
function ride(now) {
  if (table.length < 8) return;
  const y = innerHeight * 0.52 - trip.getBoundingClientRect().top, N = table.length;
  let i = table.findIndex((p) => p[1] >= y);
  if (i < 0) i = N - 1;
  const goal = clamp(i, 1, N - 2);
  pos = now || reduced ? goal : pos + (goal - pos) * 0.14;
  const a = Math.floor(clamp(pos, 1, N - 2)), f = pos - a, p = table[a], q = table[a + 1], b = table[Math.max(0, a - 3)], c = table[Math.min(N - 1, a + 4)];
  const ang = Math.atan2(c[1] - b[1], c[0] - b[0]) * 180 / Math.PI + 90;
  $("bike").setAttribute("transform", `translate(${p[0] + (q[0] - p[0]) * f} ${p[1] + (q[1] - p[1]) * f}) rotate(${ang}) scale(${scale})`);
}
function rideLoop() { requestAnimationFrame(rideLoop); if (trip.getBoundingClientRect().top < innerHeight) ride(); }
new ResizeObserver(layRoad).observe(trip);
new IntersectionObserver((e) => { heroOn = e[0].isIntersecting; }).observe(document.querySelector(".hero"));

if (location.hostname === "localhost") window.skip = (s) => { step(Math.round(s * HZ)); still(); return [eng.mode, eng.i / HZ]; }; // for testing

/* ---------- go ---------- */
start("hard");
theme(root.dataset.theme);
import("./helmet3d.js?v=5").then((m) => {
  helmet = m.createHelmet(stage, screen);
  helmet.setNight(root.dataset.theme === "dark"); said = "";
  if (reduced) still();
}).catch(() => stage.classList.add("flat"));
layRoad();
document.fonts?.ready.then(() => { layRoad(); if (reduced) still(); });
if (reduced) {
  still(); addEventListener("resize", still); addEventListener("scroll", () => ride(true), { passive: true });
} else { requestAnimationFrame(tick); requestAnimationFrame(rideLoop); }
