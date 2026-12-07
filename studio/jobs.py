"""Background tasks: baseline tests and calibration."""

import copy
import json
import os
import threading
import time
from datetime import datetime

import numpy as np

import config
from analysis import analyze_shake, analyze_still, check_still, face_name, face_of, fit_calibration, health_problems, norm_errors, pose_too_close, save_result, score_from_error, take_sample, verdict_word
from board import board, parse_cal
from config import CHUNKS, GRAVITY, GYRO_BIAS_MAX, LOOSE, MAX_TILT_FRACTION, MIN_FACE_FRACTION, MIN_SCORE, MODE_NAMES, OFFSET_MAX, ORIENT_SETTLE_DEG, SCALE_MAX, SCALE_MIN, SETTLE_S, STRICT, TILT_SETTLE_DEG, TITLES, VALIDATION_POSES
from maths import euler_deg, face_label, fnum, mean_quat, orient_angle_deg, settle_time, tilt_angle_deg, wrap180


class Cancelled(Exception):
    pass


class TestFailed(Exception):
    pass


class Job(threading.Thread):

    def __init__(self, kind, params):
        super().__init__(daemon=True)
        self.kind = kind
        self.params = params
        self.cancel_flag = False
        self.event = threading.Event()
        self.choice = None
        self.lock = threading.Lock()
        self.state = {
            "kind": kind,
            "title": TITLES[kind],
            "status": "running",
            "step": "",
            "instruction": "",
            "message": "",
            "progress": None,
            "seconds_left": None,
            "buttons": [],
            "chips": [],
            "results": [],
            "error": None,
            "seq": 0,
        }

    def update(self, **kw):
        with self.lock:
            for k, v in kw.items():
                if k in ("step", "instruction") and self.state.get(k) != v:
                    self.state["seq"] += 1
                self.state[k] = v

    def snapshot(self):
        with self.lock:
            return copy.deepcopy(self.state)

    def add_result(self, **r):
        with self.lock:
            self.state["results"].append(r)

    def cancel(self):
        self.cancel_flag = True
        self.event.set()

    def answer(self, choice):
        with self.lock:
            ids = [b["id"] for b in self.state["buttons"]]
        if choice in ids:
            self.choice = choice
            self.event.set()
            return True
        return False

    def check(self):
        if self.cancel_flag:
            raise Cancelled()
        if not board.connected:
            raise TestFailed("The board was disconnected.")

    def pause(self, seconds):
        end = time.time() + seconds
        while time.time() < end:
            self.check()
            time.sleep(0.05)

    def countdown(self, seconds, text):
        t0 = time.time()
        while True:
            self.check()
            el = time.time() - t0
            if el >= seconds:
                break
            msg = text(el) if callable(text) else text
            self.update(instruction=msg, progress=el / seconds, seconds_left=seconds - el)
            time.sleep(0.1)
        self.update(progress=None, seconds_left=None)

    def ask(self, instruction, buttons=None, step=None, message=""):
        buttons = buttons or [("ready", "Ready", True)]
        self.event.clear()
        self.choice = None
        kw = {"step": step} if step else {}
        self.update(
            status="waiting",
            instruction=instruction,
            message=message,
            progress=None,
            seconds_left=None,
            buttons=[{"id": i, "label": l, "primary": p} for i, l, p in buttons],
            **kw,
        )
        while not self.event.wait(0.1):
            self.check()
        self.check()
        c = self.choice
        self.update(status="running", buttons=[], message="")
        return c

    def need_sensor(self):
        if not board.connected:
            raise TestFailed("The board is not connected.")
        if board.fault_active:
            raise TestFailed("The sensor is not responding. Check the wiring first.")
        if board.latest() is None or time.time() - board.last_rx > 2.0:
            raise TestFailed("No data is coming from the board.")

    def current_quat(self, secs=1.0):
        s = board.recent(secs)
        if not s:
            raise TestFailed("No data is coming from the board.")
        return mean_quat([x[2] for x in s])

    def finish(self, test, title, metrics, lines, problems=None, face=None, verdict=None):
        if problems:
            self.add_result(test=test, title=title, ok=False, saved=False, problems=problems,
                            lines=[], verdict=None, face=face)
            return
        save_result(test, metrics, face=face, note=verdict)
        self.add_result(test=test, title=title, ok=True, saved=True, problems=[],
                        lines=lines, verdict=verdict, face=face)

    def run(self):
        try:
            getattr(self, "job_" + self.kind)()
            self.update(status="done", buttons=[], progress=None, seconds_left=None, message="",
                        instruction="Finished.", step="")
        except Cancelled:
            self.update(status="cancelled", buttons=[], progress=None, seconds_left=None, message="",
                        instruction="Cancelled. Nothing was saved from this run.", step="")
        except TestFailed as e:
            self.update(status="error", buttons=[], progress=None, seconds_left=None, message="",
                        instruction="Stopped.", step="", error=str(e))
        except Exception as e:
            self.update(status="error", buttons=[], progress=None, seconds_left=None, message="",
                        instruction="Stopped.", step="", error=f"Unexpected problem: {e}")
        finally:
            if self.kind in ("calibrate", "reset_cal"):
                try:
                    board.write("STREAM 1")
                except Exception:
                    pass

    def job_startup(self):
        self.need_sensor()
        self.ask("Put the board on a flat surface and let go of it. It will measure for 15 seconds.",
                 step="Startup")
        faults0 = board.faults
        m0 = board.marker_count
        board.write("r")
        end = time.time() + 4
        while time.time() < end and board.marker_count == m0:
            self.check()
            time.sleep(0.05)
        if board.marker_count == m0:
            raise TestFailed("The board did not respond to the restart.")
        idx = board.marker_at
        self.countdown(15, "Measuring. Keep the board still.")
        data = board.since(idx)
        if len(data) < 100:
            raise TestFailed("Not enough data was received.")
        problems = health_problems(data, faults0, resting=True)
        t = np.array([d[1] for d in data])
        Q = np.array([d[2] for d in data])
        final = mean_quat(Q[t >= t[-1] - 3.0])
        face = face_label(final)
        tilt = np.array([tilt_angle_deg(q, final) for q in Q])
        orient = np.array([orient_angle_deg(q, final) for q in Q])
        metrics = {
            "initial_tilt_error_deg": tilt[0],
            "initial_orientation_error_deg": orient[0],
            "tilt_settle_s": settle_time(t, tilt, TILT_SETTLE_DEG),
            "orientation_settle_s": settle_time(t, orient, ORIENT_SETTLE_DEG),
        }
        lines = [
            ["Board orientation", face],
            ["Starting tilt error", fnum(metrics["initial_tilt_error_deg"], " °", 1)],
            ["Starting orientation error", fnum(metrics["initial_orientation_error_deg"], " °", 1)],
            ["Time to settle (tilt)", fnum(metrics["tilt_settle_s"], " s")],
            ["Time to settle (full)", fnum(metrics["orientation_settle_s"], " s")],
        ]
        self.finish("startup", "Startup", metrics, lines, problems, face)

    def job_still(self):
        self.need_sensor()
        duration = int(self.params.get("duration", 120))
        duration = max(10, min(600, duration))
        self.ask("Secure the board so it cannot move, leave some slack in the cable, and do not touch the table. "
                 f"The test takes about {duration // 60 + 1} minutes.", [("ready", "Start", True)], step="Still drift")
        self.countdown(10, "Settling. Do not touch anything.")
        faults0 = board.faults
        idx = board.count
        self.countdown(duration, "Recording. Keep everything still.")
        data = board.since(idx)
        if len(data) < 200:
            raise TestFailed("Not enough data was received.")
        problems = health_problems(data, faults0, resting=True)
        if problems:
            self.finish("still_drift", "Still drift", {}, [], problems)
            return
        t = np.array([d[1] for d in data])
        Q = np.array([d[2] for d in data])
        A = np.array([d[3] for d in data])
        metrics, verdict, roll, pitch, yaw = analyze_still(t, Q, A)
        face = face_label(mean_quat(Q[t >= t[-1] - 2.0]))
        lines = [
            ["Board orientation", face],
            ["Tilt drift, start to end", fnum(metrics["tilt_drift_deg"], " °")],
            ["Tilt range (smoothed)", fnum(metrics["tilt_range_deg"], " °")],
            ["Sudden steps", f"{int(metrics['step_events'])} (largest {metrics['largest_step_deg']:.2f} ° in 0.5 s)"],
            ["Yaw drift", f"{metrics['yaw_drift_deg_per_min']:+.2f} °/min"],
            ["Noise, roll and pitch", f"{metrics['roll_noise_std_deg']:.3f} ° and {metrics['pitch_noise_std_deg']:.3f} °"],
        ]
        if "accel_mag_mean" in metrics:
            mag = metrics["accel_mag_mean"]
            lines.append(["Gravity reading", f"{mag:.3f} m/s2 (ideal {GRAVITY:.2f})"])
            if abs(mag - GRAVITY) > 0.3:
                verdict += " The gravity reading is more than 0.3 off, so accelerometer calibration is weak."
        os.makedirs(config.LOG_FOLDER, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        name = MODE_NAMES.get(board.mode, "mode")
        path = os.path.join(config.LOG_FOLDER, f"still_log_{name}_{stamp}.csv")
        with open(path, "w") as f:
            f.write("t_s,qw,qx,qy,qz,roll_deg,pitch_deg,yaw_deg,accel_mag\n")
            for i in range(len(t)):
                f.write(f"{t[i]:.3f},{Q[i][0]:.6f},{Q[i][1]:.6f},{Q[i][2]:.6f},{Q[i][3]:.6f},"
                        f"{roll[i]:.3f},{pitch[i]:.3f},{yaw[i]:.3f},{A[i]:.4f}\n")
        lines.append(["Raw data file", os.path.join("logs", os.path.basename(path))])
        self.finish("still_drift", "Still drift", metrics, lines, None, face, verdict)

    def job_rotate(self):
        self.need_sensor()
        trials = max(1, min(10, int(self.params.get("trials", 3))))
        faults0 = board.faults
        idx0 = board.count
        tilt_errs, yaw_errs, orient_errs = [], [], []
        face = None
        for i in range(trials):
            step = f"Rotate and return, trial {i + 1} of {trials}"
            self.ask("Place the board flat on the table, in a spot you can find again, then press Ready.", step=step)
            self.update(instruction="Hold on, reading the starting position.")
            self.pause(2.0)
            start = self.current_quat()
            if face is None:
                face = face_label(start)
            self.ask("Pick it up, rotate it quickly by about 90 degrees, and put it back in exactly the same spot. "
                     "Press Done once it is back and still.", [("done", "Done", True)], step=step)
            self.update(instruction="Hold on, reading the end position.")
            self.pause(2.0)
            end = self.current_quat()
            tilt_errs.append(tilt_angle_deg(start, end))
            yaw_errs.append(wrap180(euler_deg(end)[2] - euler_deg(start)[2]))
            orient_errs.append(orient_angle_deg(start, end))
        problems = health_problems(board.since(idx0), faults0)
        metrics = {
            "trials": trials,
            "tilt_error_mean_deg": np.mean(tilt_errs),
            "tilt_error_max_deg": np.max(tilt_errs),
            "yaw_error_mean_abs_deg": np.mean(np.abs(yaw_errs)),
            "orientation_error_mean_deg": np.mean(orient_errs),
            "orientation_error_max_deg": np.max(orient_errs),
        }
        lines = [
            ["Board orientation", face],
            ["Tilt error", f"mean {metrics['tilt_error_mean_deg']:.2f} °, worst {metrics['tilt_error_max_deg']:.2f} °"],
            ["Yaw error", f"mean {metrics['yaw_error_mean_abs_deg']:.2f} °"],
            ["Full orientation error", f"mean {metrics['orientation_error_mean_deg']:.2f} °, worst {metrics['orientation_error_max_deg']:.2f} °"],
        ]
        for i in range(trials):
            lines.append([f"Trial {i + 1}", f"tilt {tilt_errs[i]:.2f} °, yaw {yaw_errs[i]:+.2f} °"])
        self.finish("rotate_return", "Rotate and return", metrics, lines, problems, face)

    def job_shake(self):
        self.need_sensor()
        self.ask("Place the board flat on the table, then press Ready.", step="Shake recovery")
        self.update(instruction="Hold on, reading the starting position.")
        self.pause(2.0)
        base = self.current_quat()
        face = face_label(base)
        self.ask("When you press Start, shake the board hard for about 5 seconds, set it back flat in the "
                 "same spot, and leave it alone. Recording lasts 25 seconds.", [("start", "Start", True)])
        faults0 = board.faults
        idx = board.count

        def text(el):
            if el < 9:
                return "Shake the board hard now."
            return "Set it back flat in the same spot and leave it alone."

        self.countdown(25, text)
        data = board.since(idx)
        if len(data) < 200:
            raise TestFailed("Not enough data was received.")
        problems = health_problems(data, faults0)
        if problems:
            self.finish("shake_recovery", "Shake recovery", {}, [], problems)
            return
        t = np.array([d[1] for d in data])
        Q = np.array([d[2] for d in data])
        metrics = analyze_shake(t, Q, base)
        if metrics is None:
            self.finish("shake_recovery", "Shake recovery", {}, [],
                        ["No motion was detected. Shake harder, and start right after pressing Start."])
            return
        lines = [
            ["Board orientation", face],
            ["Shaking", f"{metrics['motion_duration_s']:.1f} s"],
            ["Tilt error when it stopped", fnum(metrics["tilt_error_at_stop_deg"], " °")],
            ["Tilt error after 1 s", fnum(metrics["tilt_error_1s_deg"], " °")],
            ["Tilt error after 3 s", fnum(metrics["tilt_error_3s_deg"], " °")],
            ["Tilt error at the end", fnum(metrics["tilt_error_final_deg"], " °")],
            ["Recovery time (under 2 °)", fnum(metrics["recovery_time_s"], " s")],
        ]
        verdict = None
        if metrics["still_time_after_stop_s"] < 6.0:
            verdict = (f"Only {metrics['still_time_after_stop_s']:.1f} s of stillness at the end, "
                       "so the recovery numbers may be cut short.")
        self.finish("shake_recovery", "Shake recovery", metrics, lines, None, face, verdict)

    def job_all(self):
        for name in ("startup", "rotate", "shake", "still"):
            self.check()
            getattr(self, "job_" + name)()

    def job_reset_cal(self):
        board.ask("STREAM 0", "# STREAM", 2)
        line = board.ask("CLEARCAL", "# CAL CLEARED", 3)
        if line is None:
            raise TestFailed("The board did not confirm the reset. Is the calibrated firmware uploaded?")
        board.ask("GETCAL", "# CAL src=", 2)
        self.add_result(test="reset_cal", title="Calibration reset", ok=True, saved=False, problems=[],
                        lines=[["Result", "The board now uses its built-in default calibration."]],
                        verdict=None, face=None)

    def capture(self, limits):
        self.update(message="Hold still...")
        self.pause(SETTLE_S)
        last = "no steady moment was found"
        for _ in range(CHUNKS):
            self.check()
            s = take_sample()
            if s is None:
                return None, "no data came from the sensor, check the wiring"
            p = check_still(s, limits)
            if p is None:
                return s, None
            last = p
        return None, last

    def set_chip(self, label, done):
        with self.lock:
            for c in self.state["chips"]:
                if c["label"] == label:
                    c["done"] = done

    def job_calibrate(self):
        if not board.calibration_supported:
            raise TestFailed("This board is not running the calibrated firmware. Upload tracker_wifi_v3.ino first.")
        self.need_sensor()
        board.ask("STREAM 0", "# STREAM", 2)
        time.sleep(0.3)

        board.ask("GETCAL", "# CAL src=", 2)
        current = board.cal or {}
        old_offset = np.array(current["offset"]) if current.get("offset") else None
        old_scale = np.array(current["scale"]) if current.get("scale") else None

        warm = int(self.params.get("warmup", 60))
        if warm > 0:
            self.ask(f"Leave the board powered and still on the table for a {warm} second warm-up.",
                     [("ready", "Start warm-up", True)], step="Warm-up")
            self.countdown(warm, "Warming up. Leave the board alone.")

        face_labels = [face_name(i, s) for i in range(3) for s in (1, -1)]
        chips = [{"label": f"{n} up", "done": False} for n in face_labels]
        chips += [{"label": f"Angle {k + 1}", "done": False} for k in range(VALIDATION_POSES)]
        self.update(chips=chips)

        faces, gyros, points, validation = {}, [], [], []

        note = ""
        while len(faces) < 6:
            n = len(faces)
            self.ask("Put the board down on a side you have not done yet, in any order. Then take your hands off "
                     "it and press Ready. You get a moment to let go before it measures.",
                     step=f"Six sides, {n} of 6 done",
                     message=(note + " " if note else "") + "Rest it on a table or book. Header pins make some sides wobbly, so lean it on something flat.")
            s, problem = self.capture(STRICT)
            if problem:
                note = f"Not captured: {problem}. Try again."
                continue
            i, sign, frac = face_of(s["a"])
            if frac < MIN_FACE_FRACTION:
                note = f"Not captured: not flat enough on a side ({frac * 100:.0f} percent, need 85)."
                continue
            if (i, sign) in faces:
                note = f"Not captured: {face_name(i, sign)} is already done. Use a different side."
                continue
            faces[(i, sign)] = s["a"]
            gyros.append(s["g"])
            points.append(s["a"])
            self.set_chip(f"{face_name(i, sign)} up", True)
            note = f"Captured {face_name(i, sign)} up."

        while len(validation) < VALIDATION_POSES:
            n = len(validation)
            self.ask("Now hold or lean the board at about 45 degrees, in a different direction each time, then "
                     "press Ready. It only needs to be roughly steady. These poses check the result.",
                     step=f"Angled poses, {n} of {VALIDATION_POSES} done", message=note)
            s, problem = self.capture(LOOSE)
            if problem:
                note = f"Not captured: {problem}. Try again."
                continue
            i, sign, frac = face_of(s["a"])
            if frac > MAX_TILT_FRACTION:
                note = "Not captured: too close to a flat side. Tilt it about 45 degrees."
                continue
            if pose_too_close(s["a"], points):
                note = "Not captured: too close to an earlier pose. Use a different angle."
                continue
            validation.append(s["a"])
            points.append(s["a"])
            self.set_chip(f"Angle {len(validation)}", True)
            note = f"Captured angle {len(validation)}."

        self.update(step="Working out the result", instruction="Calculating...", message="")
        offset, scale = fit_calibration(list(faces.values()), faces)
        final_offset, final_scale = fit_calibration(points, faces)
        errors = norm_errors(validation, offset, scale)
        score = score_from_error(errors.max())
        gyro_set = np.array(gyros)
        gyro_bias = np.median(gyro_set, axis=0)
        gyro_spread = float((gyro_set.max(axis=0) - gyro_set.min(axis=0)).max())

        lines = [
            ["Gyro bias (rad/s)", " ".join(f"{v:+.5f}" for v in gyro_bias)],
            ["Gyro consistency", f"{gyro_spread:.4f} rad/s spread" + (" (high, a side was not fully still)" if gyro_spread > 0.02 else "")],
            ["Accel offset", " ".join(f"{v:+.4f}" for v in final_offset)],
            ["Accel scale", " ".join(f"{v:.5f}" for v in final_scale)],
        ]

        worse = False
        if old_offset is not None and old_scale is not None:
            before = norm_errors(validation, old_offset, old_scale)
            lines.append(["Gravity error on check poses", f"before {before.max():.3f}, after {errors.max():.3f} m/s2"])
            worse = errors.max() > before.max()
        else:
            lines.append(["Gravity error on check poses", f"{errors.max():.3f} m/s2"])
        lines.append(["Quality score", f"{score} of 100, {verdict_word(score)}"])

        problem = None
        if np.abs(gyro_bias).max() > GYRO_BIAS_MAX:
            problem = "The gyro bias is too large."
        elif np.abs(final_offset).max() > OFFSET_MAX:
            problem = "The accelerometer offset is too large."
        elif final_scale.min() < SCALE_MIN or final_scale.max() > SCALE_MAX:
            problem = "The accelerometer scale is out of range."
        elif score < MIN_SCORE:
            problem = "The quality is too low. Put each side down firmly and let go of the board."
        elif worse:
            problem = "This is not better than the current calibration, so it was not saved. Your current one is already good."

        if problem:
            self.add_result(test="calibration", title="Calibration", ok=False, saved=False,
                            problems=[problem], lines=lines, verdict=None, face=None)
            return

        choice = self.ask("Save this calibration to the board?",
                          [("save", "Save to board", True), ("skip", "Do not save", False)],
                          step="Save", message=f"Score {score} of 100, {verdict_word(score)}.")
        if choice != "save":
            self.add_result(test="calibration", title="Calibration", ok=True, saved=False, problems=[],
                            lines=lines, verdict="Not saved. The board keeps its current calibration.", face=None)
            return

        cmd = "SETCAL " + " ".join(f"{v:.6f}" for v in [*gyro_bias, *final_offset, *final_scale]) + f" {score}"
        reply = board.ask(cmd, "# CAL", 3)
        if reply is None or "SAVED" not in reply:
            raise TestFailed(f"The board did not save it: {reply}")

        back = board.ask("GETCAL", "# CAL src=", 3)
        cal = parse_cal(back) if back else None
        ok = (
            cal is not None
            and cal["src"] == "STORED"
            and np.allclose(cal["gyro"], gyro_bias, atol=1e-5)
            and np.allclose(cal["offset"], final_offset, atol=1e-5)
            and np.allclose(cal["scale"], final_scale, atol=1e-5)
        )
        if not ok:
            raise TestFailed("It was saved but the read-back did not match. Run the calibration again.")

        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        bid = board.board_id or "unknown"
        path = os.path.join(config.FOLDER, f"calibration_{bid}_{stamp}.json")
        with open(path, "w") as f:
            json.dump({
                "board_id": bid,
                "time": datetime.now().isoformat(timespec="seconds"),
                "gyro_bias": gyro_bias.tolist(),
                "accel_offset": final_offset.tolist(),
                "accel_scale": final_scale.tolist(),
                "score": score,
                "check_errors_m_s2": errors.tolist(),
            }, f, indent=2)

        lines.append(["Backup file", os.path.basename(path)])
        self.add_result(test="calibration", title="Calibration", ok=True, saved=True, problems=[],
                        lines=lines, verdict="Saved and verified. It loads automatically at every power-up.",
                        face=None)

        self.ask("Place the board flat and still, then press Ready to restart the filter.",
                 step="Restart", message="")
        board.write("STREAM 1")
        time.sleep(0.2)
        board.restart_filter()


job_lock = threading.Lock()


current_job = None


def start_job(kind, params):
    global current_job
    with job_lock:
        if current_job is not None and current_job.is_alive():
            return False, "A task is already running."
        if kind not in TITLES:
            return False, "Unknown task."
        if not board.connected:
            return False, "Connect a board first."
        current_job = Job(kind, params)
        current_job.start()
        return True, ""


def get_job():
    return current_job


def clear_job():
    global current_job
    current_job = None


def is_busy():
    return current_job is not None and current_job.is_alive()
