const SK = (function () {
  const doc = document;
  const byId = function (i) { return doc.getElementById(i); };
  const canvas = byId("skCanvas");
  const ctx = canvas.getContext("2d");

  const SLOTS = [
    { id: "waist", short: "Waist", label: "Waist", side: "C", parent: null },
    { id: "lUA", short: "L upper arm", label: "Left upper arm", side: "L", parent: "waist", arm: true },
    { id: "lFA", short: "L forearm", label: "Left forearm", side: "L", parent: "lUA", arm: true },
    { id: "rUA", short: "R upper arm", label: "Right upper arm", side: "R", parent: "waist", arm: true },
    { id: "rFA", short: "R forearm", label: "Right forearm", side: "R", parent: "rUA", arm: true },
    { id: "lTh", short: "L thigh", label: "Left thigh", side: "L", parent: "waist", leg: true },
    { id: "lSh", short: "L shin", label: "Left shin", side: "L", parent: "lTh", leg: true },
    { id: "rTh", short: "R thigh", label: "Right thigh", side: "R", parent: "waist", leg: true },
    { id: "rSh", short: "R shin", label: "Right shin", side: "R", parent: "rTh", leg: true }
  ];
  const SLOT_BY = {};
  SLOTS.forEach(function (s) { SLOT_BY[s.id] = s; });
  const PRESETS = {
    upper: { label: "Upper body", slots: ["waist", "lUA", "lFA", "rUA", "rFA"] },
    lower: { label: "Lower body", slots: ["waist", "lTh", "lSh", "rTh", "rSh"] },
    custom: { label: "Custom", slots: null }
  };

  function colsToMat(c0, c1, c2) {
    return [[c0[0], c1[0], c2[0]], [c0[1], c1[1], c2[1]], [c0[2], c1[2], c2[2]]];
  }
  const XB = [1, 0, 0], YB = [0, 1, 0], ZB = [0, 0, 1];
  const neg = function (v) { return [-v[0], -v[1], -v[2]]; };
  const NOM_CENTER = colsToMat(neg(XB), ZB, YB);
  const NOM_LEFT_ARM = colsToMat(neg(YB), XB, ZB);
  const NOM_RIGHT_ARM = colsToMat(YB, neg(XB), ZB);
  function nominal(slot) {
    const s = SLOT_BY[slot];
    if (s.arm) return s.side === "L" ? NOM_LEFT_ARM : NOM_RIGHT_ARM;
    return NOM_CENTER;
  }

  function rotY(a) {
    const c = Math.cos(a), sn = Math.sin(a);
    return [[c, 0, sn], [0, 1, 0], [-sn, 0, c]];
  }
  function rotX(a) {
    const c = Math.cos(a), sn = Math.sin(a);
    return [[1, 0, 0], [0, c, -sn], [0, sn, c]];
  }
  const D = Math.PI / 180;
  const PC = {};
  const REST = {};
  SLOTS.forEach(function (s) { PC[s.id] = IDENT_M(); REST[s.id] = IDENT_M(); });
  function IDENT_M() { return [[1, 0, 0], [0, 1, 0], [0, 0, 1]]; }
  PC.lUA = PC.lFA = rotY(-90 * D);
  PC.rUA = PC.rFA = rotY(90 * D);
  REST.lUA = mulMat(rotX(8 * D), rotY(-82 * D));
  REST.lFA = mulMat(rotX(26 * D), rotY(-82 * D));
  REST.rUA = mulMat(rotX(8 * D), rotY(82 * D));
  REST.rFA = mulMat(rotX(26 * D), rotY(82 * D));
  REST.lTh = mulMat(rotX(2 * D), rotY(3 * D));
  REST.lSh = mulMat(rotX(-3 * D), rotY(3 * D));
  REST.rTh = mulMat(rotX(2 * D), rotY(-3 * D));
  REST.rSh = mulMat(rotX(-3 * D), rotY(-3 * D));
  const REL = {};
  SLOTS.forEach(function (s) { REL[s.id] = s.parent ? mulMat(transposeM(REST[s.parent]), REST[s.id]) : REST[s.id]; });

  const SLOT_COLOR = { waist: "#ff5a6e", lUA: "#ff9f43", lFA: "#ffd23f", rUA: "#8ee05a", rFA: "#2ed9a3", lTh: "#3cc8ff", lSh: "#5b8cff", rTh: "#a07cff", rSh: "#ff6bd6" };
  const COLORS = { head: "#d9d6de", lost: "#f5c15c", flash: "#ffffff" };
  const IDENT = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const DEFAULT_CAM = { yaw: Math.PI / 2 - 0.55, pitch: 0.28, dist: 3.4, px: 0, py: 0 };
  const cam = Object.assign({}, DEFAULT_CAM);

  let profile = newProfile("Default");
  let profileNames = [];
  let profileReady = false;
  const live = {};
  let lastR = {};
  let listenSlot = "";
  let active = false;
  let polling = false;
  let rafId = 0;
  let cssW = 800, cssH = 500, dpr = 1;
  let uiTimer = 0;
  let saveTimer = 0;
  let cal = null;
  let trackers = [];
  const flashUntil = {};
  let poseCheck = false;
  let lastSig = "";

  function newProfile(name) {
    return { name: name, height_cm: 175, preset: "upper", slots: ["waist", "lUA", "lFA", "rUA", "rFA"], assign: {}, calib: {} };
  }

  function normalizeProfile(p, name) {
    const base = newProfile(name);
    const out = Object.assign(base, p || {});
    out.name = name;
    if (!PRESETS[out.preset]) out.preset = "upper";
    out.assign = out.assign && typeof out.assign === "object" ? out.assign : {};
    out.calib = out.calib && typeof out.calib === "object" ? out.calib : {};
    out.slots = Array.isArray(out.slots) ? out.slots.filter(function (s) { return SLOT_BY[s]; }) : base.slots;
    out.height_cm = Math.max(120, Math.min(220, Number(out.height_cm) || 175));
    return out;
  }

  function activeSlots(p) {
    const pr = PRESETS[p.preset];
    return pr.slots ? pr.slots : p.slots;
  }

  function slotKey(p, slot) { return p.assign[slot] || ""; }

  function boardId(key) { return key.split("|")[0]; }
  function linkName(key) { return key.indexOf("|usb") > 0 ? "USB" : "Wi-Fi"; }

  function calibOk(p, slot) {
    const c = p.calib[slot];
    return !!(c && c.pose === "i" && c.key && c.key === p.assign[slot] && c.rm && c.rm.length === 9);
  }

  function rmOf(c) {
    return [[c.rm[0], c.rm[1], c.rm[2]], [c.rm[3], c.rm[4], c.rm[5]], [c.rm[6], c.rm[7], c.rm[8]]];
  }

  function getLive(key) { return live[key] || null; }

  function boneMatrices(p) {
    const set = activeSlots(p);
    const R = {};
    const state = {};
    SLOTS.forEach(function (s) {
      const restR = s.parent ? mulMat(R[s.parent], REL[s.id]) : REST[s.id];
      if (set.indexOf(s.id) < 0) {
        R[s.id] = restR;
        state[s.id] = "untracked";
        return;
      }
      const key = slotKey(p, s.id);
      const d = key ? getLive(key) : null;
      if (!d) {
        R[s.id] = lastR[s.id] || restR;
        state[s.id] = key ? "lost" : "unassigned";
        return;
      }
      const c = p.calib[s.id];
      let m;
      if (calibOk(p, s.id)) m = mulMat(mulMat(rotZ(-c.psi), quatMatrix(d.q)), rmOf(c));
      else m = mulMat(mulMat(quatMatrix(d.q), transposeM(nominal(s.id))), PC[s.id]);
      if (d.age > 1.0) {
        R[s.id] = lastR[s.id] || m;
        state[s.id] = "lost";
      } else {
        R[s.id] = m;
        lastR[s.id] = m;
        state[s.id] = calibOk(p, s.id) ? "ok" : "uncal";
      }
    });
    return { R: R, state: state };
  }

  function bodyDims(Hm) {
    return {
      H: Hm, ua: 0.186 * Hm, fa: 0.146 * Hm, hand: 0.09 * Hm, th: 0.245 * Hm, sh: 0.246 * Hm,
      footH: 0.039 * Hm, footL: 0.152 * Hm, torso: 0.288 * Hm, neck: 0.052 * Hm, headR: 0.065 * Hm,
      shoulderW: 0.259 * Hm, hipW: 0.191 * Hm, shoulderDrop: 0.03 * Hm
    };
  }

  function yawOnly(R) {
    const fx = R[0][1], fy = R[1][1];
    return rotZ(Math.atan2(-fx, fy));
  }

  function solvePose(R, P, legsTracked, forceZ) {
    const O = [0, 0, 0];
    const mv = applyMat;
    const neckBase = mv(R.waist, [0, 0, P.torso]);
    const neckTop = add(neckBase, mv(R.waist, [0, 0, P.neck]));
    const headC = add(neckTop, mv(R.waist, [0, 0, P.headR]));
    const nose = add(headC, mv(R.waist, [0, P.headR * 1.35, 0]));
    const lS = add(neckBase, mv(R.waist, [-P.shoulderW / 2, 0, -P.shoulderDrop]));
    const rS = add(neckBase, mv(R.waist, [P.shoulderW / 2, 0, -P.shoulderDrop]));
    const lE = add(lS, mv(R.lUA, [-P.ua, 0, 0]));
    const rE = add(rS, mv(R.rUA, [P.ua, 0, 0]));
    const lW = add(lE, mv(R.lFA, [-P.fa, 0, 0]));
    const rW = add(rE, mv(R.rFA, [P.fa, 0, 0]));
    const lH = add(lW, mv(R.lFA, [-P.hand, 0, 0]));
    const rH = add(rW, mv(R.rFA, [P.hand, 0, 0]));
    const lHip = mv(R.waist, [-P.hipW / 2, 0, 0]);
    const rHip = mv(R.waist, [P.hipW / 2, 0, 0]);
    const lK = add(lHip, mv(R.lTh, [0, 0, -P.th]));
    const rK = add(rHip, mv(R.rTh, [0, 0, -P.th]));
    const lA = add(lK, mv(R.lSh, [0, 0, -P.sh]));
    const rA = add(rK, mv(R.rSh, [0, 0, -P.sh]));
    const lToe = add(lA, mv(yawOnly(R.lSh), [0, P.footL, -P.footH]));
    const rToe = add(rA, mv(yawOnly(R.rSh), [0, P.footL, -P.footH]));
    const pts = { O: O, neckBase: neckBase, neckTop: neckTop, headC: headC, nose: nose, lS: lS, rS: rS, lE: lE, rE: rE, lW: lW, rW: rW, lH: lH, rH: rH, lHip: lHip, rHip: rHip, lK: lK, rK: rK, lA: lA, rA: rA, lToe: lToe, rToe: rToe };
    let z0 = P.th + P.sh + P.footH;
    if (legsTracked) z0 = -Math.min(lA[2] - P.footH, rA[2] - P.footH, lToe[2], rToe[2]);
    if (forceZ !== undefined) z0 = forceZ;
    const out = { z0: z0 };
    Object.keys(pts).forEach(function (k) { out[k] = [pts[k][0], pts[k][1], pts[k][2] + z0]; });
    return out;
  }

  function cameraBasis(c, H) {
    const cp = Math.cos(c.pitch);
    const f = norm3([-cp * Math.cos(c.yaw), -cp * Math.sin(c.yaw), -Math.sin(c.pitch)]);
    const r = norm3(cross(f, [0, 0, 1]));
    const u = cross(r, f);
    const t = [r[0] * c.px + u[0] * c.py, r[1] * c.px + u[1] * c.py, H * 0.52 + r[2] * c.px + u[2] * c.py];
    const pos = [t[0] - f[0] * c.dist, t[1] - f[1] * c.dist, t[2] - f[2] * c.dist];
    return { pos: pos, f: f, r: r, u: u };
  }

  const GHOST_SEGS = [
    ["waist", "O", "neckBase"], ["waist", "neckBase", "lS"], ["waist", "neckBase", "rS"], ["waist", "O", "lHip"], ["waist", "O", "rHip"],
    ["lUA", "lS", "lE"], ["lFA", "lE", "lW"], ["rUA", "rS", "rE"], ["rFA", "rE", "rW"],
    ["lTh", "lHip", "lK"], ["lSh", "lK", "lA"], ["rTh", "rHip", "rK"], ["rSh", "rK", "rA"]
  ];
  const SEGS = [
    ["waist", "O", "neckBase", 5], ["waist", "neckBase", "neckTop", 4], ["waist", "neckBase", "lS", 4], ["waist", "neckBase", "rS", 4],
    ["waist", "O", "lHip", 4], ["waist", "O", "rHip", 4],
    ["lUA", "lS", "lE", 5], ["lFA", "lE", "lW", 5], ["rUA", "rS", "rE", 5], ["rFA", "rE", "rW", 5],
    ["lTh", "lHip", "lK", 5], ["lSh", "lK", "lA", 5], ["rTh", "rHip", "rK", 5], ["rSh", "rK", "rA", 5]
  ];
  const JOINTS = [["lUA", "lS"], ["rUA", "rS"], ["lFA", "lE"], ["rFA", "rE"], ["lFA", "lW"], ["rFA", "rW"], ["lTh", "lHip"], ["rTh", "rHip"], ["lSh", "lK"], ["rSh", "rK"], ["lSh", "lA"], ["rSh", "rA"]];

  function drawScene(g, w, h, d, fr, wantGhost) {
    const pose = fr.pose, P = fr.P, states = fr.bm.state;
    g.setTransform(d, 0, 0, d, 0, 0);
    const gr = g.createRadialGradient(w / 2, h * 0.6, 20, w / 2, h * 0.6, Math.max(w, h) * 0.8);
    gr.addColorStop(0, "#3a3a3a");
    gr.addColorStop(1, "#262626");
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);

    const b = cameraBasis(cam, P.H);
    const focal = Math.min(w, h * 1.25) * 1.25;
    function cz(p) { return dot(sub(p, b.pos), b.f); }
    function proj(p) {
      const dv = sub(p, b.pos);
      const z = Math.max(dot(dv, b.f), 0.05);
      return [w / 2 + focal * dot(dv, b.r) / z, h * 0.54 - focal * dot(dv, b.u) / z, z];
    }
    function line3(a, c2) {
      const za = cz(a), zc = cz(c2);
      const near = 0.15;
      if (za < near && zc < near) return null;
      let pa = a, pc = c2;
      if (za < near) { const t = (near - za) / (zc - za); pa = [a[0] + (c2[0] - a[0]) * t, a[1] + (c2[1] - a[1]) * t, a[2] + (c2[2] - a[2]) * t]; }
      if (zc < near) { const t = (near - zc) / (za - zc); pc = [c2[0] + (a[0] - c2[0]) * t, c2[1] + (a[1] - c2[1]) * t, c2[2] + (a[2] - c2[2]) * t]; }
      return [proj(pa), proj(pc)];
    }

    const N = 2.0;
    const step = 0.25;
    g.lineWidth = 1;
    for (let i = -N; i <= N + 1e-6; i += step) {
      const major = Math.abs(i) < 1e-6;
      g.strokeStyle = major ? "rgba(255,255,255,0.55)" : "rgba(200,200,205,0.28)";
      let s2 = line3([i, -N, 0], [i, N, 0]);
      if (s2) { g.beginPath(); g.moveTo(s2[0][0], s2[0][1]); g.lineTo(s2[1][0], s2[1][1]); g.stroke(); }
      s2 = line3([-N, i, 0], [N, i, 0]);
      if (s2) { g.beginPath(); g.moveTo(s2[0][0], s2[0][1]); g.lineTo(s2[1][0], s2[1][1]); g.stroke(); }
    }

    const now = performance.now();
    function dimHex(hex) {
      const n = parseInt(hex.slice(1), 16);
      const m = function (v) { return Math.round(v * 0.4 + 0x3a * 0.6).toString(16).padStart(2, "0"); };
      return "#" + m((n >> 16) & 255) + m((n >> 8) & 255) + m(n & 255);
    }
    function colorFor(slot) {
      if (flashUntil[slot] && flashUntil[slot] > now) return COLORS.flash;
      if (states[slot] === "lost") return COLORS.lost;
      const c0 = SLOT_COLOR[slot];
      return states[slot] === "untracked" || states[slot] === "unassigned" ? dimHex(c0) : c0;
    }
    function tracked(slot) { return states[slot] === "ok" || states[slot] === "uncal" || states[slot] === "lost"; }

    if (wantGhost && fr.ghost) {
      g.save();
      g.lineCap = "round";
      g.globalAlpha = 0.3;
      GHOST_SEGS.forEach(function (sg) {
        if (!tracked(sg[0])) return;
        const a = proj(fr.ghost[sg[1]]), c2 = proj(fr.ghost[sg[2]]);
        g.strokeStyle = "#ffffff";
        g.lineWidth = 14;
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(c2[0], c2[1]); g.stroke();
      });
      if (tracked("waist")) {
        const hp = proj(fr.ghost.headC);
        g.lineWidth = 8;
        g.strokeStyle = "#ffffff";
        g.beginPath(); g.arc(hp[0], hp[1], Math.max(8, P.headR * focal / hp[2]) + 3, 0, Math.PI * 2); g.stroke();
      }
      g.restore();
    }

    const items = [];
    SEGS.forEach(function (sg) {
      const a = pose[sg[1]], c2 = pose[sg[2]];
      items.push({ z: cz([(a[0] + c2[0]) / 2, (a[1] + c2[1]) / 2, (a[2] + c2[2]) / 2]), draw: function () {
        const pa = proj(a), pc = proj(c2);
        g.lineCap = "round";
        g.strokeStyle = colorFor(sg[0]);
        g.lineWidth = sg[3];
        g.beginPath(); g.moveTo(pa[0], pa[1]); g.lineTo(pc[0], pc[1]); g.stroke();
      } });
    });
    JOINTS.forEach(function (j) {
      const c0 = pose[j[1]];
      items.push({ z: cz(c0) - 0.02, draw: function () {
        const p = proj(c0);
        g.fillStyle = colorFor(j[0]);
        g.strokeStyle = "#1a1a1a";
        g.lineWidth = 2;
        g.beginPath(); g.arc(p[0], p[1], 5.5, 0, Math.PI * 2); g.fill(); g.stroke();
      } });
    });
    items.push({ z: cz(pose.headC), draw: function () {
      const p = proj(pose.headC), pn = proj(pose.nose);
      g.strokeStyle = colorFor("waist") === COLORS.flash ? COLORS.flash : COLORS.head;
      g.lineWidth = 4;
      g.lineCap = "round";
      g.beginPath(); g.arc(p[0], p[1], Math.max(8, P.headR * focal / p[2]), 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(p[0] + (pn[0] - p[0]) * 0.45, p[1] + (pn[1] - p[1]) * 0.45); g.stroke();
    } });
    items.sort(function (a, c2) { return c2.z - a.z; });
    items.forEach(function (it) { it.draw(); });

    g.fillStyle = "rgba(235,235,240,0.7)";
    g.font = "12px Roboto, Arial, sans-serif";
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    g.fillText("Grid 25 cm", 10, h - 10);
  }

  function currentFrame() {
    const p = profile;
    const P = bodyDims(p.height_cm / 100);
    const bm = boneMatrices(p);
    const set = activeSlots(p);
    const legsTracked = set.some(function (s) { return SLOT_BY[s].leg; });
    const pose = solvePose(bm.R, P, legsTracked);
    return { p: p, P: P, bm: bm, pose: pose };
  }

  function render() {
    const fr = currentFrame();
    const wantGhost = poseCheck || (cal && cal.showGhost);
    if (wantGhost) {
      const R = {};
      SLOTS.forEach(function (s) { R[s.id] = PC[s.id]; });
      fr.ghost = solvePose(R, fr.P, true, fr.pose.z0);
    }
    drawScene(ctx, cssW, cssH, dpr, fr, wantGhost);
    return fr;
  }

  function loop(ts) {
    if (!active) { rafId = 0; return; }
    render();
    rafId = requestAnimationFrame(loop);
  }

  function resize() {
    const fr = byId("skFrame");
    const w = Math.round(fr.clientWidth), h = Math.round(fr.clientHeight);
    if (w < 10 || h < 10) return;
    dpr = window.devicePixelRatio || 1;
    cssW = w;
    cssH = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  function applyQall(data) {
    const now = performance.now();
    const seen = {};
    Object.keys(data.boards).forEach(function (key) {
      const e = data.boards[key];
      seen[key] = true;
      let b = live[key];
      if (!b) {
        b = { q: e.q, age: e.age, rate: e.rate, trail: [], shakeUntil: 0, shaking: false };
        live[key] = b;
      } else {
        const ang = quatAngleDeg(b.q, e.q);
        b.trail.push({ t: now, a: ang });
        while (b.trail.length && now - b.trail[0].t > 600) b.trail.shift();
        b.q = e.q;
        b.age = e.age;
        b.rate = e.rate;
        let sum = 0;
        b.trail.forEach(function (x) { sum += x.a; });
        const shaking = sum > 100;
        if (shaking) b.shakeUntil = now + 1500;
        if (shaking && !b.shaking) onShake(key);
        b.shaking = shaking;
      }
    });
    Object.keys(live).forEach(function (key) {
      if (!seen[key]) { live[key].age = 99; live[key].rate = 0; }
    });
  }

  function onShake(key) {
    Object.keys(profile.assign).forEach(function (slot) {
      if (profile.assign[slot] === key) flashUntil[slot] = performance.now() + 1500;
    });
    if (listenSlot) {
      const slot = listenSlot;
      listenSlot = "";
      assignBoard(slot, key);
      announce("Board " + boardId(key) + " assigned to " + SLOT_BY[slot].label + ".");
      lastSig = "";
      buildAssign();
    }
  }

  async function poll() {
    if (polling) return;
    polling = true;
    while (active) {
      try {
        const r = await fetch("/api/qall", { cache: "no-store" });
        applyQall(await r.json());
      } catch (e) {}
      await new Promise(function (res) { setTimeout(res, 33); });
    }
    polling = false;
  }

  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async function () {
      try { await api("/api/profile/save", { name: profile.name, data: profile }); } catch (e) {}
    }, 500);
  }

  function assignBoard(slot, key) {
    Object.keys(profile.assign).forEach(function (s) {
      if (profile.assign[s] === key && s !== slot) delete profile.assign[s];
    });
    if (key) profile.assign[slot] = key; else delete profile.assign[slot];
    saveSoon();
  }

  function trackedSlots(p) {
    return activeSlots(p).filter(function (s) { return !!slotKey(p, s); });
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function setCalUi(running) {
    byId("skCalRun").hidden = !running;
    byId("skCalFull").disabled = running;
    byId("skCalQuick").disabled = running;
  }

  async function runCalibration(quick) {
    byId("skCalError").textContent = "";
    byId("skCalResult").textContent = "";
    let slots = trackedSlots(profile);
    const problems = [];
    if (!slots.length) problems.push("Assign at least one board first.");
    slots.forEach(function (s) {
      const key = slotKey(profile, s);
      const d = live[key];
      if (!d || d.age > 1) problems.push(SLOT_BY[s].label + ": board " + boardId(key) + " has no signal.");
    });
    if (quick) {
      const ok = slots.filter(function (s) { return calibOk(profile, s); });
      if (!ok.length) problems.push("Calibrate first.");
      slots = ok;
    }
    if (problems.length) {
      byId("skCalError").textContent = problems.join(" ");
      return;
    }
    cal = { cancel: false, showGhost: true };
    setCalUi(true);
    const msg = byId("skCalMsg");
    const secEl = byId("skCalSec");
    const bar = byId("skCalBar");
    const lead = 5;
    const hold = quick ? 2 : 4;
    msg.textContent = "Stand straight facing forward, arms relaxed at your sides, palms toward your legs. Capture starts in " + lead + " seconds.";
    announce(msg.textContent);
    const t0 = performance.now();
    while (!cal.cancel) {
      const left = lead - (performance.now() - t0) / 1000;
      if (left <= 0) break;
      secEl.textContent = String(Math.ceil(left));
      bar.firstElementChild.style.width = (100 * (1 - left / lead) * 0.4) + "%";
      await sleep(100);
    }
    if (cal.cancel) { finishCal("Cancelled."); return; }
    msg.textContent = "Hold still.";
    announce("Hold still.");
    try { beep(880, 0.12); } catch (e) {}
    const samples = {};
    slots.forEach(function (s) { samples[s] = []; });
    const t1 = performance.now();
    while (!cal.cancel) {
      const el = (performance.now() - t1) / 1000;
      if (el >= hold) break;
      secEl.textContent = String(Math.ceil(hold - el));
      bar.firstElementChild.style.width = (40 + 60 * el / hold) + "%";
      slots.forEach(function (s) {
        const d = live[slotKey(profile, s)];
        if (d) samples[s].push(d.q.slice());
      });
      await sleep(33);
    }
    if (cal.cancel) { finishCal("Cancelled."); return; }

    const results = {};
    const fails = [];
    let worst = 0, worstSlot = "";
    slots.forEach(function (s) {
      const arr = samples[s];
      if (arr.length < 10) { fails.push(SLOT_BY[s].label + ": not enough data."); return; }
      const mean = meanQuat(arr);
      let dev = 0;
      arr.forEach(function (q) { dev = Math.max(dev, quatAngleDeg(q, mean)); });
      if (dev > 6) { fails.push(SLOT_BY[s].label + " moved (" + dev.toFixed(1) + " degrees)."); return; }
      const RsT = quatMatrix(mean);
      if (quick) {
        const c = profile.calib[s];
        const W = mulMat(mulMat(RsT, rmOf(c)), transposeM(PC[s]));
        const psi = matYaw(W);
        const off = matAngleDeg(mulMat(rotZ(-psi), W));
        if (off > 25) { fails.push(SLOT_BY[s].label + " is not in the standing pose (off by " + off.toFixed(0) + " degrees). Calibrate again."); return; }
        results[s] = { pose: "i", psi: psi, rm: c.rm, key: c.key, time: new Date().toISOString() };
        if (off > worst) { worst = off; worstSlot = s; }
      } else {
        const W = mulMat(mulMat(RsT, transposeM(nominal(s))), transposeM(PC[s]));
        const psi = matYaw(W);
        const off = matAngleDeg(mulMat(rotZ(-psi), W));
        if (off > 40) { fails.push(SLOT_BY[s].label + " looks strapped differently than the guide (off by " + off.toFixed(0) + " degrees). Chip facing away from the body, header end toward the head."); return; }
        const RM = mulMat(mulMat(transposeM(RsT), rotZ(psi)), PC[s]);
        results[s] = { pose: "i", psi: psi, rm: [RM[0][0], RM[0][1], RM[0][2], RM[1][0], RM[1][1], RM[1][2], RM[2][0], RM[2][1], RM[2][2]], key: slotKey(profile, s), time: new Date().toISOString() };
        if (off > worst) { worst = off; worstSlot = s; }
      }
    });
    if (fails.length) {
      finishCal("", fails.join(" "));
      return;
    }
    Object.keys(results).forEach(function (s) { profile.calib[s] = results[s]; });
    lastR = {};
    saveSoon();
    const n = Object.keys(results).length;
    const txt = (quick ? "Re-zeroed " : "Calibrated ") + n + (n === 1 ? " board." : " boards.") + (worstSlot ? " Largest difference from the strap guide: " + worst.toFixed(0) + " degrees (" + SLOT_BY[worstSlot].label + ")." : "");
    finishCal(txt);
    announce(txt);
    try { beep(660, 0.15); } catch (e) {}
  }

  function finishCal(okText, errText) {
    cal = null;
    setCalUi(false);
    byId("skCalResult").textContent = okText || "";
    byId("skCalError").textContent = errText || "";
    if (errText) announce(errText);
    byId("skCalBar").firstElementChild.style.width = "0%";
  }

  function clearCalibration() {
    profile.calib = {};
    lastR = {};
    saveSoon();
  }

  function slotStatusText(p, slot) {
    const key = slotKey(p, slot);
    if (!key) return "No board";
    const d = getLive(key);
    const tr = trackers.find(function (t) { return t.key === key; });
    if (!tr && !d) return "Not detected";
    if (!d || d.age > 1) return "No signal";
    return d.rate + " Hz" + (calibOk(p, slot) ? "" : " \u00b7 not calibrated");
  }

  function trackerLabel(t) { return t.id + (t.source === "usb" ? " USB" : ""); }

  function buildSlots() {
    const ul = byId("skSlots");
    const set = activeSlots(profile);
    ul.replaceChildren();
    set.forEach(function (sid) {
      const s = SLOT_BY[sid];
      const li = document.createElement("li");
      li.className = "slot";
      li.dataset.slot = sid;
      const lab = document.createElement("span");
      lab.className = "slot-label";
      const name = document.createElement("span");
      name.className = "slot-name";
      const dotEl = document.createElement("span");
      dotEl.className = "slot-dot";
      dotEl.style.setProperty("--dot", SLOT_COLOR[sid]);
      dotEl.setAttribute("aria-hidden", "true");
      name.append(dotEl, document.createTextNode(s.short));
      const st = document.createElement("span");
      st.className = "slot-state";
      lab.append(name, st);
      const sel = document.createElement("select");
      sel.setAttribute("aria-label", "Board for " + s.label);
      const none = document.createElement("option");
      none.value = "";
      none.textContent = "None";
      sel.appendChild(none);
      trackers.forEach(function (t) {
        const o = document.createElement("option");
        o.value = t.key;
        o.textContent = trackerLabel(t);
        sel.appendChild(o);
      });
      const cur = profile.assign[sid] || "";
      if (cur && !trackers.some(function (t) { return t.key === cur; })) {
        const o = document.createElement("option");
        o.value = cur;
        o.textContent = boardId(cur) + " offline";
        sel.appendChild(o);
      }
      sel.value = cur;
      sel.addEventListener("change", function () {
        assignBoard(sid, sel.value);
        lastSig = "";
        buildAssign();
      });
      const sh = document.createElement("button");
      sh.type = "button";
      sh.className = "icon-sm";
      sh.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M0 15h2V9H0v6zm3 2h2V7H3v10zm19-8v6h2V9h-2zm-3 8h2V7h-2v10zM16.5 3h-9C6.67 3 6 3.67 6 4.5v15c0 .83.67 1.5 1.5 1.5h9c.83 0 1.5-.67 1.5-1.5v-15c0-.83-.67-1.5-1.5-1.5zM16 19H8V5h8v14z"/></svg>';
      sh.setAttribute("aria-pressed", listenSlot === sid ? "true" : "false");
      sh.setAttribute("aria-label", "Shake to assign " + s.label);
      sh.title = "Shake to assign";
      sh.addEventListener("click", function () {
        listenSlot = listenSlot === sid ? "" : sid;
        if (listenSlot) announce("Shake the board you want for " + s.label + ".");
        lastSig = "";
        buildAssign();
        const nb = ul.querySelector('[data-slot="' + sid + '"] button');
        if (nb) nb.focus();
      });
      li.append(lab, sel, sh);
      ul.appendChild(li);
    });
    byId("skAssignCount").textContent = trackedSlots(profile).length + " of " + set.length;
  }

  function buildChips() {
    const ul = byId("skBoardChips");
    ul.replaceChildren();
    trackers.forEach(function (t) {
      const li = document.createElement("li");
      li.className = "board-chip";
      li.dataset.key = t.key;
      li.textContent = trackerLabel(t);
      ul.appendChild(li);
    });
  }

  function buildAssign() {
    buildSlots();
    buildChips();
  }

  function buildCustomList() {
    const box = byId("skCustomList");
    box.replaceChildren();
    SLOTS.forEach(function (s) {
      const lab = document.createElement("label");
      lab.className = "opt compact";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = profile.slots.indexOf(s.id) >= 0;
      cb.addEventListener("change", function () {
        const set = new Set(profile.slots);
        if (cb.checked) set.add(s.id); else set.delete(s.id);
        profile.slots = SLOTS.map(function (x) { return x.id; }).filter(function (id) { return set.has(id); });
        saveSoon();
        lastSig = "";
        buildAssign();
      });
      lab.append(cb, document.createTextNode(s.label));
      box.appendChild(lab);
    });
  }

  function syncProfileUi() {
    byId("skHeight").value = String(profile.height_cm);
    doc.querySelectorAll('input[name="skPreset"]').forEach(function (r) { r.checked = r.value === profile.preset; });
    byId("skCustomSlots").hidden = profile.preset !== "custom";
    buildCustomList();
    buildAssign();
    const sel = byId("skProfile");
    sel.replaceChildren();
    profileNames.forEach(function (n) {
      const o = document.createElement("option");
      o.value = n;
      o.textContent = n;
      sel.appendChild(o);
    });
    sel.value = profile.name;
    byId("skDelete").disabled = profileNames.length < 2;
  }

  async function selectProfile(name) {
    try {
      const d = await api("/api/profile?name=" + encodeURIComponent(name));
      profile = normalizeProfile(d.profile, name);
    } catch (e) {
      profile = newProfile(name);
    }
    try { localStorage.setItem("imuSkProfile", profile.name); } catch (e) {}
    lastR = {};
    listenSlot = "";
    lastSig = "";
    syncProfileUi();
  }

  async function initProfiles() {
    try {
      const d = await api("/api/profiles");
      profileNames = d.profiles;
    } catch (e) { profileNames = []; }
    if (!profileNames.length) {
      profile = newProfile("Default");
      try { await api("/api/profile/save", { name: "Default", data: profile }); } catch (e) {}
      profileNames = ["Default"];
    }
    let want = "";
    try { want = localStorage.getItem("imuSkProfile") || ""; } catch (e) {}
    if (profileNames.indexOf(want) < 0) want = profileNames[0];
    await selectProfile(want);
    profileReady = true;
  }

  function setPreset(value) {
    profile.preset = value;
    byId("skCustomSlots").hidden = value !== "custom";
    lastSig = "";
    listenSlot = "";
    buildAssign();
    saveSoon();
  }

  function describeState(fr) {
    const p = fr.p;
    const set = activeSlots(p);
    const states = fr.bm.state;
    let ok = 0, lost = 0, uncal = 0;
    set.forEach(function (s) {
      if (states[s] === "ok") ok++;
      else if (states[s] === "uncal") { ok++; uncal++; }
      else if (states[s] === "lost") lost++;
    });
    const label = PRESETS[p.preset].label;
    let txt = label + ": " + ok + " of " + set.length + " boards receiving.";
    if (lost) txt += " " + lost + (lost === 1 ? " board has" : " boards have") + " no signal and " + (lost === 1 ? "is" : "are") + " held in place.";
    const times = Object.keys(p.calib).map(function (s) { return p.calib[s].time; }).filter(Boolean).sort();
    if (!ok) txt += " Assign boards to begin.";
    else if (uncal || !times.length) txt += " Not calibrated yet.";
    else {
      const mins = Math.round((Date.now() - new Date(times[times.length - 1]).getTime()) / 60000);
      txt += " Last calibrated " + (mins < 1 ? "just now" : mins + (mins === 1 ? " minute ago" : " minutes ago")) + ".";
    }
    return txt;
  }

  function refreshUi(fr) {
    const p = fr.p;
    byId("skText").textContent = describeState(fr);
    const set = activeSlots(p);
    let n = 0;
    set.forEach(function (s) { if (fr.bm.state[s] === "ok" || fr.bm.state[s] === "uncal") n++; });
    byId("skBadge").textContent = PRESETS[p.preset].label + " · " + n + "/" + set.length;

    doc.querySelectorAll("#skSlots .slot").forEach(function (li) {
      li.querySelector(".slot-state").textContent = slotStatusText(p, li.dataset.slot);
    });
    const now = performance.now();
    doc.querySelectorAll("#skSlots .slot").forEach(function (li) {
      const k = slotKey(p, li.dataset.slot);
      const d = k ? live[k] : null;
      li.classList.toggle("flash", !!(d && d.shakeUntil > now) || !!(flashUntil[li.dataset.slot] && flashUntil[li.dataset.slot] > now));
    });
    doc.querySelectorAll("#skBoardChips .board-chip").forEach(function (li) {
      const d = live[li.dataset.key];
      li.classList.toggle("flash", !!(d && d.shakeUntil > now));
    });

    const list = byId("skErrList");
    if (poseCheck) {
      const rows = [];
      set.forEach(function (s) {
        const st = fr.bm.state[s];
        if (st === "ok" || st === "lost") rows.push({ s: s, err: matAngleDeg(mulMat(fr.bm.R[s], transposeM(PC[s]))), lost: st === "lost" });
      });
      list.replaceChildren();
      if (!rows.length) {
        const li = document.createElement("li");
        li.className = "secondary";
        li.textContent = "Calibrate first.";
        list.appendChild(li);
      }
      rows.forEach(function (r) {
        const li = document.createElement("li");
        li.className = r.err < 8 ? "e-ok" : (r.err < 20 ? "e-warn" : "e-bad");
        li.textContent = SLOT_BY[r.s].label + ": " + r.err.toFixed(0) + " degrees" + (r.lost ? " (no signal)" : "");
        list.appendChild(li);
      });
    } else {
      list.replaceChildren();
    }

  }

  function onState(state) {
    trackers = state.trackers || [];
    const sig = trackers.map(function (t) { return t.key; }).join(",") + "|" + profile.preset + "|" + JSON.stringify(profile.assign) + "|" + profile.slots.join(",");
    if (sig !== lastSig && profileReady && !doc.activeElement.closest("#skSlots")) {
      lastSig = sig;
      buildAssign();
    }
  }

  function setActive(on) {
    if (on === active) return;
    active = on;
    if (on) {
      resize();
      if (!profileReady) initProfiles();
      if (!rafId) rafId = requestAnimationFrame(loop);
      poll();
      uiTimer = setInterval(function () { refreshUi(currentFrame()); }, 250);
    } else {
      clearInterval(uiTimer);
    }
  }

  let drag = null;
  canvas.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  canvas.addEventListener("pointerdown", function (e) {
    drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey || e.button === 1 };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", function (e) {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (drag.pan) {
      const k = cam.dist / 900;
      cam.px = Math.max(-2, Math.min(2, cam.px - dx * k));
      cam.py = Math.max(-2, Math.min(2, cam.py + dy * k));
    } else {
      cam.yaw -= dx * 0.008;
      cam.pitch = Math.max(-1.45, Math.min(1.5, cam.pitch + dy * 0.008));
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
  });
  function endDrag() { drag = null; }
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  function zoom(f) {
    cam.dist = Math.max(1.2, Math.min(9, cam.dist * f));
    byId("skRange").value = String(Math.round(340 / cam.dist));
  }
  canvas.addEventListener("wheel", function (e) {
    e.preventDefault();
    zoom(e.deltaY > 0 ? 1.1 : 0.91);
  }, { passive: false });
  canvas.addEventListener("keydown", function (e) {
    const step = 0.08;
    let used = true;
    if (e.shiftKey && e.key.indexOf("Arrow") === 0) {
      const k = cam.dist / 20;
      if (e.key === "ArrowLeft") cam.px = Math.max(-2, cam.px - k);
      else if (e.key === "ArrowRight") cam.px = Math.min(2, cam.px + k);
      else if (e.key === "ArrowUp") cam.py = Math.min(2, cam.py + k);
      else cam.py = Math.max(-2, cam.py - k);
    }
    else if (e.key === "ArrowLeft") cam.yaw += step;
    else if (e.key === "ArrowRight") cam.yaw -= step;
    else if (e.key === "ArrowUp") cam.pitch = Math.min(1.5, cam.pitch + step);
    else if (e.key === "ArrowDown") cam.pitch = Math.max(-1.45, cam.pitch - step);
    else if (e.key === "+" || e.key === "=") zoom(0.9);
    else if (e.key === "-" || e.key === "_") zoom(1.1);
    else if (e.key === "Home") { Object.assign(cam, DEFAULT_CAM); zoom(1); }
    else used = false;
    if (used) e.preventDefault();
  });

  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(function () { if (active) resize(); }).observe(byId("skFrame"));
  }
  window.addEventListener("resize", function () { if (active) resize(); });

  const menu = makePopover(byId("skMenuBtn"), byId("skMenu"), function () { doc.querySelector('#skMenu [role="menuitem"]').focus(); });
  makePopover(byId("skZoomBtn"), byId("skZoom"), function () { byId("skRange").focus(); });
  const VIEWS = {
    default: [DEFAULT_CAM.yaw, DEFAULT_CAM.pitch],
    front: [Math.PI / 2, 0.08],
    back: [-Math.PI / 2, 0.08],
    left: [Math.PI, 0.08],
    right: [0, 0.08],
    top: [Math.PI / 2, 1.5]
  };
  doc.querySelectorAll("#skMenu [data-view]").forEach(function (b) {
    b.addEventListener("click", function () {
      const v = VIEWS[b.dataset.view];
      cam.yaw = v[0];
      cam.pitch = v[1];
      cam.px = 0;
      cam.py = 0;
      if (b.dataset.view === "default") { cam.dist = DEFAULT_CAM.dist; zoom(1); }
      menu.close(true);
    });
  });
  byId("skIn").addEventListener("click", function () { zoom(0.85); });
  byId("skOut").addEventListener("click", function () { zoom(1.18); });
  byId("skRange").addEventListener("input", function (e) { cam.dist = 340 / Math.max(25, Number(e.target.value)); });

  byId("skFull").addEventListener("click", function () {
    try {
      if (doc.fullscreenElement) doc.exitFullscreen(); else byId("skFrame").requestFullscreen();
    } catch (e) {}
  });
  function setDock(hidden) {
    byId("panel-skeleton").classList.toggle("nodock", hidden);
    const b = byId("skDockBtn");
    b.setAttribute("aria-pressed", hidden ? "true" : "false");
    b.setAttribute("aria-label", hidden ? "Show side panel" : "Hide side panel");
    setTimeout(resize, 30);
  }
  byId("skDockBtn").addEventListener("click", function () { setDock(!byId("panel-skeleton").classList.contains("nodock")); });

  byId("skProfile").addEventListener("change", function (e) { selectProfile(e.target.value); });
  byId("skHeight").addEventListener("change", function (e) {
    profile.height_cm = Math.max(120, Math.min(220, Number(e.target.value) || 175));
    e.target.value = String(profile.height_cm);
    saveSoon();
  });
  doc.querySelectorAll('input[name="skPreset"]').forEach(function (r) {
    r.addEventListener("change", function () { if (r.checked) setPreset(r.value); });
  });

  const newDialog = byId("skNewDialog");
  byId("skNew").addEventListener("click", function () {
    byId("skNewName").value = "";
    byId("skNewError").textContent = "";
    newDialog.showModal();
    byId("skNewName").focus();
  });
  byId("skNewCancel").addEventListener("click", function () { newDialog.close(); });
  byId("skNewForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    const name = byId("skNewName").value.trim();
    try {
      const fresh = newProfile(name);
      await api("/api/profile/save", { name: name, data: fresh });
      const d = await api("/api/profiles");
      profileNames = d.profiles;
      newDialog.close();
      await selectProfile(name);
    } catch (err) {
      byId("skNewError").textContent = err.message;
    }
  });
  const delDialog = byId("skDelDialog");
  byId("skDelete").addEventListener("click", function () {
    byId("skDelText").textContent = "Delete the profile " + profile.name + "? Its assignments and calibration are lost.";
    delDialog.showModal();
  });
  byId("skDelCancel").addEventListener("click", function () { delDialog.close(); });
  byId("skDelOk").addEventListener("click", async function () {
    const name = profile.name;
    try {
      await api("/api/profile/delete", { name: name });
      const d = await api("/api/profiles");
      profileNames = d.profiles;
      delDialog.close();
      await selectProfile(profileNames[0] || "Default");
    } catch (err) {
      delDialog.close();
    }
  });

  byId("skCalFull").addEventListener("click", function () { runCalibration(false); });
  byId("skCalQuick").addEventListener("click", function () { runCalibration(true); });
  byId("skCalCancel").addEventListener("click", function () { if (cal) cal.cancel = true; });
  byId("skPoseCheck").addEventListener("change", function (e) { poseCheck = e.target.checked; });
  bindDockToggles(byId("panel-skeleton"), "imuSkSec_");

  return {
    setActive: setActive,
    onState: onState,
    resize: resize,
    api: {
      profile: function () { return profile; },
      live: function () { return live; },
      frame: currentFrame,
      slots: SLOTS,
      nominal: nominal,
      calibrate: runCalibration,
      setView: function (y, p, d) { cam.yaw = y; cam.pitch = p; if (d) cam.dist = d; },
      setPreset: setPreset,
      assign: assignBoard,
      rebuild: function () { lastSig = ""; buildAssign(); syncProfileUi(); },
      matYaw: matYaw,
      clearCalibration: clearCalibration,
      ready: function () { return profileReady; }
    }
  };
})();

function renderSkeleton() {
  if (S) SK.onState(S);
}
