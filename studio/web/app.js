const ICON = {
  check: "M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z",
  warn: "M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z",
  error: "M12 2C6.47 2 2 6.47 2 12s4.47 10 10 10 10-4.47 10-10S17.53 2 12 2zm5 13.59L15.59 17 12 13.41 8.41 17 7 15.59 10.59 12 7 8.41 8.59 7 12 10.59 15.41 7 17 8.41 13.41 12 17 15.59z",
  usb: "M15 7v4h1v2h-3V5h2l-3-4-3 4h2v8H8v-2.07c.7-.37 1.2-1.08 1.2-1.93 0-1.21-.99-2.2-2.2-2.2-1.21 0-2.2.99-2.2 2.2 0 .85.5 1.56 1.2 1.93V13c0 1.11.89 2 2 2h3v3.05c-.71.37-1.2 1.1-1.2 1.95 0 1.22.99 2.2 2.2 2.2 1.21 0 2.2-.98 2.2-2.2 0-.85-.49-1.58-1.2-1.95V15h3c1.11 0 2-.89 2-2v-2h1V7h-4z",
  tune: "M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z",
  gear: "M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z",
  refresh: "M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"
};

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", ICON[name]);
  svg.appendChild(p);
  return svg;
}

function setChip(node, kind, iconName, text) {
  node.className = "chip" + (kind ? " " + kind : "");
  node.replaceChildren(icon(iconName), document.createTextNode(text));
}

function setIfChanged(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

$("#gearPath").setAttribute("d", ICON.gear);
$("#refreshPath").setAttribute("d", ICON.refresh);
$$(".checkPath").forEach(p => p.setAttribute("d", ICON.check));

let prefs = { size: "normal", contrast: false, sound: false, speech: false };
try { Object.assign(prefs, JSON.parse(localStorage.getItem("imuStudioPrefs") || "{}")); } catch (e) {}

function applyPrefs() {
  document.documentElement.dataset.size = prefs.size;
  document.documentElement.dataset.contrast = prefs.contrast ? "high" : "normal";
  $("#textSize").value = prefs.size;
  $("#optContrast").checked = prefs.contrast;
  $("#optSound").checked = prefs.sound;
  $("#optSpeech").checked = prefs.speech;
  try { localStorage.setItem("imuStudioPrefs", JSON.stringify(prefs)); } catch (e) {}
}

$("#openSettings").addEventListener("click", () => $("#settings").showModal());
$("#closeSettings").addEventListener("click", () => $("#settings").close());
$("#textSize").addEventListener("change", e => { prefs.size = e.target.value; applyPrefs(); });
$("#optContrast").addEventListener("change", e => { prefs.contrast = e.target.checked; applyPrefs(); });
$("#optSound").addEventListener("change", e => { prefs.sound = e.target.checked; applyPrefs(); if (prefs.sound) beep(660, 0.12); });
$("#optSpeech").addEventListener("change", e => { prefs.speech = e.target.checked; applyPrefs(); if (prefs.speech) speak("Instructions will be read aloud."); });
applyPrefs();

let audio = null;
function beep(freq, dur) {
  if (!prefs.sound) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = freq;
    g.gain.value = 0.08;
    o.connect(g);
    g.connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + dur);
  } catch (e) {}
}

function speak(text) {
  if (!prefs.speech || !window.speechSynthesis || !text) return;
  try {
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  } catch (e) {}
}

function announce(text) {
  const a = $("#announcer");
  a.textContent = "";
  setTimeout(() => { a.textContent = text; }, 50);
}

async function api(path, body) {
  const opt = { method: body === undefined ? "GET" : "POST", headers: { "X-Requested-With": "imu-studio" } };
  if (body !== undefined) {
    opt.headers["Content-Type"] = "application/json";
    opt.body = JSON.stringify(body);
  }
  const r = await fetch(path, opt);
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Request failed");
  return data;
}

