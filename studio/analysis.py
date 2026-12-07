"""Test analysis, results storage and calibration fitting."""

import json
import math
import re
import threading
from datetime import datetime

import numpy as np

import config
from board import board
from config import AXES, CHUNK, GAP_LIMIT_S, GRAVITY, MIN_POSE_ANGLE_DEG, MIN_SCORE, MODE_NAMES, MOTION_DPS, REST_MAX, REST_MIN, STEP_DEG, STEP_WINDOW_S, TILT_SETTLE_DEG
from maths import euler_deg, mean_quat, orient_angle_deg, settle_time, tilt_angle_deg


results_lock = threading.Lock()


def save_result(test, metrics, face=None, note=None):
    record = {
        "time": datetime.now().isoformat(timespec="seconds"),
        "mode": MODE_NAMES.get(board.mode, str(board.mode)),
        "test": test,
        "face_up": face,
        "note": note,
        "metrics": {k: (None if v is None else float(v)) for k, v in metrics.items()},
    }
    with results_lock:
        try:
            with open(config.RESULTS_FILE, "r") as f:
                data = json.load(f)
        except (OSError, ValueError):
            data = []
        data.append(record)
        with open(config.RESULTS_FILE, "w") as f:
            json.dump(data, f, indent=2)


def load_results():
    with results_lock:
        try:
            with open(config.RESULTS_FILE, "r") as f:
                return json.load(f)
        except (OSError, ValueError):
            return []


def health_problems(data, faults0, resting=False):
    problems = []

    if board.faults > faults0:
        problems.append("The board reported a sensor fault (loose wire?).")

    if len(data) > 1:
        dt = np.diff(np.array([d[1] for d in data]))
        if dt.min() < 0:
            problems.append("The board restarted during the test.")
        if dt.max() > GAP_LIMIT_S:
            problems.append(f"There was a data gap of {dt.max():.1f} s.")

    A = np.array([d[3] for d in data])
    A = A[~np.isnan(A)]

    if len(A) > 20:
        if A.std() < 0.0005:
            problems.append("The accelerometer reading never changes.")
        if resting and not REST_MIN <= A.mean() <= REST_MAX:
            problems.append(f"Accel magnitude {A.mean():.2f} m/s2 is not near 9.8.")

    return problems


def analyze_still(t, Q, A):
    first = mean_quat(Q[t <= t[0] + 2.0])
    last = mean_quat(Q[t >= t[-1] - 2.0])

    euler = np.array([euler_deg(q) for q in Q])
    roll = np.degrees(np.unwrap(np.radians(euler[:, 0])))
    pitch = euler[:, 1]
    yaw = np.degrees(np.unwrap(np.radians(euler[:, 2])))

    yaw_slope = np.polyfit(t - t[0], yaw, 1)[0]

    rel = np.array([tilt_angle_deg(q, first) for q in Q])
    k = 25
    sm = np.convolve(rel, np.ones(k) / k, mode="same")[k:-k]
    ts = t[k:-k]

    dtm = float(np.median(np.diff(t)))
    win = max(1, int(round(STEP_WINDOW_S / dtm)))

    delta = sm[win:] - sm[:-win]
    big = np.abs(delta) > STEP_DEG
    edges = np.diff(np.concatenate([[0], big.astype(int)]))
    events = int((edges == 1).sum())
    largest = float(np.abs(delta).max()) if len(delta) else 0.0

    x = ts - ts[0]
    pred = np.polyval(np.polyfit(x, sm, 1), x)
    ss_res = float(((sm - pred) ** 2).sum())
    ss_tot = float(((sm - sm.mean()) ** 2).sum())
    r2 = 1.0 - ss_res / ss_tot if ss_tot > 1e-9 else 0.0

    rng = float(sm.max() - sm.min())

    if rng < 1.0:
        verdict = "Stable: the tilt stayed within 1 degree."
    elif events > 0:
        verdict = (f"Steps: {events} sudden jump(s), the largest {largest:.1f} degrees in "
                   f"{STEP_WINDOW_S} s. The board was probably bumped.")
    elif r2 > 0.8:
        verdict = (f"Smooth ramp (R2 {r2:.2f}): a steady slide with no bumps. "
                   "This points to a real sensor, filter or I2C problem.")
    else:
        verdict = ("Wander: slow irregular movement. Check vibration, cable pull, "
                   "or the board rocking on its pins.")

    metrics = {
        "duration_s": t[-1] - t[0],
        "tilt_drift_deg": tilt_angle_deg(first, last),
        "tilt_range_deg": rng,
        "step_events": events,
        "largest_step_deg": largest,
        "ramp_r2": r2,
        "yaw_drift_deg_per_min": yaw_slope * 60.0,
        "roll_range_deg": roll.max() - roll.min(),
        "pitch_range_deg": pitch.max() - pitch.min(),
        "roll_noise_std_deg": roll.std(),
        "pitch_noise_std_deg": pitch.std(),
    }

    good = A[~np.isnan(A)]
    if len(good):
        metrics["accel_mag_mean"] = good.mean()
        metrics["accel_mag_std"] = good.std()

    return metrics, verdict, roll, pitch, yaw


