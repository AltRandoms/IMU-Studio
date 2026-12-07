"""Serial connection to one board over USB."""

import queue
import re
import sys
import threading
import time
from collections import deque

import numpy as np

try:
    import serial
    import serial.tools.list_ports
except ImportError:
    print("Missing pyserial. Run: pip install pyserial numpy")
    sys.exit(1)

from config import BAUD, PATTERN


def open_serial(port):
    ser = serial.Serial()
    ser.port = port
    ser.baudrate = BAUD
    ser.timeout = 0.1
    ser.dtr = True
    ser.rts = False
    ser.open()
    return ser


def list_ports():
    out = []
    try:
        for p in serial.tools.list_ports.comports():
            out.append({"device": p.device, "label": f"{p.device} - {p.description}"})
    except Exception:
        pass
    return sorted(out, key=lambda x: x["device"])


class Board:

    def __init__(self):
        self.ser = None
        self.port = None
        self.connected = False
        self.error = None
        self.lock = threading.Lock()
        self.samples = deque(maxlen=60000)
        self.count = 0
        self.replies = queue.Queue()
        self.log = deque(maxlen=60)
        self.rate_times = deque(maxlen=400)
        self.mode = None
        self.board_id = None
        self.cal = None
        self.calibration_supported = False
        self.faults = 0
        self.fault_active = False
        self.marker_count = 0
        self.marker_at = 0
        self.last_rx = 0.0
        self.thread = None
        self.write_lock = threading.Lock()
        self.stream_paused = False

    def connect(self, port):
        self.disconnect()
        ser = open_serial(port)
        with self.lock:
            self.samples.clear()
            self.count = 0
            self.log.clear()
            self.rate_times.clear()
        self.mode = None
        self.board_id = None
        self.cal = None
        self.calibration_supported = False
        self.faults = 0
        self.fault_active = False
        self.error = None
        self.stream_paused = False
        self.ser = ser
        self.port = port
        self.connected = True
        self.thread = threading.Thread(target=self._read, daemon=True)
        self.thread.start()
        time.sleep(1.2)
        self.refresh_info()

    def disconnect(self):
        self.connected = False
        ser, self.ser = self.ser, None
        if ser is not None:
            try:
                ser.close()
            except Exception:
                pass
        self.port = None

    def write(self, text):
        if not self.connected or self.ser is None:
            raise RuntimeError("Board is not connected.")
        if text.startswith("STREAM"):
            self.stream_paused = text.split()[-1] == "0"
        with self.write_lock:
            self.ser.write((text + "\n").encode())
            self.ser.flush()

    def ask(self, text, prefix, timeout):
        while True:
            try:
                self.replies.get_nowait()
            except queue.Empty:
                break
        if text.startswith("STREAM"):
            self.stream_paused = text.split()[-1] == "0"
        self.write(text)
        end = time.time() + timeout
        while time.time() < end:
            try:
                line = self.replies.get(timeout=0.1)
            except queue.Empty:
                continue
            if line.startswith(prefix):
                return line
        return None

    def refresh_info(self):
        line = self.ask("i", "# STATUS", 3)
        if line:
            self._parse_status(line)
        line = self.ask("GETCAL", "# CAL src=", 2)
        self.calibration_supported = line is not None

    def _parse_status(self, line):
        m = re.search(r"id=([0-9A-Fa-f]{6})", line)
        if m:
            self.board_id = m.group(1).upper()
        m = re.search(r"mode=(\d)", line)
        if m:
            self.mode = int(m.group(1))

    def _read(self):
        buf = ""
        while self.connected:
            try:
                data = self.ser.read(256)
            except Exception as error:
                self.error = f"Lost connection: {error}"
                self.connected = False
                break
            if not data:
                continue
            buf += data.decode("utf-8", errors="ignore")
            *lines, buf = buf.split("\n")
            for line in lines:
                self._line(line.strip())

    def _line(self, line):
        m = PATTERN.search(line)
        if m:
            q = np.array([float(m.group(i)) for i in range(1, 5)])
            n = np.linalg.norm(q)
            if n < 1e-6:
                return
            a = float(m.group(6)) if m.group(6) else float("nan")
            now = time.time()
            with self.lock:
                self.count += 1
                self.samples.append((self.count, int(m.group(5)) / 1000.0, q / n, a))
                self.last_rx = now
                self.rate_times.append(now)
            return

        if not line.startswith("#"):
            return

        self.log.append(line)

        if line.startswith("# STATUS"):
            self._parse_status(line)

        if line.startswith("# MODE"):
            mm = re.search(r"mode=(\d)", line)
            if mm:
                self.mode = int(mm.group(1))

        if "MODE" in line or "REINIT" in line:
            self.marker_at = self.count
            self.marker_count += 1

        if "not responding" in line:
            self.faults += 1
            self.fault_active = True
        elif "RECOVERED" in line:
            self.fault_active = False

        if line.startswith("# CAL src="):
            self.cal = parse_cal(line)
            if self.cal.get("id"):
                self.board_id = self.cal["id"]

        self.replies.put(line)

    def since(self, n0):
        with self.lock:
            return [s for s in self.samples if s[0] > n0]

    def latest(self):
        with self.lock:
            return self.samples[-1] if self.samples else None

    def recent(self, secs):
        with self.lock:
            if not self.samples:
                return []
            t_last = self.samples[-1][1]
            out = []
            for s in reversed(self.samples):
                if s[1] < t_last - secs:
                    break
                out.append(s)
        return out[::-1]

    def rate(self):
        now = time.time()
        with self.lock:
            return sum(1 for t in self.rate_times if now - t <= 1.0)

    def set_mode(self, m):
        m0 = self.marker_count
        self.write(str(m))
        end = time.time() + 4
        while time.time() < end and self.marker_count == m0:
            time.sleep(0.05)
        if self.marker_count == m0:
            raise RuntimeError("The board did not respond to the mode change.")
        self.mode = m

    def restart_filter(self):
        m0 = self.marker_count
        self.write("r")
        end = time.time() + 4
        while time.time() < end and self.marker_count == m0:
            time.sleep(0.05)

    def sensor_state(self):
        if not self.connected:
            return "offline"
        if self.fault_active:
            return "fault"
        if self.stream_paused:
            return "paused"
        if time.time() - self.last_rx > 2.0:
            return "nodata"
        return "ok"


def parse_cal(line):
    def vec(key):
        m = re.search(rf"{key}=([-+0-9.eE,]+)", line)
        if not m:
            return None
        try:
            return [float(v) for v in m.group(1).split(",")]
        except ValueError:
            return None

    src = re.search(r"src=(\S+)", line)
    ident = re.search(r"id=(\S+)", line)
    score = re.search(r"score=(\S+)", line)
    return {
        "src": src.group(1) if src else None,
        "id": ident.group(1) if ident else None,
        "gyro": vec("gyro"),
        "offset": vec("offset"),
        "scale": vec("scale"),
        "score": float(score.group(1)) if score else 0.0,
    }


board = Board()