let S = null;
let tab = "sensor";
const TABS = ["sensor", "visualize", "skeleton", "results"];

function showTab(name, focus) {
  tab = name;
  TABS.forEach(t => {
    const sel = t === name;
    const b = $("#tab-" + t);
    b.setAttribute("aria-selected", sel ? "true" : "false");
    b.tabIndex = sel ? 0 : -1;
    $("#panel-" + t).hidden = !sel;
    if (sel && focus) b.focus();
  });
  document.body.classList.toggle("wide", name !== "results");
  setTopH();
  VZ.setActive(name === "visualize");
  SK.setActive(name === "skeleton");
  LV.setActive(name === "sensor");
  if (name === "results" || name === "sensor") loadResults();
}

TABS.forEach(t => {
  $("#tab-" + t).addEventListener("click", () => showTab(t, false));
  $("#tab-" + t).addEventListener("keydown", e => {
    const i = TABS.indexOf(t);
    if (e.key === "ArrowRight") { e.preventDefault(); showTab(TABS[(i + 1) % TABS.length], true); }
    if (e.key === "ArrowLeft") { e.preventDefault(); showTab(TABS[(i + TABS.length - 1) % TABS.length], true); }
    if (e.key === "Home") { e.preventDefault(); showTab(TABS[0], true); }
    if (e.key === "End") { e.preventDefault(); showTab(TABS[TABS.length - 1], true); }
  });
});

async function loadPorts() {
  try {
    const d = await api("/api/ports");
    const sel = $("#portSelect");
    sel.replaceChildren();
    if (!d.ports.length) {
      const o = document.createElement("option");
      o.value = "";
      o.textContent = "No ports found";
      sel.appendChild(o);
    }
    d.ports.forEach(p => {
      const o = document.createElement("option");
      o.value = p.device;
      o.textContent = p.label;
      if (p.device === d.last) o.selected = true;
      sel.appendChild(o);
    });
  } catch (e) {}
}

$("#refreshPorts").addEventListener("click", () => { loadPorts(); announce("Port list refreshed."); });

$("#connectBtn").addEventListener("click", async () => {
  const port = $("#portSelect").value;
  $("#connectError").textContent = "";
  if (!port) { $("#connectError").textContent = "No port selected. Plug the board in and refresh the list."; return; }
  const b = $("#connectBtn");
  b.disabled = true;
  b.textContent = "Connecting";
  try { await api("/api/connect", { port }); announce("Connected."); }
  catch (e) { $("#connectError").textContent = "Could not connect: " + e.message + ". Close the Arduino Serial Monitor and try again."; }
  b.disabled = false;
  b.textContent = "Connect";
});

$("#disconnectBtn").addEventListener("click", () => api("/api/disconnect", {}).catch(() => {}));
$("#restartBtn").addEventListener("click", async () => {
  try { await api("/api/restart", {}); announce("Filter restarted. Keep the board still."); } catch (e) { announce(e.message); }
});

$$("#modeChips .choice").forEach(b => b.addEventListener("click", async () => {
  try { await api("/api/mode", { mode: Number(b.dataset.mode) }); announce("Mode changed. Keep the board still."); }
  catch (e) { announce(e.message); }
}));

$("#duration").addEventListener("input", e => {
  const s = Number(e.target.value);
  $("#durationText").textContent = s % 60 === 0 ? (s / 60) + " min" : (s / 60).toFixed(1) + " min";
});

