/* Smart Helmet site: replays the real recordings through a JavaScript copy of the
   shipped 1D-CNN and the firmware's alarm rule (SmartHelmet/ml_crash_detector.cpp,
   state_machine.cpp). Data comes from tools/build_site_data.py. */
(function () {
  "use strict";
  var H = window.HELMET;
  var FW = H.firmware, M = H.model, R = H.results;
  var reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };

  /* ---------- theme ---------- */
  var toggle = $("[data-theme-toggle]");
  function syncToggle() {
    var dark = document.documentElement.dataset.theme === "dark";
    toggle.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
  }
  toggle.addEventListener("click", function () {
    var next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("helmet-theme", next);
    syncToggle();
    draw();
    renderResults();
  });
  syncToggle();
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  /* ---------- the network (same layers as the .tflite) ---------- */
  function flat(a) { return Float64Array.from([].concat.apply([], a.map(function (r) { return Array.isArray(r[0]) ? [].concat.apply([], r) : r; }))); }
  var W1 = flat(M.conv1_w), B1 = Float64Array.from(M.conv1_b);   // [16][3][6]
  var W2 = flat(M.conv2_w), B2 = Float64Array.from(M.conv2_b);   // [32][3][16]
  var D1 = flat(M.dense1_w), DB1 = Float64Array.from(M.dense1_b); // [16][32]
  var D2 = Float64Array.from(M.dense2_w[0]), DB2 = M.dense2_b[0];
  var MEAN = FW.mean, SCALE = FW.scale, WIN = FW.window;

  function conv(x, len, cin, w, b, cout) {
    var n = len - 2, y = new Float64Array(n * cout);
    for (var t = 0; t < n; t++) {
      for (var o = 0; o < cout; o++) {
        var s = b[o];
        for (var k = 0; k < 3; k++) {
          var xi = (t + k) * cin, wi = (o * 3 + k) * cin;
          for (var c = 0; c < cin; c++) s += x[xi + c] * w[wi + c];
        }
        y[t * cout + o] = s > 0 ? s : 0;
      }
    }
    return y;
  }
  function predict(win) { // win: array of WIN samples [ax,ay,az,gx,gy,gz] in model units
    var x = new Float64Array(WIN * 6);
    for (var t = 0; t < WIN; t++) for (var f = 0; f < 6; f++) x[t * 6 + f] = (win[t][f] - MEAN[f]) / SCALE[f];
    var h1 = conv(x, WIN, 6, W1, B1, 16);                 // 98 x 16
    var pl = (WIN - 2) >> 1, p = new Float64Array(pl * 16); // max-pool 2 -> 49 x 16
    for (var i = 0; i < pl; i++) for (var c = 0; c < 16; c++) p[i * 16 + c] = Math.max(h1[(2 * i) * 16 + c], h1[(2 * i + 1) * 16 + c]);
    var h2 = conv(p, pl, 16, W2, B2, 32), n2 = pl - 2;    // 47 x 32
    var g = new Float64Array(32);
    for (var t2 = 0; t2 < n2; t2++) for (var c2 = 0; c2 < 32; c2++) g[c2] += h2[t2 * 32 + c2] / n2;
    var z = DB2;
    for (var o = 0; o < 16; o++) {
      var s = DB1[o];
      for (var c3 = 0; c3 < 32; c3++) s += D1[o * 32 + c3] * g[c3];
      z += D2[o] * (s > 0 ? s : 0);
    }
    return 1 / (1 + Math.exp(-z));
  }
  function magG(s) { return Math.sqrt(s[0] * s[0] + s[1] * s[1] + s[2] * s[2]) / FW.accel_units; }
  function gyroMag(s) { return Math.sqrt(s[3] * s[3] + s[4] * s[4] + s[5] * s[5]); }

  /* ---------- firmware alarm rule, one sample at a time ---------- */
  var HZ = 1000 / FW.sample_ms, CANCEL = Math.round(FW.cancel_ms / FW.sample_ms), GUARD = Math.round(500 / FW.sample_ms);
  function Engine(rec) {
    this.rec = rec; this.x = rec.x; this.n = rec.x.length;
    this.i = 0; this.mode = "monitor"; this.buf = []; this.since = 0; this.hits = 0;
    this.guardUntil = 0; this.pendStart = -1; this.cancel = false;
    this.prob = new Float64Array(this.n).fill(NaN);
    this.spans = []; // {from, to, outcome}
    this.events = [];
  }
  Engine.prototype.step = function () {
    var i = this.i, s = this.x[i];
    if (this.mode === "pending") {
      var span = this.spans[this.spans.length - 1];
      span.to = i;
      if (this.cancel) { this.finish(i, "cancelled"); }
      else if (i - this.pendStart >= CANCEL) { this.finish(i, "confirmed"); }
    } else if (i >= this.guardUntil) {
      this.buf.push(s);
      if (this.buf.length > WIN) this.buf.shift();
      if (this.buf.length === WIN && ++this.since >= FW.stride) {
        this.since = 0;
        var p = predict(this.buf);
        var mags = this.buf.map(magG), mean = mags.reduce(function (a, b) { return a + b; }, 0) / WIN;
        var impact = 0;
        for (var k = 0; k < WIN; k++) impact = Math.max(impact, Math.abs(mags[k] - mean));
        this.prob[i] = p;
        this.hits = (p >= FW.p_threshold && impact >= FW.impact_gate_g) ? this.hits + 1 : 0;
        if (this.hits >= FW.hits) {
          var peak = Math.max.apply(null, mags);
          this.mode = "pending"; this.pendStart = i; this.cancel = false;
          this.buf = []; this.since = 0; this.hits = 0;
          this.spans.push({ from: i, to: i, outcome: "pending" });
          this.events.push({ t: i / HZ, kind: "pending", type: "ACCIDENT_PENDING",
            body: { helmetId: "H001", source: "ESP32", gForce: +peak.toFixed(2), confidence: +p.toFixed(3) } });
        }
      }
    }
    this.i++;
  };
  Engine.prototype.finish = function (i, outcome) {
    this.spans[this.spans.length - 1].outcome = outcome;
    var last = this.events[this.events.length - 1].body;
    this.events.push({ t: i / HZ, kind: outcome,
      type: outcome === "confirmed" ? "CRASH_CONFIRMED" : "CRASH_CANCELLED",
      body: outcome === "confirmed" ? { helmetId: "H001", gForce: last.gForce, confidence: last.confidence }
                                    : { helmetId: "H001", reason: "USER_OVERRIDE" } });
    this.mode = "monitor"; this.cancel = false; this.guardUntil = i + 1 + GUARD;
    this.buf = []; this.since = 0; this.hits = 0;
  };
  // Run a whole recording with nobody pressing the button: alarm times in seconds.
  function alarmTimes(rec) {
    var e = new Engine(rec);
    while (e.i < e.n) e.step();
    return e.events.filter(function (v) { return v.kind === "pending"; }).map(function (v) { return v.t; });
  }
  window.helmetCheck = function () { // used to check the port against results/evaluation.json
    return H.recordings.map(function (r) {
      return { name: r.name, js: alarmTimes(r), eval: R.deployed_alarms[r.name] };
    });
  };
  window.helmetPredict = predict;

  /* ---------- recorder UI ---------- */
  var sel = $("[data-recording]"), playBtn = $("[data-play]"), cancelBtn = $("[data-cancel]");
  var stateEl = $("[data-state]"), stateText = $("[data-state-text]"), clockEl = $("[data-clock]");
  var logEl = $("[data-log]"), canvas = $("[data-chart]");
  var counts = { normal: 0, accident: 0 };
  H.recordings.forEach(function (r, k) {
    counts[r.label]++;
    var o = document.createElement("option");
    o.value = k;
    o.textContent = (r.label === "normal" ? "Normal handling " : "Hitting and shaking ") + counts[r.label] +
      " (" + (r.x.length / HZ).toFixed(0) + " s)";
    sel.appendChild(o);
  });
  sel.value = String(H.recordings.findIndex(function (r) { return r.label === "accident"; }));

  var eng, playing = false, speed = 1, carry = 0, last = 0, logged = 0;
  function load() {
    eng = new Engine(H.recordings[+sel.value]);
    logged = 0; carry = 0;
    logEl.innerHTML = '<li class="empty">No messages yet.</li>';
    // with reduced motion, start from a still picture of the first 3 s
    if (reduceMotion) advance(3 * HZ);
    ui(); draw();
  }
  function advance(nSamples) {
    for (var k = 0; k < nSamples && eng.i < eng.n; k++) eng.step();
    while (logged < eng.events.length) addLog(eng.events[logged++]);
    if (eng.i >= eng.n && playing) setPlaying(false);
  }
  function addLog(ev) {
    var empty = $(".empty", logEl);
    if (empty) empty.remove();
    var li = document.createElement("li");
    li.className = ev.kind;
    var b = document.createElement("b");
    b.textContent = ev.type;
    var t = document.createElement("span");
    t.className = "t"; t.textContent = ev.t.toFixed(1) + " s";
    b.appendChild(t);
    var code = document.createElement("code");
    code.textContent = JSON.stringify(ev.body);
    li.appendChild(b); li.appendChild(code);
    logEl.appendChild(li);
    logEl.scrollTop = logEl.scrollHeight;
  }
  function ui() {
    var s = eng.mode === "pending" ? "pending" : (eng.spans.length ? eng.spans[eng.spans.length - 1].outcome : "monitor");
    if (eng.mode !== "pending" && eng.spans.length && eng.i - eng.spans[eng.spans.length - 1].to > 3 * HZ) s = "monitor";
    stateEl.dataset.s = s;
    if (s === "pending") {
      var left = Math.max(0, (CANCEL - (eng.i - eng.pendStart)) / HZ);
      stateText.textContent = "Crash pending: " + left.toFixed(1) + " s to cancel";
    } else if (s === "confirmed") stateText.textContent = "Crash confirmed: alert and email sent";
    else if (s === "cancelled") stateText.textContent = "Cancelled by the rider: logged as a false alarm";
    else stateText.textContent = eng.i < WIN ? "Filling the 2 s window" : "Monitoring";
    cancelBtn.disabled = eng.mode !== "pending";
    clockEl.textContent = (eng.i / HZ).toFixed(1) + " s of " + (eng.n / HZ).toFixed(1) + " s";
  }
  function setPlaying(on) {
    if (on && eng.i >= eng.n) load();
    playing = on;
    playBtn.setAttribute("aria-pressed", String(on));
    playBtn.textContent = on ? "Pause" : (eng.i >= eng.n ? "Replay" : "Play");
    if (on) { last = performance.now(); requestAnimationFrame(tick); }
  }
  function tick(now) {
    if (!playing) return;
    var dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    carry += dt * HZ * speed;
    var k = Math.floor(carry);
    carry -= k;
    advance(k);
    ui(); draw();
    if (playing) requestAnimationFrame(tick);
  }
  playBtn.addEventListener("click", function () { setPlaying(!playing); });
  cancelBtn.addEventListener("click", function () { if (eng.mode === "pending") { eng.cancel = true; advance(1); ui(); draw(); } });
  sel.addEventListener("change", function () { setPlaying(false); load(); playBtn.textContent = "Play"; });
  $$("[data-speed]").forEach(function (b) {
    b.addEventListener("click", function () {
      speed = +b.dataset.speed;
      $$("[data-speed]").forEach(function (o) { o.setAttribute("aria-pressed", String(o === b)); });
    });
  });

  /* ---------- strip chart ---------- */
  var VIEW = 12 * HZ; // 12 s on screen
  function draw() {
    if (!eng) return;
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    var c = canvas.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    var red = css("--red"), blue = css("--blue"), ink = css("--ink"), ink2 = css("--ink-2"),
        amber = css("--amber"), wash = css("--amber-wash"), grid = css("--grid-strong");
    var padL = 8, padR = w < 500 ? 70 : 110, lanes = [
      { top: 8, h: h * 0.42 - 12, max: 7, label: "g" },
      { top: h * 0.42 + 4, h: h * 0.24 - 10, max: 450, label: "°/s" },
      { top: h * 0.66 + 4, h: h * 0.34 - 26, max: 1, label: "p" }
    ];
    var end = Math.max(eng.i, Math.min(VIEW, eng.n)), start = end - VIEW;
    var X = function (i) { return padL + (i - start) / VIEW * (w - padL - padR); };
    var Y = function (lane, v) { return lane.top + lane.h - Math.min(v, lane.max) / lane.max * lane.h; };

    // cancel windows
    eng.spans.forEach(function (sp) {
      var a = X(sp.from), b = X(sp.mode === "pending" ? eng.i : sp.to);
      if (b < 0 || a > w) return;
      c.fillStyle = wash; c.fillRect(a, 0, Math.max(2, b - a), h - 18);
      c.strokeStyle = amber; c.lineWidth = 2;
      c.beginPath(); c.moveTo(a, 0); c.lineTo(a, h - 18); c.stroke();
      c.fillStyle = sp.outcome === "confirmed" ? red : (sp.outcome === "cancelled" ? blue : amber);
      c.font = "600 12px Barlow, system-ui, sans-serif";
      var txt = sp.outcome === "pending" ? "pending" : sp.outcome;
      c.fillText(txt, a + 5, 14);
    });
    // lane separators and reference lines
    c.strokeStyle = grid; c.lineWidth = 1;
    lanes.forEach(function (ln) { c.beginPath(); c.moveTo(0, ln.top + ln.h + 2); c.lineTo(w, ln.top + ln.h + 2); c.stroke(); });
    c.setLineDash([5, 4]);
    c.strokeStyle = ink2;
    var y1 = Y(lanes[0], 1); c.beginPath(); c.moveTo(0, y1); c.lineTo(w, y1); c.stroke();
    var y4 = Y(lanes[0], 4); c.beginPath(); c.moveTo(0, y4); c.lineTo(w, y4); c.stroke();
    var yt = Y(lanes[2], FW.p_threshold); c.strokeStyle = ink; c.beginPath(); c.moveTo(0, yt); c.lineTo(w, yt); c.stroke();
    c.setLineDash([]);
    // labels on the right edge, on a paper chip so traces never hide them
    var paper = css("--paper");
    c.font = "500 11px Barlow, system-ui, sans-serif";
    function label(text, y, color) {
      var tw = c.measureText(text).width;
      c.fillStyle = paper; c.fillRect(w - tw - 14, y - 11, tw + 8, 14);
      c.fillStyle = color || ink2; c.fillText(text, w - tw - 10, y);
    }
    label("1 g, at rest", y1 + 4);
    label("4 g", y4 + 4);
    label("0.80 alarm line", yt + 4, ink);
    label("rotation", lanes[1].top + 12);
    label("crash probability", lanes[2].top + lanes[2].h - 2);

    // traces
    var from = Math.max(0, Math.floor(start)), to = eng.i;
    function trace(lane, f, color, width) {
      c.strokeStyle = color; c.lineWidth = width; c.lineJoin = "round";
      c.beginPath();
      for (var i = from; i < to; i++) { var px = X(i), py = Y(lane, f(eng.x[i])); if (i === from) c.moveTo(px, py); else c.lineTo(px, py); }
      c.stroke();
    }
    trace(lanes[1], gyroMag, blue, 1.4);
    trace(lanes[0], magG, red, 1.8);
    // probability as steps at each inference
    c.strokeStyle = ink; c.lineWidth = 2; c.beginPath();
    var started = false;
    for (var i = from; i < to; i++) {
      var p = eng.prob[i];
      if (isNaN(p)) continue;
      var px = X(i), py = Y(lanes[2], p);
      if (!started) { c.moveTo(px, py); started = true; } else c.lineTo(px, py);
    }
    c.stroke();
    // the 2 s window the network sees, at the pen
    if (eng.mode !== "pending" && eng.buf.length) {
      var a = X(eng.i - eng.buf.length), b = X(eng.i);
      c.strokeStyle = ink; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(a, h - 12); c.lineTo(a, h - 6); c.lineTo(b, h - 6); c.lineTo(b, h - 12); c.stroke();
      c.fillStyle = ink2; c.font = "500 11px Barlow, system-ui, sans-serif";
      c.textAlign = "right"; c.fillText("window the network sees", Math.max(150, a - 6), h - 4); c.textAlign = "left";
    }
    // pen
    var penX = X(eng.i);
    c.strokeStyle = ink; c.lineWidth = 1; c.beginPath(); c.moveTo(penX, 0); c.lineTo(penX, h - 18); c.stroke();
  }
  window.addEventListener("resize", draw);

  /* ---------- results ---------- */
  var tip = $("[data-tip]");
  function showTip(el, text) {
    var r = el.getBoundingClientRect();
    tip.textContent = text; tip.hidden = false;
    var x = Math.min(window.innerWidth - tip.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2));
    tip.style.left = x + "px"; tip.style.top = Math.max(8, r.top - tip.offsetHeight - 8) + "px";
  }
  function hideTip() { tip.hidden = true; }
  function tipOn(el, text) {
    el.tabIndex = 0;
    el.setAttribute("aria-label", text);
    el.addEventListener("mouseenter", function () { showTip(el, text); });
    el.addEventListener("focus", function () { showTip(el, text); });
    el.addEventListener("mouseleave", hideTip);
    el.addEventListener("blur", hideTip);
  }
  function pct(v) { return (100 * v).toFixed(1) + "%"; }

  function renderResults() {
    var ml = R.replay_ml, th = R.replay_threshold;
    var rows = [
      { name: "Neural network", v: ml.false_alarms_per_min, base: false,
        sub: ml.normal_false_alarms + " false alarms in " + ml.normal_minutes.toFixed(1) + " minutes (each normal recording replayed 9 times); " +
             "alarmed on every shaking replay (" + ml.accident_recordings_detected + "), median " + ml.median_time_to_first_alarm_s.toFixed(1) + " s in" },
      { name: "Threshold only", v: th.false_alarms_per_min, base: true,
        sub: th.normal_false_alarms + " false alarms in " + th.normal_minutes.toFixed(1) + " minutes (no training, so each recording once); " +
             "alarmed on every shaking recording (" + th.accident_recordings_detected + "), median " + th.median_time_to_first_alarm_s.toFixed(1) + " s in" }
    ];
    var max = 5;
    var bars = $("[data-bars]");
    bars.innerHTML = "";
    rows.forEach(function (r) {
      var row = document.createElement("div"); row.className = "bar-row";
      row.innerHTML = '<span class="name"></span><div class="track"><div class="fill"></div><span class="val"></span></div><span class="sub"></span>';
      $(".name", row).textContent = r.name;
      var fill = $(".fill", row);
      fill.classList.toggle("base", r.base);
      fill.style.width = (r.v / max * 100) + "%";
      var val = $(".val", row);
      val.textContent = r.v.toFixed(1) + " per minute";
      if (r.v / max > 0.5) { // label inside the bar so it never runs off a narrow screen
        val.classList.add("inside");
        val.style.right = (100 - r.v / max * 100) + "%";
      } else val.style.left = (r.v / max * 100) + "%";
      $(".sub", row).textContent = r.sub;
      tipOn($(".track", row), r.name + ": " + r.v.toFixed(2) + " false alarms per minute of normal handling");
      bars.appendChild(row);
    });
    var axis = document.createElement("div"); axis.className = "bar-row";
    axis.innerHTML = '<span></span><div class="axis"><span>0</span><span>1</span><span>2</span><span>3</span><span>4</span><span>5 per minute</span></div>';
    bars.appendChild(axis);

    var g = R.grouped, nb = R.notebook;
    var acc = $("[data-acc]");
    acc.innerHTML = "";
    [
      ["key", "Balanced accuracy", pct(g.balanced_acc_mean), "range " + pct(g.balanced_acc_min) + " to " + pct(g.balanced_acc_max) + " across folds"],
      ["", "Normal windows recognised", pct(g.normal_recall_mean), ""],
      ["", "Shaking windows recognised", pct(g.accident_recall_mean), ""],
      ["dim", "Notebook's random split", pct(nb.acc_mean), "optimistic: overlapping windows from one recording land in both train and test"]
    ].forEach(function (r) {
      var tr = document.createElement("tr"); tr.className = r[0];
      var th2 = document.createElement("th"); th2.textContent = r[1];
      if (r[3]) { var why = document.createElement("span"); why.className = "why"; why.textContent = r[3]; th2.appendChild(why); }
      var td = document.createElement("td"); td.textContent = r[2];
      tr.appendChild(th2); tr.appendChild(td); acc.appendChild(tr);
    });

    var L = R.latency, ranges = $("[data-ranges]");
    ranges.innerHTML = "";
    var lmax = 700;
    [["Helmet message to dashboard", L.pending_to_dashboard_ms], ["Crash confirmed to logged", L.confirmed_to_logged_ms]].forEach(function (r) {
      var s = r[1], row = document.createElement("div"); row.className = "range-row";
      row.innerHTML = '<span class="name"></span><div class="range-track"><div class="range-span"></div><div class="range-p90"></div><div class="range-med"></div></div>';
      $(".name", row).textContent = r[0];
      var span = $(".range-span", row);
      span.style.left = (s.min / lmax * 100) + "%"; span.style.width = ((s.max - s.min) / lmax * 100) + "%";
      $(".range-p90", row).style.left = (s.p90 / lmax * 100) + "%";
      var med = $(".range-med", row);
      med.style.left = (s.median / lmax * 100) + "%";
      tipOn(med, r[0] + ": median " + Math.round(s.median) + " ms, 90th percentile " + Math.round(s.p90) + " ms, range " +
        Math.round(s.min) + " to " + Math.round(s.max) + " ms (" + s.n + " runs)");
      ranges.appendChild(row);
    });
    var ax = document.createElement("div"); ax.className = "range-row";
    var axisHtml = '<span></span><div class="range-axis">';
    [0, 100, 200, 300, 400, 500, 600, 700].forEach(function (v) { axisHtml += '<span style="left:' + (v / lmax * 100) + '%">' + v + (v === 700 ? " ms" : "") + "</span>"; });
    ax.innerHTML = axisHtml + "</div>";
    ranges.appendChild(ax);

    $('[data-k="inference"]').textContent = R.inference.inference_ms + " ms";
    $('[data-k="lat1"]').textContent = Math.round(L.pending_to_dashboard_ms.median) + " ms";
    $('[data-k="lat2"]').textContent = Math.round(L.confirmed_to_logged_ms.median) + " ms";
  }

  load();
  renderResults();
  // start the replay once, when the recorder first scrolls into view
  if (!reduceMotion && "IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (es) {
      if (es[0].isIntersecting) { io.disconnect(); if (!playing && eng.i === 0) setPlaying(true); }
    }, { threshold: 0.4 });
    io.observe(canvas);
  }
})();
