"""IMU Studio.  Usage: python imu_studio.py [COM port]
Opens a local website at http://127.0.0.1:8765"""

import glob
import json
import math
import os
import sys
import threading
import webbrowser
from urllib.parse import parse_qs, urlparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import config
import jobs
import store
from analysis import load_results
from board import board, list_ports
from config import HTTP_HOST, HTTP_PORT, load_config, save_config
from jobs import start_job
from maths import euler_deg, face_label
from wifi import quat_for, tracker_rows, udp


def live_info():
    s = board.latest()
    info = {"rate": board.rate()}
    if s is None:
        return info
    q = s[2]
    r, p, y = euler_deg(q)
    info.update({
        "roll": round(float(r), 1),
        "pitch": round(float(p), 1),
        "yaw": round(float(y), 1),
        "face": face_label(q),
        "accel": None if math.isnan(s[3]) else round(s[3], 2),
    })
    return info


def full_state():
    cj = jobs.get_job()
    job = cj.snapshot() if cj is not None else None
    return {
        "connected": board.connected,
        "port": board.port,
        "error": board.error,
        "sensor": board.sensor_state(),
        "mode": board.mode,
        "board_id": board.board_id,
        "calibration_supported": board.calibration_supported,
        "cal": board.cal,
        "live": live_info(),
        "trackers": tracker_rows(),
        "udp": {"listening": udp.listening, "port": udp.port, "error": udp.error},
        "job": job,
        "log": list(board.log)[-30:],
    }


def results_payload():
    cals = []
    for path in sorted(glob.glob(os.path.join(config.FOLDER, "calibration_*.json")), reverse=True):
        try:
            with open(path, "r") as f:
                d = json.load(f)
            cals.append({"file": os.path.basename(path), "board_id": d.get("board_id"),
                         "time": d.get("time"), "score": d.get("score")})
        except (OSError, ValueError):
            pass
    return {"runs": load_results(), "calibrations": cals}


STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/visualizer.js": ("visualizer.js", "text/javascript; charset=utf-8"),
    "/common.js": ("common.js", "text/javascript; charset=utf-8"),
    "/skeleton.js": ("skeleton.js", "text/javascript; charset=utf-8"),
    "/live.js": ("live.js", "text/javascript; charset=utf-8"),
}
WEB_FOLDER = os.path.join(config.FOLDER, "web")


