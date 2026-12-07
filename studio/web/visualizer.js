const VZ = (function () {
  const doc = document;
  const byId = function (i) { return doc.getElementById(i); };
  const canvas = byId("vizCanvas");
  const ctx = canvas.getContext("2d");
  const HOVER = 26;
  const DEFAULT_CAM = { yaw: -0.55, pitch: 0.5, dist: 105, px: 0, py: 0 };
  const THUMB_CAM = { yaw: -0.55, pitch: 0.5, dist: 96, px: 0, py: 0 };
  const IDENT = [1, 0, 0, 0];
  const opts = { pins: true, labels: true, axLabels: true, shadow: true };
  const THUMB_OPTS = { pins: true, labels: false, axLabels: false, shadow: false };
  const cam = Object.assign({}, DEFAULT_CAM);
  const boards = {};
  const thumbs = {};
  const textures = {};
  const footprints = [];
  let selectedKey = "";
  let active = false;
  let polling = false;
  let rafId = 0;
  let lastFrame = 0;
  let cssW = 800;
  let cssH = 500;
  let dpr = 1;
  let uiTimer = 0;
  let thumbTimer = 0;
  let termOpen = false;

  function norm3(v) {
    const n = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / n, v[1] / n, v[2] / n];
  }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  const L_DIR = norm3([-0.4, -0.5, 0.8]);

  function quatMatrix(q) {
    const w = q[0], x = q[1], y = q[2], z = q[3];
    return [
      [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
      [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
      [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]
    ];
  }
  function mulMat(a, b) {
    const r = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i][j] += a[i][k] * b[k][j];
    return r;
  }
  function applyMat(m, v) {
    return [
      m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
      m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
      m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]
    ];
  }
  function rotZ(a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
  }
  function eulerDeg(q) {
    const w = q[0], x = q[1], y = q[2], z = q[3];
    const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
    const pitch = Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x))));
    const yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
    return [roll * 180 / Math.PI, pitch * 180 / Math.PI, yaw * 180 / Math.PI];
  }
  function wrap180(a) {
    while (a > 180) a -= 360;
    while (a < -180) a += 360;
    return a;
  }

  function box(cx, cy, cz, sx, sy, sz, color) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const f = [];
    function quad(n, pts) { f.push({ n: n, v: pts, c: color }); }
    quad([0, 0, 1], [[cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz]]);
    quad([0, 0, -1], [[cx - hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx - hx, cy - hy, cz - hz]]);
    quad([1, 0, 0], [[cx + hx, cy - hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz + hz], [cx + hx, cy - hy, cz + hz]]);
    quad([-1, 0, 0], [[cx - hx, cy + hy, cz - hz], [cx - hx, cy - hy, cz - hz], [cx - hx, cy - hy, cz + hz], [cx - hx, cy + hy, cz + hz]]);
    quad([0, 1, 0], [[cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz + hz], [cx + hx, cy + hy, cz + hz]]);
    quad([0, -1, 0], [[cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz + hz], [cx - hx, cy - hy, cz + hz]]);
    return { faces: f, center: [cx, cy, cz] };
  }

  function disc(cx, cy, z, r, color, up) {
    const pts = [];
    const n = 20;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a), z]);
    }
    return { faces: [{ n: [0, 0, up ? 1 : -1], v: pts, c: color }], center: [cx, cy, z] };
  }

  const PCB_TOP = [34, 98, 196];
  const PCB_BOT = [27, 80, 168];
  const PCB_SIDE = [20, 58, 128];
  const GOLD = [214, 178, 76];
  const DARK = [26, 26, 28];
  const TAN = [196, 176, 138];
  const ZT = 0.6;
  const ZB = -0.6;

  function textTexture(key, text, font, w, h) {
    if (textures[key]) return textures[key];
    const c = doc.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    g.fillStyle = "#f2f2f2";
    g.font = font;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, w / 2, h / 2 + 2);
    textures[key] = c;
    return c;
  }

  function fpRect(name, x0, x1, y0, y1) { footprints.push({ name: name, t: "r", x0: x0, x1: x1, y0: y0, y1: y1 }); }
  function fpCircle(name, x, y, r) { footprints.push({ name: name, t: "c", x: x, y: y, r: r }); }
  function fpBox(name, cx, cy, sx, sy) { fpRect(name, cx - sx / 2, cx + sx / 2, cy - sy / 2, cy + sy / 2); }

  function buildModel() {
    const slab = [];
    const pcb = box(0, 0, 0, 15.5, 20, 1.2, PCB_SIDE);
    pcb.faces[0].c = PCB_TOP;
    pcb.faces[1].c = PCB_BOT;
    slab.push(pcb);

    const names = ["INT", "AD0", "XCL", "XDA", "SDA", "SCL", "GND", "VCC"];
    const topDecals = [];
    const botDecals = [];
    for (let i = 0; i < 8; i++) {
      const y = (i - 3.5) * 2.54;
      topDecals.push(disc(-6.45, y, ZT + 0.02, 1.0, GOLD, true));
      topDecals.push(disc(-6.45, y, ZT + 0.04, 0.45, DARK, true));
      botDecals.push(disc(-6.45, y, ZB - 0.02, 1.0, GOLD, false));
      botDecals.push(disc(-6.45, y, ZB - 0.04, 0.45, DARK, false));
      fpCircle("pad " + names[i], -6.45, y, 1.0);
    }
    [-7.6, 7.6].forEach(function (y) {
      topDecals.push(disc(5.45, y, ZT + 0.02, 2.1, GOLD, true));
      topDecals.push(disc(5.45, y, ZT + 0.04, 1.6, DARK, true));
      botDecals.push(disc(5.45, y, ZB - 0.02, 2.1, GOLD, false));
      botDecals.push(disc(5.45, y, ZB - 0.04, 1.6, DARK, false));
      fpCircle("hole " + y, 5.45, y, 2.1);
    });

    const comps = [];
    function part(name, cx, cy, sx, sy, sz, color) {
      comps.push(box(cx, cy, ZT + sz / 2, sx, sy, sz, color));
      fpBox(name, cx, cy, sx, sy);
    }
    part("chip", 0.5, 0, 4, 4, 0.9, [24, 24, 26]);
    part("regulator", 0.6, 8.3, 3.0, 1.8, 1.0, [30, 30, 32]);
    part("tantalum cap", 4.4, 2.0, 2.8, 3.5, 1.4, [226, 170, 26]);
    part("R1", -0.4, 4.6, 1.6, 0.8, 0.5, TAN);
    part("R2", -0.4, -4.6, 1.6, 0.8, 0.5, TAN);
    part("C1", 3.2, -3.6, 0.8, 1.6, 0.5, TAN);
    part("C2", 2.6, 5.0, 0.8, 1.6, 0.5, TAN);
    part("C3", 1.0, -7.0, 1.6, 0.8, 0.5, TAN);
    part("LED", 2.6, -8.8, 1.0, 0.6, 0.4, [236, 226, 226]);

    const body = box(-6.45, 0, ZB - 1.25, 2.54, 20.32, 2.5, [18, 18, 20]);
    const pins = [];
    for (let i = 0; i < 8; i++) {
      pins.push(box(-6.45, (i - 3.5) * 2.54, ZB - 2.5 - 3.0, 0.64, 0.64, 6.0, GOLD));
    }

    const texts = [];
    texts.push({
      tex: textTexture("name", "MPU-6050", "bold 46px Arial, sans-serif", 320, 72),
      o: [6.1, -4.5, ZT + 0.06], u: [0, 1, 0], v: [1, 0, 0], wm: 9, hm: 1.3, side: 1, pin: false
    });
    fpRect("text MPU-6050", 6.1, 7.4, -4.5, 4.5);
    names.forEach(function (t, i) {
      const y = (i - 3.5) * 2.54;
      texts.push({
        tex: textTexture("pin" + t, t, "bold 40px Arial, sans-serif", 160, 56),
        o: [-4.9, y + 0.6, ZT + 0.06], u: [1, 0, 0], v: [0, -1, 0], wm: 3.0, hm: 1.2, side: 1, pin: true
      });
      fpRect("label " + t, -4.9, -1.9, y - 0.6, y + 0.6);
    });

    return { slab: slab, topDecals: topDecals, botDecals: botDecals, comps: comps, body: body, pins: pins, texts: texts };
  }
  const model = buildModel();

  function circleRect(c, r) {
    const nx = Math.max(r.x0, Math.min(c.x, r.x1));
    const ny = Math.max(r.y0, Math.min(c.y, r.y1));
    return Math.hypot(c.x - nx, c.y - ny) < c.r;
  }
  function overlapPair(a, b) {
    if (a.t === "r" && b.t === "r") return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
    if (a.t === "c" && b.t === "c") return Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r;
    return a.t === "c" ? circleRect(a, b) : circleRect(b, a);
  }
  function overlaps() {
    const out = [];
    for (let i = 0; i < footprints.length; i++) {
      for (let j = i + 1; j < footprints.length; j++) {
        if (overlapPair(footprints[i], footprints[j])) out.push(footprints[i].name + " / " + footprints[j].name);
      }
    }
    const edge = footprints.filter(function (f) {
      return f.t === "r" ? (f.x0 < -7.75 || f.x1 > 7.75 || f.y0 < -10 || f.y1 > 10) : (f.x - f.r < -7.75 || f.x + f.r > 7.75 || f.y - f.r < -10 || f.y + f.r > 10);
    });
    edge.forEach(function (f) { out.push(f.name + " past board edge"); });
    return out;
  }

  function cameraBasis(c) {
    const cp = Math.cos(c.pitch);
    const f = norm3([-cp * Math.cos(c.yaw), -cp * Math.sin(c.yaw), -Math.sin(c.pitch)]);
    const r = norm3(cross(f, [0, 0, 1]));
    const u = cross(r, f);
    const t = [r[0] * c.px + u[0] * c.py, r[1] * c.px + u[1] * c.py, HOVER + r[2] * c.px + u[2] * c.py];
    const pos = [t[0] - f[0] * c.dist, t[1] - f[1] * c.dist, t[2] - f[2] * c.dist];
    return { pos: pos, f: f, r: r, u: u };
  }

  function makeProjector(b, w, h) {
    const focal = Math.min(w, h * 1.25) * 1.25;
    return function (p) {
      const d = sub(p, b.pos);
      const z = Math.max(dot(d, b.f), 1);
      return [w / 2 + focal * dot(d, b.r) / z, h * 0.52 - focal * dot(d, b.u) / z, z];
    };
  }

  function shade(c, nw) {
    const k = 0.38 + 0.62 * Math.max(0, dot(nw, L_DIR));
    return "rgb(" + Math.min(255, Math.round(c[0] * k)) + "," + Math.min(255, Math.round(c[1] * k)) + "," + Math.min(255, Math.round(c[2] * k)) + ")";
  }

  function drawFaces(g, items, tf, proj, camPos) {
    const info = items.map(function (it) {
      return { it: it, z: proj(tf(it.center))[2] };
    });
    info.sort(function (a, b) { return b.z - a.z; });
    info.forEach(function (e) {
      const faces = [];
      e.it.faces.forEach(function (f) {
        const nw = applyMat(tf.R, f.n);
        if (dot(nw, sub(camPos, tf(f.v[0]))) <= 0) return;
        let zs = 0;
        const pts = f.v.map(function (v) {
          const s = proj(tf(v));
          zs += s[2];
          return s;
        });
        faces.push({ pts: pts, z: zs / pts.length, color: shade(f.c, nw) });
      });
      faces.sort(function (a, b) { return b.z - a.z; });
      faces.forEach(function (f) {
        g.beginPath();
        g.moveTo(f.pts[0][0], f.pts[0][1]);
        for (let i = 1; i < f.pts.length; i++) g.lineTo(f.pts[i][0], f.pts[i][1]);
        g.closePath();
        g.fillStyle = f.color;
        g.fill();
        g.strokeStyle = f.color;
        g.lineWidth = 0.6;
        g.stroke();
      });
    });
  }

  function drawText(g, d, t, tf, proj, camPos) {
    const nw = applyMat(tf.R, [0, 0, t.side]);
    const p0 = tf(t.o);
    if (dot(nw, sub(camPos, p0)) <= 0) return;
    const pu = tf([t.o[0] + t.u[0] * t.wm, t.o[1] + t.u[1] * t.wm, t.o[2] + t.u[2] * t.wm]);
    const pv = tf([t.o[0] + t.v[0] * t.hm, t.o[1] + t.v[1] * t.hm, t.o[2] + t.v[2] * t.hm]);
    const a = proj(p0), b = proj(pu), c = proj(pv);
    const tw = t.tex.width, th = t.tex.height;
    g.save();
    g.setTransform(
      d * (b[0] - a[0]) / tw, d * (b[1] - a[1]) / tw,
      d * (c[0] - a[0]) / th, d * (c[1] - a[1]) / th,
      d * a[0], d * a[1]
    );
    g.globalAlpha = t.pin ? 0.88 : 0.95;
    g.drawImage(t.tex, 0, 0);
    g.restore();
  }

  function hull(points) {
    const p = points.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    function crs(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
    const lo = [];
    p.forEach(function (pt) {
      while (lo.length >= 2 && crs(lo[lo.length - 2], lo[lo.length - 1], pt) <= 0) lo.pop();
      lo.push(pt);
    });
    const up = [];
    for (let i = p.length - 1; i >= 0; i--) {
      const pt = p[i];
      while (up.length >= 2 && crs(up[up.length - 2], up[up.length - 1], pt) <= 0) up.pop();
      up.push(pt);
    }
    lo.pop();
    up.pop();
    return lo.concat(up);
  }

  function drawBackground(g, w, h) {
    const gr = g.createRadialGradient(w / 2, h * 0.55, 20, w / 2, h * 0.55, Math.max(w, h) * 0.8);
    gr.addColorStop(0, "#3a3a3a");
    gr.addColorStop(1, "#262626");
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }

  function drawGrid(g, proj, step) {
    const N = 100;
    g.lineWidth = 1;
    for (let i = -N; i <= N; i += step) {
      g.strokeStyle = i === 0 ? "rgba(255,255,255,0.55)" : "rgba(200,200,205,0.28)";
      let a = proj([i, -N, 0]), b = proj([i, N, 0]);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      a = proj([-N, i, 0]); b = proj([N, i, 0]);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    }
  }

  function drawAxis(g, tf, proj, dir, color, label, len, o, thumb) {
    const s0 = proj(tf([0, 0, 0]));
    const s1 = proj(tf([dir[0] * len, dir[1] * len, dir[2] * len]));
    const dx = s1[0] - s0[0], dy = s1[1] - s0[1];
    const dl = Math.hypot(dx, dy) || 1;
    const ux = dx / dl, uy = dy / dl;
    const head = thumb ? 6 : Math.min(14, Math.max(7, dl * 0.28));
    g.strokeStyle = color;
    g.fillStyle = color;
    g.lineWidth = thumb ? 2 : 3.2;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(s0[0], s0[1]);
    g.lineTo(s1[0] - ux * head * 0.6, s1[1] - uy * head * 0.6);
    g.stroke();
    g.beginPath();
    g.moveTo(s1[0] + ux * head * 0.4, s1[1] + uy * head * 0.4);
    g.lineTo(s1[0] - ux * head * 0.8 - uy * head * 0.5, s1[1] - uy * head * 0.8 + ux * head * 0.5);
    g.lineTo(s1[0] - ux * head * 0.8 + uy * head * 0.5, s1[1] - uy * head * 0.8 - ux * head * 0.5);
    g.closePath();
    g.fill();
    if (o.axLabels) {
      g.font = "bold 15px Roboto, Arial, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.lineWidth = 3;
      g.strokeStyle = "rgba(0,0,0,0.75)";
      const lx = s1[0] + ux * (head + 8), ly = s1[1] + uy * (head + 8);
      g.strokeText(label, lx, ly);
      g.fillStyle = color;
      g.fillText(label, lx, ly);
    }
  }

  function drawScene(g, w, h, d, c, q, yaw, o, thumb) {
    g.setTransform(d, 0, 0, d, 0, 0);
    drawBackground(g, w, h);
    const b = cameraBasis(c);
    const proj = makeProjector(b, w, h);
    drawGrid(g, proj, thumb ? 20 : 10);

    const R = mulMat(rotZ(-yaw), quatMatrix(q));
    const tf = function (p) {
      const r = applyMat(R, p);
      return [r[0], r[1], r[2] + HOVER];
    };
    tf.R = R;
    const camPos = b.pos;

    if (o.shadow) {
      const corners = [];
      [-7.75, 7.75].forEach(function (x) {
        [-10, 10].forEach(function (y) {
          [ZB, ZT].forEach(function (z) {
            const wp = tf([x, y, z]);
            const s = proj([wp[0], wp[1], 0]);
            corners.push([s[0], s[1]]);
          });
        });
      });
      const hl = hull(corners);
      g.beginPath();
      g.moveTo(hl[0][0], hl[0][1]);
      for (let i = 1; i < hl.length; i++) g.lineTo(hl[i][0], hl[i][1]);
      g.closePath();
      g.fillStyle = "rgba(0,0,0,0.38)";
      g.fill();
    }

    const above = dot(applyMat(R, [0, 0, 1]), sub(camPos, tf([0, 0, 0]))) > 0;
    const pins = o.pins ? model.pins : [];
    function bottomGroup() {
      if (above) {
        drawFaces(g, pins, tf, proj, camPos);
        drawFaces(g, [model.body], tf, proj, camPos);
      } else {
        drawFaces(g, model.botDecals, tf, proj, camPos);
        drawFaces(g, [model.body], tf, proj, camPos);
        drawFaces(g, pins, tf, proj, camPos);
      }
    }
    function topGroup() {
      drawFaces(g, model.topDecals, tf, proj, camPos);
      model.texts.forEach(function (t) {
        if (t.pin ? o.labels : true) drawText(g, d, t, tf, proj, camPos);
      });
      drawFaces(g, model.comps, tf, proj, camPos);
    }
    if (above) {
      bottomGroup();
      drawFaces(g, model.slab, tf, proj, camPos);
      topGroup();
    } else {
      topGroup();
      drawFaces(g, model.slab, tf, proj, camPos);
      bottomGroup();
    }

    const len = thumb ? 24 : 36;
    drawAxis(g, tf, proj, [1, 0, 0], "#ff3b3b", "X", len, o, thumb);
    drawAxis(g, tf, proj, [0, 1, 0], "#3bd64a", "Y", len, o, thumb);
    drawAxis(g, tf, proj, [0, 0, 1], "#4d8dff", "Z", len, o, thumb);

    if (!thumb) {
      g.fillStyle = "rgba(235,235,240,0.7)";
      g.font = "12px Roboto, Arial, sans-serif";
      g.textAlign = "left";
      g.textBaseline = "alphabetic";
      g.fillText("Grid 10 mm", 10, h - 10);
    }
  }

  function currentBoard() {
    return selectedKey ? boards[selectedKey] : null;
  }

  function render(dt) {
    const b = currentBoard();
    if (b) {
      const k = 1 - Math.exp(-dt / 0.045);
      const d = b.shown[0] * b.q[0] + b.shown[1] * b.q[1] + b.shown[2] * b.q[2] + b.shown[3] * b.q[3];
      const sgn = d < 0 ? -1 : 1;
      let n = 0;
      for (let i = 0; i < 4; i++) {
        b.shown[i] += (sgn * b.q[i] - b.shown[i]) * k;
        n += b.shown[i] * b.shown[i];
      }
      n = Math.sqrt(n) || 1;
      for (let i = 0; i < 4; i++) b.shown[i] /= n;
    }
    drawScene(ctx, cssW, cssH, dpr, cam, b ? b.shown : IDENT, b ? b.yaw0 : 0, opts, false);
    if (!b) {
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect(0, 0, cssW, cssH);
      ctx.fillStyle = "#ececec";
      ctx.font = "16px Roboto, Arial, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(selectedKey ? "Waiting for data" : "Select a tracker", cssW / 2, cssH / 2);
    }
  }

  function loop(ts) {
    if (!active) { rafId = 0; return; }
    const dt = Math.min(0.1, Math.max(0.001, (ts - (lastFrame || ts)) / 1000));
    lastFrame = ts;
    render(dt);
    rafId = requestAnimationFrame(loop);
  }

  function drawThumbs() {
    Object.keys(thumbs).forEach(function (key) {
      const cv = thumbs[key];
      if (!cv.offsetParent) return;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (w < 10) return;
      const d = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(w * d)) {
        cv.width = Math.round(w * d);
        cv.height = Math.round(h * d);
      }
      const b = boards[key];
      drawScene(cv.getContext("2d"), w, h, d, THUMB_CAM, b ? b.q : IDENT, b ? b.yaw0 : 0, THUMB_OPTS, true);
    });
  }

  function resize() {
    const fr = byId("vzFrame");
    const w = Math.round(fr.clientWidth);
    const h = Math.round(fr.clientHeight);
    if (w < 10 || h < 10) return;
    dpr = window.devicePixelRatio || 1;
    cssW = w;
    cssH = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  function applyQall(d) {
    const seen = {};
    Object.keys(d.boards).forEach(function (key) {
      const e = d.boards[key];
      seen[key] = true;
      let b = boards[key];
      if (!b) {
        b = { q: e.q.slice(), shown: e.q.slice(), age: e.age, rate: e.rate, yaw0: 0 };
        boards[key] = b;
      }
      b.q = e.q;
      b.age = e.age;
      b.rate = e.rate;
    });
    Object.keys(boards).forEach(function (key) {
      if (!seen[key]) {
        const b = boards[key];
        b.age = 99;
        b.rate = 0;
      }
    });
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

  function describe() {
    const b = currentBoard();
    if (!b) return "";
    const R = mulMat(rotZ(-b.yaw0), quatMatrix(b.q));
    const zz = Math.max(-1, Math.min(1, R[2][2]));
    const e = eulerDeg(b.q);
    const tilt = Math.round(Math.acos(zz) * 180 / Math.PI);
    let side;
    if (zz > 0.85) side = "Chip side up, flat.";
    else if (zz < -0.85) side = "Chip side down, flat.";
    else if (zz > 0.3) side = "Chip side up, tilted " + tilt + " degrees.";
    else if (zz < -0.3) side = "Chip side down, tilted " + (180 - tilt) + " degrees.";
    else side = "On its edge.";
    return side + " Roll " + e[0].toFixed(0) + ", pitch " + e[1].toFixed(0) + ", heading " + wrap180(e[2] - b.yaw0 * 180 / Math.PI).toFixed(0) + " degrees.";
  }

  function refreshUi() {
    const b = currentBoard();
    const banner = byId("vizBanner");
    const ang = byId("ovAngles");
    const term = byId("vzTerm");
    if (!selectedKey || !b) {
      banner.textContent = selectedKey ? "Waiting for data from this tracker." : "";
      byId("vizText").textContent = "";
      ang.textContent = "Roll -  Pitch -  Yaw -";
      if (termOpen) term.textContent = "No tracker selected.";
      return;
    }
    banner.textContent = b.age > 1.0 ? "No signal from this tracker" + (b.age >= 99 ? "." : " for " + b.age.toFixed(0) + " s.") + " Showing the last known orientation." : "";
    const e = eulerDeg(b.q);
    const yaw = wrap180(e[2] - b.yaw0 * 180 / Math.PI);
    ang.textContent = "Roll " + e[0].toFixed(0) + "°  Pitch " + e[1].toFixed(0) + "°  Yaw " + yaw.toFixed(0) + "°";
    byId("vizText").textContent = describe();
    if (termOpen) {
      const f = function (v) { return (v >= 0 ? " " : "") + v.toFixed(4); };
      term.textContent =
        "board  " + selectedKey.replace("|", " via ") + "\n" +
        "q      w" + f(b.q[0]) + "  x" + f(b.q[1]) + "  y" + f(b.q[2]) + "  z" + f(b.q[3]) + "\n" +
        "euler  roll " + e[0].toFixed(1) + "  pitch " + e[1].toFixed(1) + "  yaw " + yaw.toFixed(1) + "\n" +
        "link   " + b.rate + " Hz, last packet " + (b.age >= 99 ? "never" : b.age.toFixed(2) + " s ago");
    }
  }

  function setActive(on) {
    if (on === active) return;
    active = on;
    if (on) {
      resize();
      lastFrame = 0;
      if (!rafId) rafId = requestAnimationFrame(loop);
      poll();
      uiTimer = setInterval(refreshUi, 250);
      thumbTimer = setInterval(drawThumbs, 80);
    } else {
      clearInterval(uiTimer);
      clearInterval(thumbTimer);
    }
  }

  function select(key) {
    selectedKey = key;
    try { localStorage.setItem("imuVizKey", key); } catch (e) {}
    refreshUi();
  }

  function recenter() {
    const b = currentBoard();
    if (b) b.yaw0 = eulerDeg(b.q)[2] * Math.PI / 180;
  }

  function setView(y, p) {
    cam.yaw = y;
    cam.pitch = p;
    cam.px = 0;
    cam.py = 0;
  }

  function zoom(f) {
    cam.dist = Math.max(40, Math.min(420, cam.dist * f));
    byId("vzRange").value = String(Math.round(10500 / cam.dist));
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
      const k = cam.dist / 520;
      cam.px = Math.max(-80, Math.min(80, cam.px - dx * k));
      cam.py = Math.max(-80, Math.min(80, cam.py + dy * k));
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
  canvas.addEventListener("wheel", function (e) {
    e.preventDefault();
    zoom(e.deltaY > 0 ? 1.1 : 0.91);
  }, { passive: false });
  canvas.addEventListener("keydown", function (e) {
    const step = 0.08;
    let used = true;
    if (e.shiftKey && e.key.indexOf("Arrow") === 0) {
      const k = cam.dist / 20;
      if (e.key === "ArrowLeft") cam.px = Math.max(-80, cam.px - k);
      else if (e.key === "ArrowRight") cam.px = Math.min(80, cam.px + k);
      else if (e.key === "ArrowUp") cam.py = Math.min(80, cam.py + k);
      else cam.py = Math.max(-80, cam.py - k);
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
    new ResizeObserver(function () { if (active) resize(); }).observe(byId("vzFrame"));
  }
  window.addEventListener("resize", function () { if (active) resize(); });

  function popover(btn, panel, onOpen) {
    function close(returnFocus) {
      if (panel.hidden) return;
      panel.hidden = true;
      btn.setAttribute("aria-expanded", "false");
      if (returnFocus) btn.focus();
    }
    function open() {
      document.querySelectorAll(".ov-menu").forEach(function (p) {
        if (p !== panel && !p.hidden) {
          p.hidden = true;
          const ob = document.querySelector('[aria-controls="' + p.id + '"]');
          if (ob) ob.setAttribute("aria-expanded", "false");
        }
      });
      panel.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      if (onOpen) onOpen();
    }
    btn.addEventListener("click", function () { if (panel.hidden) open(); else close(false); });
    btn.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" && panel.hidden) { e.preventDefault(); open(); }
    });
    panel.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.preventDefault(); close(true); return; }
      const items = Array.prototype.slice.call(panel.querySelectorAll('[role="menuitem"]'));
      const i = items.indexOf(doc.activeElement);
      if (items.length && e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      if (items.length && e.key === "ArrowUp") { e.preventDefault(); items[(i + items.length - 1) % items.length].focus(); }
      if (items.length && e.key === "Home") { e.preventDefault(); items[0].focus(); }
      if (items.length && e.key === "End") { e.preventDefault(); items[items.length - 1].focus(); }
      if (e.key === "Tab") close(false);
    });
    doc.addEventListener("pointerdown", function (e) {
      if (!panel.hidden && !panel.contains(e.target) && !btn.contains(e.target)) close(false);
    });
    return { close: close };
  }

  function bind(id, fn) { byId(id).addEventListener("click", fn); }
  const menu = popover(byId("vzMenuBtn"), byId("vzMenu"), function () { byId("vzCenter").focus(); });
  popover(byId("vzZoomBtn"), byId("vzZoom"), function () { byId("vzRange").focus(); });
  function viewAction(fn) { return function () { fn(); menu.close(true); }; }
  bind("vzCenter", viewAction(recenter));
  bind("vzDefault", viewAction(function () { Object.assign(cam, DEFAULT_CAM); zoom(1); }));
  bind("vzTop", viewAction(function () { setView(-Math.PI / 2, 1.5); }));
  bind("vzFront", viewAction(function () { setView(-Math.PI / 2, 0.08); }));
  bind("vzSide", viewAction(function () { setView(0, 0.08); }));
  bind("vzIn", function () { zoom(0.85); });
  bind("vzOut", function () { zoom(1.18); });
  byId("vzRange").addEventListener("input", function (e) {
    cam.dist = 10500 / Math.max(25, Number(e.target.value));
  });

  bind("vzTermBtn", function () {
    termOpen = !termOpen;
    byId("vzTermBtn").setAttribute("aria-expanded", termOpen ? "true" : "false");
    byId("vzTerm").hidden = !termOpen;
    refreshUi();
    setTimeout(resize, 30);
  });

  bind("vzFull", function () {
    const fr = byId("vzFrame");
    try {
      if (doc.fullscreenElement) doc.exitFullscreen();
      else fr.requestFullscreen();
    } catch (e) {}
  });

  function setDock(hidden) {
    const root = byId("panel-visualize");
    root.classList.toggle("nodock", hidden);
    const b = byId("vzDockBtn");
    b.setAttribute("aria-pressed", hidden ? "true" : "false");
    b.setAttribute("aria-label", hidden ? "Show side panel" : "Hide side panel");
    try { localStorage.setItem("imuVizDock", hidden ? "0" : "1"); } catch (e) {}
    setTimeout(resize, 30);
  }
  bind("vzDockBtn", function () { setDock(!byId("panel-visualize").classList.contains("nodock")); });

  function loadOpts() {
    try {
      const s = JSON.parse(localStorage.getItem("imuVizOpts") || "{}");
      Object.keys(opts).forEach(function (k) { if (typeof s[k] === "boolean") opts[k] = s[k]; });
    } catch (e) {}
  }
  function saveOpts() {
    try { localStorage.setItem("imuVizOpts", JSON.stringify(opts)); } catch (e) {}
  }
  const optMap = { optPins: "pins", optLabels: "labels", optAxLabels: "axLabels", optShadow: "shadow" };
  loadOpts();
  Object.keys(optMap).forEach(function (id) {
    const el = byId(id);
    el.checked = opts[optMap[id]];
    el.addEventListener("change", function () { opts[optMap[id]] = el.checked; saveOpts(); });
  });

  doc.querySelectorAll("#panel-visualize .dock-toggle").forEach(function (b) {
    const body = byId(b.getAttribute("aria-controls"));
    let saved = null;
    try { saved = localStorage.getItem("imuVizSec_" + body.id); } catch (e) {}
    if (saved !== null) {
      b.setAttribute("aria-expanded", saved === "1" ? "true" : "false");
      body.hidden = saved !== "1";
    }
    b.addEventListener("click", function () {
      const open = b.getAttribute("aria-expanded") !== "true";
      b.setAttribute("aria-expanded", open ? "true" : "false");
      body.hidden = !open;
      try { localStorage.setItem("imuVizSec_" + body.id, open ? "1" : "0"); } catch (e) {}
    });
  });
  try { if (localStorage.getItem("imuVizDock") === "0") setDock(true); } catch (e) {}

  return {
    setActive: setActive,
    select: select,
    selected: function () { return selectedKey; },
    savedKey: function () { try { return localStorage.getItem("imuVizKey") || ""; } catch (e) { return ""; } },
    describe: describe,
    hasData: function () { return !!currentBoard(); },
    boardInfo: function (key) { return boards[key] || null; },
    registerThumb: function (key, cv) { thumbs[key] = cv; },
    unregisterThumb: function (key) { delete thumbs[key]; },
    overlaps: overlaps,
    resize: resize
  };
})();

