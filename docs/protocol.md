# Firmware Protocol

Reference for anyone talking to a tracker without IMU Studio (for example the LabVIEW VI or a script of your own).

## USB serial (115200 baud)

### Data lines (50 Hz, while streaming is on)

```
QW:0.999512,QX:0.012207,QY:-0.004883,QZ:0.028320,T:123456,A:9.812
```

| Field | Meaning |
|---|---|
| `QW QX QY QZ` | Orientation quaternion |
| `T` | Board time in milliseconds |
| `A` | Accelerometer magnitude in m/s² (about 9.81 at rest) |

Lines starting with `#` are status or log messages.

### Single-key commands

| Key | Action |
|---|---|
| `1` / `2` | Filter mode: Improved / Adaptive (default) |
| `r` | Re-initialize orientation (keep the board still) |
| `i` | Print status |
| `x` | Toggle streaming on or off |

### Line commands (end with a newline)

| Command | Action |
|---|---|
| `STATUS` | Print mode, beta, faults, calibration and Wi-Fi state |
| `STREAM 0` / `STREAM 1` | Turn streaming off / on |
| `MODE 1` / `MODE 2` | Set filter mode |
| `SAMPLE n` | Average `n` raw samples (50–1000) and print mean and standard deviation |
| `GETCAL` | Print the active calibration |
| `SETCAL gx gy gz ox oy oz sx sy sz score` | Validate and save a calibration to flash |
| `CLEARCAL` | Erase the stored calibration and go back to the defaults |

## Wi-Fi UDP (port 5005)

Each tracker sends one packet per output sample to `PC_IP`:

```
A1B2C3,123456,0.99951,0.01221,-0.00488,0.02832
```

`board id, time ms, qw, qx, qy, qz`. The board ID comes from the chip's MAC address, so the same firmware works on every tracker.