def analyze_shake(t, Q, base):
    ang = np.zeros(len(Q))
    for i in range(1, len(Q)):
        ang[i] = orient_angle_deg(Q[i - 1], Q[i])

    dts = np.maximum(np.diff(t, prepend=t[0] - 0.02), 1e-3)
    speed = ang / dts
    sm = np.convolve(speed, np.ones(10) / 10, mode="same")

    moving = np.where(sm > MOTION_DPS)[0]

    if len(moving) == 0:
        return None

    last = int(moving[-1])
    tilt = np.array([tilt_angle_deg(q, base) for q in Q])

    def at(sec):
        i = int(np.searchsorted(t, t[last] + sec))
        return float(tilt[min(i, len(t) - 1)])

    return {
        "motion_duration_s": t[last] - t[moving[0]],
        "peak_speed_dps": float(sm.max()),
        "still_time_after_stop_s": t[-1] - t[last],
        "tilt_error_at_stop_deg": float(tilt[last]),
        "tilt_error_1s_deg": at(1.0),
        "tilt_error_3s_deg": at(3.0),
        "tilt_error_final_deg": float(tilt[t >= t[-1] - 2.0].mean()),
        "recovery_time_s": settle_time(t[last:], tilt[last:], TILT_SETTLE_DEG),
    }


def take_sample(n=CHUNK):
    line = board.ask(f"SAMPLE {n}", "# SAMPLE", n * 0.01 + 5)
    if line is None or "FAILED" in line:
        return None

    def vec(key):
        m = re.search(rf"\b{key}=([-+0-9.eE,]+)", line)
        return np.array([float(v) for v in m.group(1).split(",")])

    return {"a": vec("a"), "g": vec("g"), "sa": vec("sa"), "sg": vec("sg")}


def check_still(s, limits):
    accel_std, gyro_std, gyro_mean, mag_err = limits

    mag = float(np.linalg.norm(s["a"]))
    if abs(mag - GRAVITY) > mag_err:
        return f"the accelerometer magnitude {mag:.1f} is far from 9.8, check the sensor"

    a = float(s["sa"].max())
    g = float(s["sg"].max())

    if a > accel_std or g > gyro_std:
        return f"it is moving too much (accel {a:.2f} of {accel_std:.2f}, gyro {g:.3f} of {gyro_std:.3f})"

    if np.abs(s["g"]).max() > gyro_mean:
        return "the gyro reads a steady rotation, so the board is turning"

    return None


def face_of(a):
    i = int(np.argmax(np.abs(a)))
    return i, (1 if a[i] > 0 else -1), abs(a[i]) / np.linalg.norm(a)


def face_name(i, sign):
    return ("+" if sign > 0 else "-") + AXES[i]


def apply_cal(a, offset, scale):
    return (np.asarray(a) - offset) * scale


def fit_calibration(points, faces):
    offset = np.zeros(3)
    scale = np.ones(3)

    for i in range(3):
        hi = faces[(i, 1)]
        lo = faces[(i, -1)]
        offset[i] = (hi[i] + lo[i]) / 2.0
        scale[i] = 2.0 * GRAVITY / (hi[i] - lo[i])

    pts = np.array(points)

    for _ in range(30):
        u = (pts - offset) * scale
        n = np.linalg.norm(u, axis=1)
        r = GRAVITY - n
        J = np.zeros((len(pts), 6))
        J[:, :3] = (u * scale) / n[:, None]
        J[:, 3:] = -(u * (pts - offset)) / n[:, None]
        step, *_ = np.linalg.lstsq(J, -r, rcond=None)
        offset = offset + step[:3]
        scale = scale + step[3:]
        if np.abs(step).max() < 1e-10:
            break

    return offset, scale


def norm_errors(points, offset, scale):
    return np.array([abs(np.linalg.norm(apply_cal(p, offset, scale)) - GRAVITY) for p in points])


def score_from_error(max_err):
    return int(round(100 * min(1.0, max(0.0, 1.0 - max_err / 0.30))))


def verdict_word(score):
    if score >= 85:
        return "Excellent"
    if score >= 70:
        return "Good"
    if score >= MIN_SCORE:
        return "Fair"
    return "Poor"


def pose_too_close(a, previous):
    u = a / np.linalg.norm(a)
    for p in previous:
        c = np.dot(u, p / np.linalg.norm(p))
        if math.degrees(math.acos(max(-1.0, min(1.0, c)))) < MIN_POSE_ANGLE_DEG:
            return True
    return False
