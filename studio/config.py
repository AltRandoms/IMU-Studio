"""Settings, thresholds and file locations."""

import json
import os
import re


HTTP_HOST = "127.0.0.1"


HTTP_PORT = 8765


BAUD = 115200


UDP_PORT = int(os.environ.get("IMU_STUDIO_UDP", "5005"))


UDP_LOST_S = 1.0


UDP_MAX_TRACKERS = 32


FOLDER = os.path.dirname(os.path.abspath(__file__))


RESULTS_FILE = os.path.join(FOLDER, "baseline_results.json")


CONFIG_FILE = os.path.join(FOLDER, "imu_studio_config.json")


LOG_FOLDER = os.path.join(FOLDER, "logs")


GRAVITY = 9.80665


TILT_SETTLE_DEG = 2.0


ORIENT_SETTLE_DEG = 3.0


STEP_DEG = 1.0


STEP_WINDOW_S = 0.5


MOTION_DPS = 15.0


GAP_LIMIT_S = 1.0


REST_MIN = 8.5


REST_MAX = 11.0


CHUNK = 50


CHUNKS = 8


SETTLE_S = 1.5


STRICT = (0.08, 0.02, 0.15, 1.5)


LOOSE = (0.25, 0.10, 0.30, 2.0)


MIN_FACE_FRACTION = 0.85


MAX_TILT_FRACTION = 0.85


MIN_POSE_ANGLE_DEG = 20.0


GYRO_BIAS_MAX = 0.15


OFFSET_MAX = 2.5


SCALE_MIN = 0.90


SCALE_MAX = 1.10


MIN_SCORE = 50


AXES = "XYZ"


VALIDATION_POSES = 3


MODE_NAMES = {0: "legacy", 1: "improved", 2: "adaptive"}


NUM = r"([-+]?\d*\.?\d+)"


PATTERN = re.compile(rf"QW:{NUM},QX:{NUM},QY:{NUM},QZ:{NUM},T:(\d+)(?:,A:{NUM})?")


TITLES = {
    "startup": "Startup test",
    "still": "Still drift test",
    "rotate": "Rotate and return test",
    "shake": "Shake recovery test",
    "all": "All baseline tests",
    "calibrate": "Calibration",
    "reset_cal": "Reset calibration",
}


def load_config():
    try:
        with open(CONFIG_FILE, "r") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_config(cfg):
    try:
        with open(CONFIG_FILE, "w") as f:
            json.dump(cfg, f)
    except OSError:
        pass