class Handler(BaseHTTPRequestHandler):

    def log_message(self, *args):
        pass

    def query(self):
        return parse_qs(urlparse(self.path).query)

    def send_json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in STATIC:
            name, ctype = STATIC[path]
            try:
                with open(os.path.join(WEB_FOLDER, name), "rb") as f:
                    body = f.read()
            except OSError:
                self.send_json({"error": "missing web file " + name}, 500)
                return
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
        elif path == "/api/state":
            self.send_json(full_state())
        elif path == "/api/ports":
            self.send_json({"ports": list_ports(), "last": load_config().get("port")})
        elif path == "/api/results":
            self.send_json(results_payload())
        elif path == "/api/qall":
            boards = {}
            for row in tracker_rows():
                r = quat_for(row["key"])
                if r is not None:
                    boards[row["key"]] = {"q": [round(v, 5) for v in r[0]], "age": round(r[1], 2), "rate": r[2]}
            self.send_json({"ok": True, "boards": boards})
        elif path == "/api/live":
            try:
                since = int(self.query().get("since", ["0"])[0])
            except ValueError:
                since = 0
            count = board.count
            if since > count or since < count - 250:
                since = max(0, count - 150)
            rows = [[round(x[1], 3), *[round(float(v), 5) for v in x[2]], None if math.isnan(x[3]) else round(x[3], 3)] for x in board.since(since)] if board.connected else []
            self.send_json({"ok": True, "n": count, "connected": board.connected, "samples": rows[-250:]})
        elif path == "/api/q":
            key = self.query().get("key", [""])[0]
            r = quat_for(key)
            if r is None:
                self.send_json({"ok": False})
            else:
                self.send_json({"ok": True, "q": [round(v, 5) for v in r[0]], "age": round(r[1], 2), "rate": r[2]})
        elif path == "/api/profiles":
            self.send_json({"profiles": store.list_profiles()})
        elif path == "/api/profile":
            try:
                self.send_json({"ok": True, "profile": store.load_profile(self.query().get("name", [""])[0])})
            except (OSError, ValueError):
                self.send_json({"ok": False, "error": "Profile not found."}, 404)
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        if self.headers.get("X-Requested-With") != "imu-studio":
            self.send_json({"error": "forbidden"}, 403)
            return
        try:
            n = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(n) or b"{}")
        except (ValueError, OSError):
            self.send_json({"error": "bad request"}, 400)
            return

        path = self.path.split("?")[0]
        cj = jobs.get_job()
        busy = jobs.is_busy()

        try:
            if path == "/api/connect":
                if busy:
                    self.send_json({"error": "Stop the running task first."}, 409)
                    return
                port = str(body.get("port", ""))
                board.connect(port)
                cfg = load_config()
                cfg["port"] = port
                save_config(cfg)
                self.send_json({"ok": True})
            elif path == "/api/disconnect":
                if busy:
                    cj.cancel()
                board.disconnect()
                self.send_json({"ok": True})
            elif path == "/api/start":
                ok, msg = start_job(str(body.get("kind", "")), body.get("params") or {})
                self.send_json({"ok": ok, "error": msg}, 200 if ok else 409)
            elif path == "/api/answer":
                ok = bool(cj and cj.answer(str(body.get("choice", ""))))
                self.send_json({"ok": ok})
            elif path == "/api/cancel":
                if busy:
                    cj.cancel()
                self.send_json({"ok": True})
            elif path == "/api/dismiss":
                if not busy:
                    jobs.clear_job()
                self.send_json({"ok": True})
            elif path == "/api/mode":
                if busy:
                    self.send_json({"error": "Stop the running task first."}, 409)
                    return
                m = int(body.get("mode", 0))
                if m not in (1, 2):
                    self.send_json({"error": "Mode must be 1 or 2."}, 400)
                    return
                board.set_mode(m)
                self.send_json({"ok": True})
            elif path == "/api/restart":
                if busy:
                    self.send_json({"error": "Stop the running task first."}, 409)
                    return
                board.restart_filter()
                self.send_json({"ok": True})
            elif path == "/api/profile/save":
                store.save_profile(body.get("name", ""), body.get("data"))
                self.send_json({"ok": True})
            elif path == "/api/profile/delete":
                store.delete_profile(body.get("name", ""))
                self.send_json({"ok": True})
            elif path == "/api/udp/retry":
                udp.start()
                self.send_json({"ok": udp.listening, "error": udp.error})
            elif path == "/api/refresh":
                if not busy and board.connected:
                    board.refresh_info()
                self.send_json({"ok": True})
            else:
                self.send_json({"error": "not found"}, 404)
        except (ValueError, RuntimeError) as e:
            self.send_json({"error": str(e)}, 400)
        except Exception as e:
            self.send_json({"error": str(e)}, 500)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("-")]
    server = ThreadingHTTPServer((HTTP_HOST, HTTP_PORT), Handler)
    url = f"http://{HTTP_HOST}:{HTTP_PORT}"
    print(f"IMU Studio is running at {url}")
    print("Press Ctrl+C here to stop it.")

    def auto_connect():
        ports = [p["device"] for p in list_ports()]
        port = args[0] if args else load_config().get("port")
        if port and (args or port in ports):
            try:
                board.connect(port)
            except Exception as e:
                board.error = f"Could not open {port}: {e}"

    if udp.start():
        print(f"Listening for Wi-Fi trackers on UDP port {udp.port}")
    else:
        print(udp.error)

    threading.Thread(target=auto_connect, daemon=True).start()
    threading.Timer(0.8, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        udp.stop()
        board.disconnect()
        server.server_close()


if __name__ == "__main__":
    main()