const TRK_LINK = { wifi: "Wi-Fi", usb: "USB" };
const cards = {};
const linkHistory = {};
const prevStatus = {};
let cardOrder = "";

function trkLabel(r) { return "board " + r.id + " by " + (TRK_LINK[r.source] || r.source); }

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function makeCard(r) {
  const li = document.createElement("li");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "trk-card";
  btn.dataset.key = r.key;
  const cv = document.createElement("canvas");
  cv.setAttribute("aria-hidden", "true");
  const tx = document.createElement("span");
  tx.className = "trk-text";
  const id = document.createElement("strong");
  const l1 = document.createElement("span");
  const l2 = document.createElement("span");
  const badge = document.createElement("span");
  badge.className = "badge";
  tx.append(id, l1, l2, badge);
  btn.append(cv, tx);
  li.appendChild(btn);
  btn.addEventListener("click", () => {
    VZ.select(r.key);
    updateCardStates();
    const c = cards[r.key];
    if (c) c.btn.focus();
  });
  VZ.registerThumb(r.key, cv);
  return { li: li, btn: btn, id: id, l1: l1, l2: l2, badge: badge };
}

function updateCardStates() {
  const sel = VZ.selected();
  Object.keys(cards).forEach(k => {
    cards[k].btn.setAttribute("aria-pressed", k === sel ? "true" : "false");
  });
}

