function norm3(v) {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
}
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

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
function transposeM(m) {
  return [[m[0][0], m[1][0], m[2][0]], [m[0][1], m[1][1], m[2][1]], [m[0][2], m[1][2], m[2][2]]];
}
function rotZ(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}
function matAngleDeg(m) {
  const c = Math.max(-1, Math.min(1, (m[0][0] + m[1][1] + m[2][2] - 1) / 2));
  return Math.acos(c) * 180 / Math.PI;
}
function matYaw(m) {
  return Math.atan2(m[1][0] - m[0][1], m[0][0] + m[1][1]);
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
function quatAngleDeg(a, b) {
  const d = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
  return 2 * Math.acos(d) * 180 / Math.PI;
}
function meanQuat(list) {
  const ref = list[0];
  const s = [0, 0, 0, 0];
  list.forEach(function (q) {
    const sg = (q[0] * ref[0] + q[1] * ref[1] + q[2] * ref[2] + q[3] * ref[3]) < 0 ? -1 : 1;
    for (let i = 0; i < 4; i++) s[i] += sg * q[i];
  });
  const n = Math.hypot(s[0], s[1], s[2], s[3]) || 1;
  return [s[0] / n, s[1] / n, s[2] / n, s[3] / n];
}

function makePopover(btn, panel, onOpen) {
  const scope = btn.closest(".vz-frame") || document;
  function close(returnFocus) {
    if (panel.hidden) return;
    panel.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (returnFocus) btn.focus();
  }
  function open() {
    scope.querySelectorAll(".ov-menu").forEach(function (p) {
      if (p !== panel && !p.hidden) {
        p.hidden = true;
        const ob = scope.querySelector('[aria-controls="' + p.id + '"]');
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
    const i = items.indexOf(document.activeElement);
    if (items.length && e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (items.length && e.key === "ArrowUp") { e.preventDefault(); items[(i + items.length - 1) % items.length].focus(); }
    if (items.length && e.key === "Home") { e.preventDefault(); items[0].focus(); }
    if (items.length && e.key === "End") { e.preventDefault(); items[items.length - 1].focus(); }
    if (e.key === "Tab") close(false);
  });
  document.addEventListener("pointerdown", function (e) {
    if (!panel.hidden && !panel.contains(e.target) && !btn.contains(e.target)) close(false);
  });
  return { close: close };
}

function bindDockToggles(root, prefix) {
  root.querySelectorAll(".dock-toggle").forEach(function (b) {
    const body = document.getElementById(b.getAttribute("aria-controls"));
    let saved = null;
    try { saved = localStorage.getItem(prefix + body.id); } catch (e) {}
    if (saved !== null) {
      b.setAttribute("aria-expanded", saved === "1" ? "true" : "false");
      body.hidden = saved !== "1";
    }
    b.addEventListener("click", function () {
      const open = b.getAttribute("aria-expanded") !== "true";
      b.setAttribute("aria-expanded", open ? "true" : "false");
      body.hidden = !open;
      try { localStorage.setItem(prefix + body.id, open ? "1" : "0"); } catch (e) {}
    });
  });
}