$$("[data-start]").forEach(b => b.addEventListener("click", async () => {
  const kind = b.dataset.start;
  const params = {
    duration: Number($("#duration").value),
    trials: Number($("#trials").value),
    warmup: Number($("#warmup").value)
  };
  try {
    if (S && S.job && !["running", "waiting"].includes(S.job.status)) await api("/api/dismiss", {});
    await api("/api/start", { kind, params });
    if (kind === "calibrate") showTab("sensor", false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (e) { announce(e.message); $("#startHint").textContent = e.message; }
}));

const resetDialog = $("#confirmDialog");
$("#resetCalBtn").addEventListener("click", () => resetDialog.showModal());
$("#confirmNo").addEventListener("click", () => resetDialog.close());
$("#confirmYes").addEventListener("click", async () => {
  resetDialog.close();
  try {
    if (S && S.job && !["running", "waiting"].includes(S.job.status)) await api("/api/dismiss", {});
    await api("/api/start", { kind: "reset_cal", params: {} });
  } catch (e) { announce(e.message); }
});

$("#jobCancel").addEventListener("click", () => api("/api/cancel", {}).catch(() => {}));
$("#jobDismiss").addEventListener("click", () => { api("/api/dismiss", {}).then(loadResults).catch(() => {}); });

let lastSeq = -1;
let lastStatus = "";
let btnSig = "";
let chipSig = "";
let resSig = "";
let lastJobKind = "";

function renderHeader() {
  if (!S.connected) setChip($("#chipConn"), "bad", "usb", "Not connected");
  else setChip($("#chipConn"), "ok", "usb", "Connected" + (S.board_id ? " " + S.board_id : "") + (S.port ? " on " + S.port : ""));

  const sensor = $("#chipSensor");
  if (S.sensor === "ok") setChip(sensor, "ok", "check", "Sensor OK");
  else if (S.sensor === "fault") setChip(sensor, "bad", "error", "Sensor fault, check wiring");
  else if (S.sensor === "nodata") setChip(sensor, "warn", "warn", "No data");
  else if (S.sensor === "paused") setChip(sensor, "ok", "check", "Sensor OK, stream paused");
  else setChip(sensor, "", "warn", "Sensor unknown");

  const names = { 1: "Improved", 2: "Adaptive" };
  setChip($("#chipMode"), "", "tune", S.mode ? "Mode: " + (names[S.mode] || S.mode) : "Mode unknown");
}

function renderConnect() {
  $("#connectOff").hidden = S.connected;
  $("#connectOn").hidden = !S.connected;
  $("#h-connect").classList.toggle("sr-only", S.connected);
  if (S.connected) {
    setIfChanged($("#connectedText"), "Connected to " + (S.board_id ? "board " + S.board_id + " " : "") + "on " + S.port + ".");
    $("#fwNotice").hidden = S.calibration_supported;
  } else if (S.error) {
    setIfChanged($("#connectError"), S.error);
  }
}

function renderLive() {
  $$("#modeChips .choice").forEach(b => b.setAttribute("aria-checked", String(Number(b.dataset.mode) === S.mode)));
  setIfChanged($("#boardLog"), (S.log || []).join("\n"));
}

function renderResultBlock(r) {
  const wrap = document.createElement("div");
  wrap.className = "result";
  const h = document.createElement("h3");
  h.appendChild(document.createTextNode(r.title));
  const chip = document.createElement("span");
  if (!r.ok) setChip(chip, "bad", "error", "Invalid run, not saved");
  else if (r.saved) setChip(chip, "ok", "check", "Saved");
  else setChip(chip, "", "check", "Done");
  h.appendChild(chip);
  wrap.appendChild(h);
  (r.problems || []).forEach(p => {
    const el = document.createElement("p");
    el.className = "problem";
    el.textContent = p;
    wrap.appendChild(el);
  });
  if (r.lines && r.lines.length) {
    const dl = document.createElement("dl");
    dl.className = "kv";
    r.lines.forEach(([k, v]) => {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      dl.append(dt, dd);
    });
    wrap.appendChild(dl);
  }
  if (r.verdict) {
    const v = document.createElement("p");
    v.className = "verdict";
    v.textContent = r.verdict;
    wrap.appendChild(v);
  }
  return wrap;
}

function renderJob() {
  const card = $("#job");
  const j = S.job;
  if (!j) { card.hidden = true; lastSeq = -1; lastStatus = ""; return; }
  card.hidden = false;

  const active = j.status === "running" || j.status === "waiting";
  setIfChanged($("#jobTitle"), j.title);
  setIfChanged($("#jobStep"), j.step || "");
  setIfChanged($("#jobInstruction"), j.instruction || "");
  setIfChanged($("#jobMessage"), j.message || "");

  const err = $("#jobError");
  setIfChanged(err, j.error ? j.error : "");

  if (j.seq !== lastSeq || j.kind !== lastJobKind) {
    lastSeq = j.seq;
    lastJobKind = j.kind;
    if (j.instruction) speak(j.instruction);
    if (j.status === "waiting") beep(660, 0.12);
  }
  if (j.status !== lastStatus) {
    if (j.status === "waiting") beep(660, 0.12);
    if (j.status === "done") { beep(880, 0.2); announce(j.title + " finished."); }
    if (j.status === "error") { beep(220, 0.3); announce("Stopped. " + (j.error || "")); }
    lastStatus = j.status;
  }

  const countBox = $("#jobCount");
  if (j.seconds_left !== null && j.seconds_left !== undefined) {
    countBox.hidden = false;
    const secs = Math.ceil(j.seconds_left);
    setIfChanged($("#jobSeconds"), String(secs));
    const pct = Math.round((j.progress || 0) * 100);
    const bar = $("#jobBar");
    bar.setAttribute("aria-valuenow", String(pct));
    bar.setAttribute("aria-valuetext", secs + " seconds left");
    bar.firstElementChild.style.width = pct + "%";
  } else {
    countBox.hidden = true;
  }

  const csig = JSON.stringify(j.chips);
  if (csig !== chipSig) {
    chipSig = csig;
    const box = $("#jobChips");
    box.replaceChildren();
    j.chips.forEach(c => {
      const s = document.createElement("span");
      s.className = "progress-chip" + (c.done ? " done" : "");
      s.setAttribute("role", "listitem");
      s.appendChild(icon("check"));
      s.appendChild(document.createTextNode(c.label));
      if (c.done) { const sr = document.createElement("span"); sr.className = "sr-only"; sr.textContent = " done"; s.appendChild(sr); }
      box.appendChild(s);
    });
  }

  const bsig = j.buttons.map(b => b.id + b.label).join("|") + "|" + j.status;
  if (bsig !== btnSig) {
    btnSig = bsig;
    const box = $("#jobButtons");
    const hadFocus = box.contains(document.activeElement) || document.activeElement === document.body || $("#job").contains(document.activeElement);
    box.replaceChildren();
    j.buttons.forEach(b => {
      const el = document.createElement("button");
      el.className = "btn" + (b.primary ? "" : " outlined");
      el.textContent = b.label;
      el.addEventListener("click", () => api("/api/answer", { choice: b.id }).catch(() => {}));
      box.appendChild(el);
    });
    const first = box.querySelector("button");
    if (first && hadFocus) first.focus();
  }

  $("#jobCancel").hidden = !active;
  $("#jobDismiss").hidden = active;

  const rsig = JSON.stringify(j.results);
  if (rsig !== resSig) {
    resSig = rsig;
    const box = $("#jobResults");
    box.replaceChildren();
    j.results.forEach(r => box.appendChild(renderResultBlock(r)));
    if (j.results.length) loadResults();
  }
}

function renderControls() {
  const busy = !!S.job && ["running", "waiting"].includes(S.job.status);
  const can = S.connected && !busy;
  $$("[data-start]").forEach(b => {
    const needsCal = b.dataset.start === "calibrate";
    b.disabled = !can || (needsCal && !S.calibration_supported);
  });
  $("#resetCalBtn").disabled = !can || !S.calibration_supported;
  $("#restartBtn").disabled = busy;
  $$("#modeChips .choice").forEach(b => { b.disabled = !can; });
  let hint = "";
  if (!S.connected) hint = "Connect a board to start a test.";
  else if (busy) hint = "A task is running. Finish or cancel it to start another.";
  setIfChanged($("#startHint"), hint);
  let chint = "";
  if (!S.connected) chint = "Connect a board first.";
  else if (!S.calibration_supported) chint = "Upload tracker_wifi_v3.ino to enable calibration.";
  else if (busy) chint = "A task is running.";
  setIfChanged($("#calHint"), chint);
}

function renderCal() {
  const c = S.cal;
  const sum = $("#calSummary");
  const dl = $("#calDetails");
  if (!S.connected || !c) { setIfChanged(sum, S.connected ? "This board did not report a calibration." : "Connect a board to see its calibration."); dl.hidden = true; return; }
  setIfChanged(sum, c.src === "STORED" ? "Stored on this board. Score " + c.score + " of 100." : "Using the built-in defaults. Nothing has been stored on this board yet.");
  const sig = JSON.stringify(c);
  if (dl.dataset.sig === sig) return;
  dl.dataset.sig = sig;
  dl.replaceChildren();
  const rows = [
    ["Gyro bias (rad/s)", (c.gyro || []).map(v => v.toFixed(5)).join("  ")],
    ["Accel offset", (c.offset || []).map(v => v.toFixed(4)).join("  ")],
    ["Accel scale", (c.scale || []).map(v => v.toFixed(5)).join("  ")]
  ];
  rows.forEach(([k, v]) => {
    const dt = document.createElement("dt"); dt.textContent = k;
    const dd = document.createElement("dd"); dd.textContent = v;
    dl.append(dt, dd);
  });
  dl.hidden = false;
}

const KEY = {
  startup: ["initial_tilt_error_deg", "Starting tilt error"],
  still_drift: ["tilt_drift_deg", "Tilt drift"],
  rotate_return: ["tilt_error_mean_deg", "Tilt error"],
  shake_recovery: ["tilt_error_at_stop_deg", "Error when shaking stopped"]
};
const TEST_NAMES = { startup: "Startup", still_drift: "Still drift", rotate_return: "Rotate and return", shake_recovery: "Shake recovery" };
let runs = [];
let cals = [];
let resultFilter = "all";

function unitFor(key) {
  if (key.endsWith("_deg_per_min")) return " °/min";
  if (key.endsWith("_deg")) return " °";
  if (key.endsWith("_dps")) return " °/s";
  if (key.endsWith("_s")) return " s";
  if (key.endsWith("_m_s2") || key === "accel_mag_mean" || key === "accel_mag_std") return "";
  return "";
}

function fmtMetric(key, v) {
  if (v === null || v === undefined) return "did not settle";
  const n = Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2);
  return n + unitFor(key);
}

function median(a) {
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function renderResultsTab() {
  const filt = $("#resultFilter");
  const options = [["all", "All"], ...Object.entries(TEST_NAMES)];
  if (filt.dataset.sel !== resultFilter || !filt.children.length) {
    filt.dataset.sel = resultFilter;
    filt.replaceChildren();
    options.forEach(([id, label]) => {
      const b = document.createElement("button");
      b.className = "choice";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(resultFilter === id));
      b.appendChild(icon("check"));
      b.appendChild(document.createTextNode(label));
      b.addEventListener("click", () => { resultFilter = id; renderResultsTab(); });
      filt.appendChild(b);
    });
  }

  const shown = runs.filter(r => resultFilter === "all" || r.test === resultFilter);

  const grid = $("#summaryGrid");
  grid.replaceChildren();
  const groups = {};
  shown.forEach(r => { if (KEY[r.test]) (groups[r.mode + "|" + r.test] = groups[r.mode + "|" + r.test] || []).push(r); });
  const keys = Object.keys(groups).sort();
  if (!keys.length) {
    const p = document.createElement("p");
    p.className = "secondary";
    p.textContent = "No saved runs yet. Run a test and it will appear here.";
    grid.appendChild(p);
  }
  keys.forEach(k => {
    const [mode, test] = k.split("|");
    const [mk, label] = KEY[test];
    const vals = groups[k].map(r => r.metrics[mk]).filter(v => v !== null && v !== undefined);
    const box = document.createElement("div");
    box.className = "metric";
    const l = document.createElement("div");
    l.className = "label";
    l.textContent = TEST_NAMES[test] + ", " + mode + " (" + groups[k].length + (groups[k].length === 1 ? " run)" : " runs)");
    const v = document.createElement("div");
    v.className = "value";
    v.textContent = vals.length ? "Median " + fmtMetric(mk, median(vals)) : "-";
    const s = document.createElement("div");
    s.className = "secondary";
    s.textContent = vals.length ? label + ". Worst " + fmtMetric(mk, Math.max(...vals)) + ", best " + fmtMetric(mk, Math.min(...vals)) + "." : "";
    box.append(l, v, s);
    grid.appendChild(box);
  });

  const list = $("#runsList");
  list.replaceChildren();
  if (!shown.length) {
    const p = document.createElement("p");
    p.className = "secondary";
    p.textContent = "Nothing to show.";
    list.appendChild(p);
  }
  [...shown].reverse().forEach(r => {
    const d = document.createElement("details");
    const sm = document.createElement("summary");
    const when = new Date(r.time);
    let head = (TEST_NAMES[r.test] || r.test) + ", " + r.mode + ", " + (isNaN(when) ? r.time : when.toLocaleString());
    if (KEY[r.test] && r.metrics[KEY[r.test][0]] !== undefined) head += ". " + KEY[r.test][1] + " " + fmtMetric(KEY[r.test][0], r.metrics[KEY[r.test][0]]);
    sm.textContent = head;
    d.appendChild(sm);
    const dl = document.createElement("dl");
    dl.className = "kv";
    if (r.face_up) { const dt = document.createElement("dt"); dt.textContent = "Board orientation"; const dd = document.createElement("dd"); dd.textContent = r.face_up; dl.append(dt, dd); }
    Object.entries(r.metrics).forEach(([k, v]) => {
      const dt = document.createElement("dt"); dt.textContent = k.replace(/_/g, " ");
      const dd = document.createElement("dd"); dd.textContent = fmtMetric(k, v);
      dl.append(dt, dd);
    });
    d.appendChild(dl);
    if (r.note) { const p = document.createElement("p"); p.className = "verdict"; p.textContent = r.note; d.appendChild(p); }
    list.appendChild(d);
  });

  const b = $("#backups");
  b.replaceChildren();
  if (!cals.length) {
    const p = document.createElement("p");
    p.className = "secondary";
    p.style.padding = "0 16px 16px";
    p.textContent = "No saved calibrations yet.";
    b.appendChild(p);
  }
  cals.forEach(c => {
    const it = document.createElement("div");
    it.className = "item";
    const av = document.createElement("div");
    av.className = "avatar";
    av.setAttribute("aria-hidden", "true");
    av.textContent = String(c.score);
    const g = document.createElement("div");
    g.className = "grow";
    const t = document.createElement("div");
    t.className = "title";
    t.textContent = "Board " + c.board_id + ", score " + c.score + " of 100";
    const s = document.createElement("p");
    s.className = "secondary";
    const when = new Date(c.time);
    s.textContent = (isNaN(when) ? c.time : when.toLocaleString()) + ", " + c.file;
    g.append(t, s);
    it.append(av, g);
    b.appendChild(it);
  });
}

async function loadResults() {
  try {
    const d = await api("/api/results");
    runs = d.runs;
    cals = d.calibrations;
    renderResultsTab();
  } catch (e) {}
}

async function tick() {
  try {
    S = await api("/api/state");
    renderHeader();
    renderConnect();
    renderLive();
    renderJob();
    renderControls();
    renderCal();
    renderViz();
    renderSkeleton();
  } catch (e) {
    setChip($("#chipConn"), "bad", "error", "Studio is not running");
  }
  setTimeout(tick, document.hidden ? 2000 : 400);
}
