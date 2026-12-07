"""Quaternion and orientation helpers."""

import math

import numpy as np


def tilt_vec(q):
    w, x, y, z = q
    return np.array([2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)])


def tilt_angle_deg(qa, qb):
    c = float(np.clip(np.dot(tilt_vec(qa), tilt_vec(qb)), -1.0, 1.0))
    return math.degrees(math.acos(c))


def orient_angle_deg(qa, qb):
    d = min(1.0, abs(float(np.dot(qa, qb))))
    return math.degrees(2.0 * math.acos(d))


def euler_deg(q):
    w, x, y, z = q
    roll = math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y))
    pitch = math.asin(max(-1.0, min(1.0, 2 * (w * y - z * x))))
    yaw = math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))
    return np.degrees([roll, pitch, yaw])


def mean_quat(quats):
    quats = list(quats)
    ref = quats[0]
    acc = np.zeros(4)
    for q in quats:
        acc += q if np.dot(q, ref) >= 0 else -q
    return acc / np.linalg.norm(acc)


def wrap180(a):
    return (a + 180.0) % 360.0 - 180.0


def face_label(q):
    z = tilt_vec(q)[2]
    if z > 0.8:
        return "sensor Z up"
    if z < -0.8:
        return "sensor Z down"
    return "tilted"


def settle_time(t, err, thresh):
    bad = np.where(err > thresh)[0]
    if len(bad) == 0:
        return 0.0
    if bad[-1] >= len(t) - 1:
        return None
    return float(t[bad[-1] + 1] - t[0])


def fnum(v, unit="", digits=2):
    if v is None:
        return "did not settle"
    return f"{v:.{digits}f}{unit}"
