# IMU Motion Trackers

Wireless ESP32 + MPU6050 orientation trackers, plus a browser app to calibrate them, test them and watch them move in 3D.

<!-- ![Live tracker demo](docs/media/demo.gif) -->

## Overview
- Each tracker runs a Madgwick filter on the ESP32 and sends its orientation over **USB** or **Wi-Fi**.
- **IMU Studio**, a local web app, guides you through a six-sided calibration that is saved on the board.
- Built-in tests check startup, drift, rotate-and-return accuracy and shake recovery.
- Several Wi-Fi trackers can drive a simple **upper- or lower-body skeleton**.
- An optional **LabVIEW** VI shows a single tracker as a rotating 3D box.

![System overview](docs/architecture.svg)

## Hardware
| Part | Qty per tracker |
|---|---|
| ESP32 dev board with native USB | 1 |
| MPU6050 module (GY-521) | 1 |
| Jumper wires | 4 |

![Wiring diagram](docs/wiring.svg)

<!-- ![Assembled tracker](docs/media/hardware.jpg) -->

## Built With
ESP32 (Arduino) · Adafruit MPU6050 · Python · NumPy · pySerial · HTML/JS · LabVIEW (optional)

## Installation

### 1. Firmware
1. In the Arduino IDE, install the **esp32** boards package (Espressif) and the **Adafruit MPU6050** library (accept its dependencies).
2. Copy `firmware/tracker_wifi_v3/secrets.example.h` to `secrets.h` in the same folder and fill in your Wi-Fi name (2.4 GHz), password and your PC's IP address.
3. Open `tracker_wifi_v3.ino`, select your board and port, and upload. Use the same firmware for every tracker.

### 2. IMU Studio
```bash
cd studio
pip install -r requirements.txt
```

## Usage
1. Plug a tracker in by USB.
2. Start the app. It opens in your browser at `http://127.0.0.1:8765`.
   ```bash
   python imu_studio.py          # reconnects to the last port used
   python imu_studio.py COM5     # or pick a port
   ```
3. On the **Calibration** tab, run **Calibration** and follow the prompts (rest the board on each of its six sides).
4. Unplug it and power it from a battery or charger. Wi-Fi trackers show up on the **Trackers** tab automatically.
5. Assign trackers to body parts on the **Skeleton** tab.

<!-- ![Skeleton view](docs/media/skeleton.gif) -->

Serial commands and packet formats are documented in [docs/protocol.md](docs/protocol.md).

### LabVIEW Visualizer (optional)
Open `labview/Visualizer.vi` (saved in LabVIEW 2025 Q3; needs NI-VISA), choose the tracker's COM port and run it. Close IMU Studio first, because only one program can use the port at a time.

## Repository Layout
```
firmware/tracker_wifi_v3/   ESP32 firmware
studio/                     IMU Studio (Python server + web UI)
labview/                    LabVIEW 3D visualizer
docs/                       Diagrams, protocol, media
```

## Notes
- Allow **UDP port 5005** through Windows Firewall, or Wi-Fi trackers will not appear.
- The PC and the trackers must be on the same 2.4 GHz network.
- Calibrations, test results, logs and profiles are saved next to `imu_studio.py` and are not committed.
- Tested on: <!-- TODO: e.g. Windows 11, Python 3.12, ESP32-C3 SuperMini -->

## Acknowledgements
Orientation filter based on Sebastian Madgwick's gradient-descent AHRS algorithm. Ideas and reference material from:
- [jremington/MPU-6050-Fusion](https://github.com/jremington/MPU-6050-Fusion)
- [smetanadvorak/mpu6050_madgwick_2channel](https://github.com/smetanadvorak/mpu6050_madgwick_2channel)
- [jakhon37/imu_viz](https://github.com/jakhon37/imu_viz)
- [CanavarB/MOCAP](https://github.com/CanavarB/MOCAP)
- [thecorecomet/COMET-AIR-MOUSE](https://github.com/thecorecomet/COMET-AIR-MOUSE)
- [samuko-things/arduino_mpu6050](https://github.com/samuko-things/arduino_mpu6050)
- [MianIdrees/mpu6050_interfacing_with_ESP32_using_ESP-IDF](https://github.com/MianIdrees/mpu6050_interfacing_with_ESP32_using_ESP-IDF)
- [Arduino Forum: MPU-6050 yaw, pitch and roll](https://forum.arduino.cc/t/mpu-6050-calculating-yaw-pitch-and-roll/1360842/7)
- [DIY wearable IMU tracking sensor](https://inmagicwetrust.wordpress.com/2015/11/04/diy-project-wearable-imu-tracking-sensor/)

## License
MIT. See [LICENSE](LICENSE).
