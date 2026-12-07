const LV = (function () {
  const doc = document;
  const byId = function (i) { return doc.getElementById(i); };
  const G0 = 9.80665;
  const COL = { roll: "#ff8a9b", pitch: "#86dba0", yaw: "#8ab4ff", grav: "#f5c15c", motion: "#bb86fc" };
  const buf = [];
  const MAX_BUF = 6000;
  let active = false;
  let polling = false;
  let since = 0;
  let paused = false;
  let connected = false;
  let motion = 0;
  let lastQ = null;
  let lastT = 0;
  let latest = null;
  const prefs = { orient: true, grav: true, motion: true, win: 10, roll: true, pitch: true, yaw: true };

  function loadPrefs() {
    try {
      const s = JSON.parse(localStorage.getItem("imuLivePrefs") || "{}");
      Object.keys(prefs).forEach(function (k) { if (typeof s[k] === typeof prefs[k]) prefs[k] = s[k]; });
    } catch (e) {}
  }
  function savePrefs() {
    try { localStorage.setItem("imuLivePrefs", JSON.stringify(prefs)); } catch (e) {}
  }

  function setText(id, v) {
    const el = byId(id);
    if (el.textContent !== v) el.textContent = v;
  }

  function addSample(r) {
    const t = r[0];
    const q = [r[1], r[2], r[3], r[4]];
    const e = eulerDeg(q);
    let w = null;
    if (lastQ && t > lastT && t - lastT < 0.5) w = quatAngleDeg(lastQ, q) / (t - lastT);
    if (w !== null) motion = motion * 0.7 + w * 0.3;
    lastQ = q;
    lastT = t;
    buf.push({ t: t, roll: e[0], pitch: e[1], yaw: e[2], a: r[5], w: w === null ? motion : w });
    latest = { q: q, e: e, a: r[5], t: t };
  }

  async function poll() {
    if (polling) return;
    polling = true;
    while (active) {
      let wait = 60;
      try {
        const r = await fetch("/api/live?since=" + since, { cache: "no-store" });
        const d = await r.json();
        const was = connected;
        connected = !!d.connected;
        if (d.n < since) { buf.length = 0; lastQ = null; }
        since = d.n;
        d.samples.forEach(addSample);
        if (buf.length > MAX_BUF) buf.splice(0, buf.length - MAX_BUF + 1500);
        if (!connected) { wait = 400; if (was) { buf.length = 0; lastQ = null; latest = null; } }
        refresh();
      } catch (e) { wait = 500; }
      await new Promise(function (res) { setTimeout(res, wait); });
    }
    polling = false;
  }

  function refresh() {
    updateTiles();
    drawAxes();
    if (!paused) drawCharts();
  }

  function updateTiles() {
    if (!connected || !latest) {
      ["lvRoll", "lvPitch", "lvYaw", "lvGrav", "lvTilt", "lvMotion", "lvRate"].forEach(function (i) { setText(i, "-"); });
      setText("lvGravSub", "");
      setText("lvMotionSub", "");
      setText("lvFace", "No board connected");
      setText("lvQuat", "");
      return;
    }
    const e = latest.e;
    setText("lvRoll", e[0].toFixed(1) + "°");
    setText("lvPitch", e[1].toFixed(1) + "°");
    setText("lvYaw", e[2].toFixed(1) + "°");
    const R = quatMatrix(latest.q);
    const tilt = Math.acos(Math.max(-1, Math.min(1, R[2][2]))) * 180 / Math.PI;
    setText("lvTilt", tilt.toFixed(1) + "°");
    if (latest.a !== null && latest.a !== undefined) {
      setText("lvGrav", latest.a.toFixed(2) + " m/s²");
      const dg = (latest.a - G0) / G0;
      setText("lvGravSub", (dg >= 0 ? "+" : "") + dg.toFixed(3) + " g");
    } else {
      setText("lvGrav", "-");
      setText("lvGravSub", "not reported");
    }
    setText("lvMotion", motion.toFixed(1) + " °/s");
    setText("lvMotionSub", motion < 2 ? "Still" : (motion < 30 ? "Slow" : "Moving"));
    setText("lvRate", (S && S.live ? S.live.rate : 0) + " Hz");
    const z = R[2][2];
    setText("lvFace", z > 0.8 ? "Sensor Z up" : (z < -0.8 ? "Sensor Z down" : "On its edge"));
    const q = latest.q;
    setText("lvQuat", "w " + q[0].toFixed(4) + "\nx " + q[1].toFixed(4) + "\ny " + q[2].toFixed(4) + "\nz " + q[3].toFixed(4));
  }

  const axCv = byId("lvAxes");
  function drawAxes() {
    const dpr = window.devicePixelRatio || 1;
    const w = axCv.clientWidth, h = axCv.clientHeight;
    if (w < 10) return;
    if (axCv.width !== Math.round(w * dpr)) { axCv.width = Math.round(w * dpr); axCv.height = Math.round(h * dpr); }
    const g = axCv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#303030";
    g.fillRect(0, 0, w, h);
    const yaw = Math.PI / 4, pit = 0.5;
    const cp = Math.cos(pit);
    const f = norm3([-cp * Math.cos(yaw), -cp * Math.sin(yaw), -Math.sin(pit)]);
    const r = norm3(cross(f, [0, 0, 1]));
    const u = cross(r, f);
    const cx = w / 2, cy = h * 0.56, k = Math.min(w, h) * 0.34;
    function P(v) { return [cx + k * dot(v, r), cy - k * dot(v, u)]; }
    g.strokeStyle = "rgba(200,200,205,0.22)";
    g.lineWidth = 1;
    [[[-1.6, 0, 0], [1.6, 0, 0]], [[0, -1.6, 0], [0, 1.6, 0]]].forEach(function (s) {
      const a = P(s[0]), b = P(s[1]);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    });
    const R = latest && connected ? quatMatrix(latest.q) : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const axes = [
      { v: [R[0][0], R[1][0], R[2][0]], c: "#ff5a6e", n: "X" },
      { v: [R[0][1], R[1][1], R[2][1]], c: "#5ee38a", n: "Y" },
      { v: [R[0][2], R[1][2], R[2][2]], c: "#6a9bff", n: "Z" }
    ];
    axes.sort(function (a, b) { return dot(b.v, f) - dot(a.v, f); });
    g.globalAlpha = connected && latest ? 1 : 0.4;
    g.lineCap = "round";
    g.font = "12px Roboto, Arial, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    const o = P([0, 0, 0]);
    axes.forEach(function (a) {
      const e = P(a.v);
      g.strokeStyle = a.c;
      g.lineWidth = 5;
      g.beginPath(); g.moveTo(o[0], o[1]); g.lineTo(e[0], e[1]); g.stroke();
      g.fillStyle = a.c;
      const dx = e[0] - o[0], dy = e[1] - o[1], L = Math.hypot(dx, dy) || 1;
      g.fillText(a.n, e[0] + dx / L * 11, e[1] + dy / L * 11);
    });
    g.globalAlpha = 1;
  }

  function drawChart(cv, o) {
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (w < 40 || h < 40) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#141414";
    g.fillRect(0, 0, w, h);
    const L = 50, Rr = 10, T = 8, B = 22;
    const pw = w - L - Rr, ph = h - T - B;
    const tNow = buf.length ? buf[buf.length - 1].t : 0;
    const t0 = tNow - prefs.win;
    let lo = o.min, hi = o.max;
    if (o.auto) {
      let mn = Infinity, mx = -Infinity;
      for (let i = buf.length - 1; i >= 0 && buf[i].t >= t0; i--) {
        const v = o.series[0].value(buf[i]);
        if (v === null || v === undefined || isNaN(v)) continue;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      lo = o.min; hi = o.max;
      if (mn !== Infinity) { lo = Math.min(lo, mn); hi = Math.max(hi, mx); }
      const pad = (hi - lo) * 0.08;
      lo = o.floor0 ? 0 : lo - pad;
      hi += pad;
    }
    function Y(v) { return T + (1 - (v - lo) / (hi - lo)) * ph; }
    function X(t) { return L + (t - t0) / prefs.win * pw; }
    g.font = "11px Roboto, Arial, sans-serif";
    g.fillStyle = "#bcb8c0";
    g.strokeStyle = "rgba(255,255,255,0.16)";
    g.lineWidth = 1;
    g.setLineDash([2, 4]);
    g.textAlign = "right";
    g.textBaseline = "middle";
    const ticks = o.ticks ? o.ticks : niceTicks(lo, hi, 4);
    ticks.forEach(function (v) {
      if (v < lo || v > hi) return;
      const y = Math.round(Y(v)) + 0.5;
      g.beginPath(); g.moveTo(L, y); g.lineTo(L + pw, y); g.stroke();
      g.fillText(o.fmt ? o.fmt(v) : String(Math.round(v * 100) / 100), L - 6, y);
    });
    g.textAlign = "center";
    g.textBaseline = "top";
    const step = prefs.win / 5;
    for (let i = 0; i <= 5; i++) {
      const t = t0 + i * step;
      const x = Math.round(X(t)) + 0.5;
      g.beginPath(); g.moveTo(x, T); g.lineTo(x, T + ph); g.stroke();
      g.fillText((-(prefs.win - i * step)).toFixed(step < 1 ? 1 : 0).replace("-0", "0"), x, T + ph + 5);
    }
    g.setLineDash([]);
    if (o.ref !== undefined && o.ref >= lo && o.ref <= hi) {
      g.strokeStyle = "rgba(255,255,255,0.4)";
      g.setLineDash([6, 4]);
      const y = Math.round(Y(o.ref)) + 0.5;
      g.beginPath(); g.moveTo(L, y); g.lineTo(L + pw, y); g.stroke();
      g.setLineDash([]);
    }
    g.save();
    g.beginPath();
    g.rect(L, T, pw, ph);
    g.clip();
    g.lineWidth = 1.6;
    g.lineJoin = "round";
    o.series.forEach(function (s) {
      if (!s.on) return;
      g.strokeStyle = s.color;
      g.beginPath();
      let started = false, prev = null;
      let i = Math.max(0, buf.length - 1);
      while (i > 0 && buf[i - 1].t >= t0) i--;
      for (; i < buf.length; i++) {
        const v = s.value(buf[i]);
        if (v === null || v === undefined || isNaN(v)) { started = false; prev = null; continue; }
        const x = X(buf[i].t), y = Y(v);
        if (!started || (o.wrap && prev !== null && Math.abs(v - prev) > 180)) g.moveTo(x, y); else g.lineTo(x, y);
        started = true;
        prev = v;
      }
      g.stroke();
    });
    g.restore();
    g.strokeStyle = "rgba(255,255,255,0.35)";
    g.strokeRect(L + 0.5, T + 0.5, pw, ph);
    if (!connected) {
      g.fillStyle = "#bcb8c0";
      g.font = "13px Roboto, Arial, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText("No board connected", L + pw / 2, T + ph / 2);
    } else if (o.empty && !buf.some(function (b) { return b.a !== null && b.a !== undefined; })) {
      g.fillStyle = "#bcb8c0";
      g.font = "13px Roboto, Arial, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(o.empty, L + pw / 2, T + ph / 2);
    }
  }

  function niceTicks(lo, hi, n) {
    const span = hi - lo;
    const raw = span / n;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const m = raw / mag;
    const st = (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * mag;
    const out = [];
    for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) out.push(Math.round(v / st) * st);
    return out;
  }

  function drawCharts() {
    if (prefs.orient) {
      drawChart(byId("lvOrient"), {
        min: -180, max: 180, ticks: [-180, -90, 0, 90, 180], wrap: true,
        fmt: function (v) { return v + "°"; },
        series: [
          { on: prefs.roll, color: COL.roll, value: function (b) { return b.roll; } },
          { on: prefs.pitch, color: COL.pitch, value: function (b) { return b.pitch; } },
          { on: prefs.yaw, color: COL.yaw, value: function (b) { return b.yaw; } }
        ]
      });
    }
    if (prefs.grav) {
      drawChart(byId("lvGravChart"), {
        auto: true, min: G0 - 0.4, max: G0 + 0.4, ref: G0,
        fmt: function (v) { return v.toFixed(2); },
        empty: "This firmware does not send gravity",
        series: [{ on: true, color: COL.grav, value: function (b) { return b.a; } }]
      });
    }
    if (prefs.motion) {
      drawChart(byId("lvMotionChart"), {
        auto: true, min: 0, max: 30, floor0: true,
        fmt: function (v) { return Math.round(v) + "°/s"; },
        series: [{ on: true, color: COL.motion, value: function (b) { return b.w; } }]
      });
    }
  }

  function applyPrefs() {
    byId("lvOrientCard").hidden = !prefs.orient;
    byId("lvGravCard").hidden = !prefs.grav;
    byId("lvMotionCard").hidden = !prefs.motion;
    byId("lvTogOrient").checked = prefs.orient;
    byId("lvTogGrav").checked = prefs.grav;
    byId("lvTogMotion").checked = prefs.motion;
    byId("lvWin").value = String(prefs.win);
    ["roll", "pitch", "yaw"].forEach(function (k) {
      byId("lvSer_" + k).setAttribute("aria-pressed", prefs[k] ? "true" : "false");
    });
    const any = prefs.orient || prefs.grav || prefs.motion;
    byId("lvChartTools").hidden = !any;
  }

  [["lvTogOrient", "orient"], ["lvTogGrav", "grav"], ["lvTogMotion", "motion"]].forEach(function (p) {
    byId(p[0]).addEventListener("change", function (e) { prefs[p[1]] = e.target.checked; savePrefs(); applyPrefs(); setTimeout(refresh, 30); });
  });
  ["roll", "pitch", "yaw"].forEach(function (k) {
    byId("lvSer_" + k).addEventListener("click", function () { prefs[k] = !prefs[k]; savePrefs(); applyPrefs(); refresh(); });
  });
  byId("lvWin").addEventListener("change", function (e) { prefs.win = Number(e.target.value); savePrefs(); refresh(); });
  byId("lvPause").addEventListener("click", function () {
    paused = !paused;
    byId("lvPause").textContent = paused ? "Resume" : "Pause";
    byId("lvPause").setAttribute("aria-pressed", paused ? "true" : "false");
    if (!paused) refresh();
  });
  byId("lvClear").addEventListener("click", function () { buf.length = 0; refresh(); });
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(function () { if (active) refresh(); }).observe(byId("lvPane"));
  }

  loadPrefs();
  applyPrefs();

  const api = {
    setActive: function (on) {
      if (on === active) return;
      active = on;
      if (on) { since = 0; poll(); }
    }
  };
  if (!byId("panel-sensor").hidden) api.setActive(true);
  return api;
})();
