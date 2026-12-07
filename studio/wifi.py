"""Wi-Fi (UDP) tracker listener and the tracker table."""

import math
import re
import socket
import threading
import time
from collections import deque

from board import board
from config import UDP_LOST_S, UDP_MAX_TRACKERS, UDP_PORT


class UdpListener:

    def __init__(self, port):
        self.port = port
        self.sock = None
        self.listening = False
        self.error = ""
        self.lock = threading.Lock()
        self.trackers = {}
        self.stop_flag = False

    def start(self):
        self.stop()
        self.stop_flag = False
        self.error = ""
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.bind(("0.0.0.0", self.port))
            sock.settimeout(0.5)
        except OSError as e:
            self.listening = False
            self.error = (f"Could not listen on UDP port {self.port}: {e}. "
                          "Close detect_trackers.py or any other visualizer, then press Retry.")
            return False
        self.sock = sock
        self.listening = True
        threading.Thread(target=self.loop, args=(sock,), daemon=True).start()
        return True

    def stop(self):
        self.stop_flag = True
        if self.sock is not None:
            try:
                self.sock.close()
            except OSError:
                pass
        self.sock = None
        self.listening = False

    def loop(self, sock):
        while not self.stop_flag:
            try:
                data, addr = sock.recvfrom(512)
            except socket.timeout:
                continue
            except OSError:
                break
            self.handle(data, addr[0])

    def handle(self, data, ip):
        try:
            for line in data.decode("ascii", "ignore").splitlines():
                parts = line.strip().split(",")
                if len(parts) != 6:
                    continue
                tid = parts[0].strip()
                if not re.fullmatch(r"[0-9A-Fa-f]{1,12}", tid):
                    continue
                ms = int(parts[1])
                q = [float(v) for v in parts[2:6]]
                n = math.sqrt(sum(v * v for v in q))
                if not (0.5 < n < 1.5):
                    continue
                q = [v / n for v in q]
                self.add(tid.upper(), ip, ms, q)
        except ValueError:
            pass

    def add(self, tid, ip, ms, q):
        now = time.time()
        with self.lock:
            t = self.trackers.get(tid)
            if t is None:
                if len(self.trackers) >= UDP_MAX_TRACKERS:
                    return
                t = {"ip": ip, "first": now, "total": 0, "lost": 0, "prev_ms": None,
                     "times": deque(maxlen=400), "q": q, "last": now, "ms": ms}
                self.trackers[tid] = t
            if t["prev_ms"] is not None:
                gap = ms - t["prev_ms"]
                if 0 < gap < 5000:
                    t["lost"] += max(0, int(round(gap / 20.0)) - 1)
                elif gap < 0:
                    t["prev_ms"] = None
            t["prev_ms"] = ms
            t["total"] += 1
            t["ip"] = ip
            t["q"] = q
            t["ms"] = ms
            t["last"] = now
            t["times"].append(now)

    def rows(self):
        now = time.time()
        out = []
        with self.lock:
            for tid, t in sorted(self.trackers.items()):
                rate = sum(1 for x in t["times"] if now - x <= 1.0)
                seen = t["total"] + t["lost"]
                age = now - t["last"]
                out.append({
                    "key": tid + "|wifi", "id": tid, "source": "wifi", "ip": t["ip"],
                    "rate": rate, "total": t["total"], "lost": t["lost"],
                    "lost_pct": round(100.0 * t["lost"] / seen, 1) if seen else 0.0,
                    "age": round(age, 1),
                    "status": "ok" if age <= UDP_LOST_S else "lost",
                })
        return out

    def get_q(self, tid):
        now = time.time()
        with self.lock:
            t = self.trackers.get(tid)
            if t is None:
                return None
            rate = sum(1 for x in t["times"] if now - x <= 1.0)
            return list(t["q"]), now - t["last"], rate


udp = UdpListener(UDP_PORT)


def usb_age():
    try:
        return time.time() - board.rate_times[-1]
    except IndexError:
        return 99.0


def usb_row():
    if not board.connected:
        return None
    s = board.latest()
    if s is None:
        return None
    age = usb_age()
    return {"key": (board.board_id or "USB") + "|usb", "id": board.board_id or "USB", "source": "usb",
            "ip": board.port or "", "rate": board.rate(), "total": 0, "lost_pct": 0.0,
            "age": round(age, 1), "status": "ok" if age <= UDP_LOST_S else "lost"}


def tracker_rows():
    rows = udp.rows()
    u = usb_row()
    if u is not None:
        rows.append(u)
    return rows


def quat_for(key):
    tid, _, src = key.partition("|")
    if src == "usb":
        s = board.latest()
        if s is None or not board.connected:
            return None
        age = usb_age()
        return [float(v) for v in s[2]], age, board.rate()
    return udp.get_q(tid)