function pushHistory(r) {
  let h = linkHistory[r.key];
  if (!h) {
    h = { pts: [], lastTotal: r.total, lastLost: r.lost || 0 };
    linkHistory[r.key] = h;
  }
  const dTotal = r.total - h.lastTotal;
  const dLost = (r.lost || 0) - h.lastLost;
  h.lastTotal = r.total;
  h.lastLost = r.lost || 0;
  const seen = dTotal + dLost;
  h.pts.push({ rate: r.rate, loss: seen > 0 ? Math.max(0, 100 * dLost / seen) : 0, age: r.age });
  if (h.pts.length > 75) h.pts.shift();
}

function drawHealth(r) {
  const cv = $("#healthChart");
  if (!cv.offsetParent) return;
  const w = cv.clientWidth, h = cv.clientHeight;
  const d = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * d)) {
    cv.width = Math.round(w * d);
    cv.height = Math.round(h * d);
  }
  const g = cv.getContext("2d");
  g.setTransform(d, 0, 0, d, 0, 0);
  g.fillStyle = "#141414";
  g.fillRect(0, 0, w, h);
  const hist = r ? linkHistory[r.key] : null;
  g.strokeStyle = "rgba(255,255,255,0.12)";
  g.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    g.beginPath(); g.moveTo(0, (h * i) / 4); g.lineTo(w, (h * i) / 4); g.stroke();
  }
  if (!hist || !hist.pts.length) return;
  const pts = hist.pts;
  const maxRate = Math.max(60, ...pts.map(p => p.rate));
  const dx = w / 74;
  g.fillStyle = "rgba(255,138,155,0.85)";
  pts.forEach((p, i) => {
    const bh = Math.min(1, p.loss / 25) * h * 0.5;
    if (bh > 0.5) g.fillRect(w - (pts.length - i) * dx, h - bh, Math.max(2, dx - 1), bh);
  });
  g.strokeStyle = "#86dba0";
  g.lineWidth = 2;
  g.beginPath();
  pts.forEach((p, i) => {
    const x = w - (pts.length - 1 - i) * dx - 1;
    const y = h - 4 - (p.rate / maxRate) * (h - 12);
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  });
  g.stroke();
  g.fillStyle = "rgba(235,235,240,0.7)";
  g.font = "11px Roboto, Arial, sans-serif";
  g.fillText(String(Math.round(maxRate)) + " Hz", 6, 13);
}

function renderViz() {
  if (!S) return;
  const rows = S.trackers || [];
  const u = S.udp || {};
  setText($("#udpError"), u.error || "");
  $("#udpRetry").hidden = !u.error;

  const wifiCount = rows.filter(r => r.source === "wifi").length;
  let summary;
  if (!rows.length) summary = u.listening ? "Listening on UDP port " + u.port + "." : "Not listening for Wi-Fi trackers.";
  else summary = wifiCount + " by Wi-Fi. Listening on UDP port " + u.port + ".";
  setText($("#trkSummary"), summary);
  setText($("#trkCount"), rows.length ? String(rows.length) : "");
  $("#trkEmpty").hidden = rows.length > 0 || !!u.error;

  const keys = rows.map(r => r.key);
  Object.keys(cards).forEach(k => {
    if (!keys.includes(k)) {
      VZ.unregisterThumb(k);
      cards[k].li.remove();
      delete cards[k];
      delete linkHistory[k];
      delete prevStatus[k];
    }
  });
  const list = $("#trkList");
  rows.forEach(r => {
    let c = cards[r.key];
    if (!c) {
      c = makeCard(r);
      cards[r.key] = c;
    }
    setText(c.id, r.id);
    setText(c.l1, (TRK_LINK[r.source] || r.source) + " " + r.ip);
    setText(c.l2, r.rate + " Hz" + (r.source === "wifi" ? ", loss " + r.lost_pct + " %" : ""));
    setText(c.badge, r.status === "ok" ? "Receiving" : "No signal");
    c.badge.className = "badge " + (r.status === "ok" ? "ok" : "bad");
    pushHistory(r);
    if (prevStatus[r.key] && prevStatus[r.key] !== r.status) {
      announce("Board " + r.id + (r.status === "ok" ? " is receiving again." : " lost signal."));
    }
    prevStatus[r.key] = r.status;
  });
  const order = keys.join(",");
  if (order !== cardOrder) {
    cardOrder = order;
    rows.forEach(r => list.appendChild(cards[r.key].li));
  }

  let sel = VZ.selected();
  if (!keys.includes(sel)) {
    const saved = VZ.savedKey();
    sel = keys.includes(saved) ? saved : (keys[0] || "");
    VZ.select(sel);
  }
  updateCardStates();

  const cur = rows.find(r => r.key === sel);
  setText($("#vizWho"), cur ? "Showing " + trkLabel(cur) + "." : "");
  const badge = $("#vzBadge");
  if (cur) {
    setText(badge, cur.id + " · " + (TRK_LINK[cur.source] || cur.source) + " · " + (cur.status === "ok" ? "Receiving" : "No signal"));
    badge.className = "ov-badge " + (cur.status === "ok" ? "ok" : "bad");
  } else {
    setText(badge, "");
  }

  drawHealth(cur);
  if (!cur) {
    setText($("#healthText"), "Select a tracker.");
  } else if (cur.source === "usb") {
    setText($("#healthText"), "USB link. Packet loss is only tracked for Wi-Fi.");
  } else {
    setText($("#healthText"), "Rate " + cur.rate + " Hz, loss overall " + cur.lost_pct + " %, last packet " + cur.age.toFixed(1) + " s ago.");
  }
}

$("#udpRetry").addEventListener("click", async () => {
  try { await api("/api/udp/retry", {}); } catch (e) {}
});


function setTopH() {
  const t = document.querySelector(".topbar");
  if (t) document.documentElement.style.setProperty("--topH", t.offsetHeight + "px");
}
window.addEventListener("resize", setTopH);
