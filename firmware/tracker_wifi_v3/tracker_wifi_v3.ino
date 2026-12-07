#include <Wire.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <Preferences.h>
#include <math.h>
#include <string.h>
#include <stdio.h>

#define SDA_PIN 4
#define SCL_PIN 6
#define MPU_ADDRESS 0x68
#define I2C_SPEED 400000

// Wi-Fi name, password and PC address live in secrets.h (not committed to git).
// Copy secrets.example.h to secrets.h and fill it in. Everything else is identical for every board.
#include "secrets.h"

const uint16_t UDP_PORT = 5005;
const uint8_t STATUS_EVERY_S = 5;
const bool USB_STREAM_DEFAULT = true;

Adafruit_MPU6050 mpu;
Preferences prefs;
WiFiUDP udp;
IPAddress pcAddr;
bool pcValid = false;

enum FilterMode { MODE_IMPROVED = 1, MODE_ADAPTIVE = 2 };
FilterMode mode = MODE_ADAPTIVE;

const float GRAVITY = 9.80665f;

const float BETA_NORMAL = 0.08f;
const float BETA_BOOST = 1.0f;
const uint32_t BOOST_HOLD_MS = 1000;
const uint32_t BOOST_RAMP_MS = 1500;
const float TRUST_FULL_DEV = 0.8f;
const float TRUST_ZERO_DEV = 3.0f;

const uint8_t ZERO_LIMIT = 5;
const uint16_t FROZEN_LIMIT = 100;

const bool AUTO_ZERO = true;
const float AUTO_ZERO_STD = 0.01f;
const float AUTO_ZERO_MAX = 0.06f;

const float GYRO_BIAS_MAX = 0.15f;
const float OFFSET_MAX = 2.5f;
const float SCALE_MIN = 0.90f;
const float SCALE_MAX = 1.10f;
const float MIN_SCORE = 50.0f;

const uint32_t CAL_MAGIC = 0x4D434131;
const uint16_t CAL_VERSION = 1;

struct CalData {
  uint32_t magic;
  uint16_t version;
  uint16_t pad;
  float gyro[3];
  float offset[3];
  float scale[3];
  float score;
  uint32_t checksum;
};

const CalData DEFAULT_CAL = {
  CAL_MAGIC, CAL_VERSION, 0,
  {-0.002317f, -0.017148f, 0.003422f},
  {0.408531f, -0.339063f, -1.073319f},
  {1.008210f, 0.999304f, 0.985723f},
  0.0f, 0
};

CalData cal;
bool calStored = false;
float runBias[3] = {0, 0, 0};
char boardIdText[8] = "000000";

float q0 = 1.0f, q1 = 0.0f, q2 = 0.0f, q3 = 0.0f;

const uint32_t SAMPLE_PERIOD_US = 10000;
const float DT_MAX = 0.05f;

uint32_t lastSampleUs = 0;
uint32_t nextSampleUs = 0;
uint32_t boostStartMs = 0;

uint8_t outputCounter = 0;
bool streaming = USB_STREAM_DEFAULT;
uint8_t housekeepingCounter = 0;
uint32_t udpSent = 0;
uint32_t udpFailed = 0;

float accelNormAvg = 9.80665f;
float lastAccelNorm = 9.80665f;
uint32_t clampedSamples = 0;

bool sensorFault = false;
bool needReinit = false;
uint8_t zeroCount = 0;
uint16_t frozenCount = 0;
float prevRaw[6] = {0, 0, 0, 0, 0, 0};
uint32_t faultCount = 0;

char lineBuf[96];
uint8_t lineLen = 0;

uint32_t calChecksum(const CalData &c) {
  const uint8_t *p = (const uint8_t *)&c;
  uint32_t h = 2166136261u;
  for (size_t i = 0; i < sizeof(CalData) - sizeof(uint32_t); i++) {
    h ^= p[i];
    h *= 16777619u;
  }
  return h;
}

bool calValid(const CalData &c, const char **why) {
  for (int i = 0; i < 3; i++) {
    if (!isfinite(c.gyro[i]) || fabsf(c.gyro[i]) > GYRO_BIAS_MAX) {
      *why = "gyro bias out of range";
      return false;
    }
    if (!isfinite(c.offset[i]) || fabsf(c.offset[i]) > OFFSET_MAX) {
      *why = "accel offset out of range";
      return false;
    }
    if (!isfinite(c.scale[i]) || c.scale[i] < SCALE_MIN || c.scale[i] > SCALE_MAX) {
      *why = "accel scale out of range";
      return false;
    }
  }
  if (!isfinite(c.score) || c.score < 0.0f || c.score > 100.0f) {
    *why = "score out of range";
    return false;
  }
  return true;
}

void useCal(const CalData &c, bool stored) {
  cal = c;
  calStored = stored;
  for (int i = 0; i < 3; i++) runBias[i] = cal.gyro[i];
}

void loadCal() {

  useCal(DEFAULT_CAL, false);

  if (prefs.getBytesLength("cal") != sizeof(CalData)) {
    Serial.println("# CAL none stored, using defaults");
    return;
  }

  CalData c;
  prefs.getBytes("cal", &c, sizeof(c));

  const char *why = "";

  if (c.magic != CAL_MAGIC) {
    why = "bad marker";
  } else if (c.version != CAL_VERSION) {
    why = "version mismatch";
  } else if (c.checksum != calChecksum(c)) {
    why = "checksum mismatch";
  } else if (!calValid(c, &why)) {
  } else {
    useCal(c, true);
    Serial.printf("# CAL loaded, score %.0f\n", cal.score);
    return;
  }

  Serial.printf("# CAL rejected (%s), using defaults\n", why);
}

bool saveCal() {

  CalData c = cal;
  c.checksum = calChecksum(c);

  if (prefs.putBytes("cal", &c, sizeof(c)) != sizeof(c)) return false;

  CalData back;
  if (prefs.getBytes("cal", &back, sizeof(back)) != sizeof(back)) return false;

  return memcmp(&c, &back, sizeof(c)) == 0;
}

void printCal() {
  Serial.printf(
    "# CAL src=%s id=%s gyro=%.6f,%.6f,%.6f offset=%.6f,%.6f,%.6f scale=%.6f,%.6f,%.6f score=%.0f\n",
    calStored ? "STORED" : "DEFAULT", boardIdText,
    cal.gyro[0], cal.gyro[1], cal.gyro[2],
    cal.offset[0], cal.offset[1], cal.offset[2],
    cal.scale[0], cal.scale[1], cal.scale[2],
    cal.score
  );
}

void setCal(const char *args) {

  CalData c = DEFAULT_CAL;

  int n = sscanf(args, " %f %f %f %f %f %f %f %f %f %f",
                 &c.gyro[0], &c.gyro[1], &c.gyro[2],
                 &c.offset[0], &c.offset[1], &c.offset[2],
                 &c.scale[0], &c.scale[1], &c.scale[2],
                 &c.score);

  if (n != 10) {
    Serial.println("# CAL REJECTED expected 10 values");
    return;
  }

  const char *why = "";

  if (!calValid(c, &why)) {
    Serial.printf("# CAL REJECTED %s\n", why);
    return;
  }

  if (c.score < MIN_SCORE) {
    Serial.println("# CAL REJECTED score too low");
    return;
  }

  CalData old = cal;
  bool oldStored = calStored;

  useCal(c, true);

  if (!saveCal()) {
    useCal(old, oldStored);
    Serial.println("# CAL SAVE FAILED");
    return;
  }

  Serial.println("# CAL SAVED");
}

void clearCal() {
  prefs.remove("cal");
  useCal(DEFAULT_CAL, false);
  Serial.println("# CAL CLEARED, using defaults");
}

void checkSensorHealth(const float raw[6]) {

  bool allZero = true;
  bool same = true;

  for (int i = 0; i < 6; i++) {
    if (raw[i] != 0.0f) allZero = false;
    if (raw[i] != prevRaw[i]) same = false;
    prevRaw[i] = raw[i];
  }

  if (allZero) {
    if (zeroCount < 255) zeroCount++;
  } else {
    zeroCount = 0;
  }

  if (same) {
    if (frozenCount < 65535) frozenCount++;
  } else {
    frozenCount = 0;
  }

  bool bad = (zeroCount >= ZERO_LIMIT) || (frozenCount >= FROZEN_LIMIT);

  if (bad && !sensorFault) {
    sensorFault = true;
    faultCount++;
    Serial.println("# FAULT sensor not responding (check wiring)");
  } else if (!bad && sensorFault) {
    sensorFault = false;
    needReinit = true;
    Serial.println("# SENSOR RECOVERED");
  }
}

void readRaw(float raw[6]) {

  sensors_event_t accel, gyro, temperature;
  mpu.getEvent(&accel, &gyro, &temperature);

  raw[0] = accel.acceleration.x;
  raw[1] = accel.acceleration.y;
  raw[2] = accel.acceleration.z;
  raw[3] = gyro.gyro.x;
  raw[4] = gyro.gyro.y;
  raw[5] = gyro.gyro.z;

  checkSensorHealth(raw);
}

void readSensor(float &ax, float &ay, float &az,
                float &gx, float &gy, float &gz) {

  float raw[6];
  readRaw(raw);

  ax = (raw[0] - cal.offset[0]) * cal.scale[0];
  ay = (raw[1] - cal.offset[1]) * cal.scale[1];
  az = (raw[2] - cal.offset[2]) * cal.scale[2];

  gx = raw[3] - runBias[0];
  gy = raw[4] - runBias[1];
  gz = raw[5] - runBias[2];
}

void resetTiming() {
  lastSampleUs = micros();
  nextSampleUs = lastSampleUs + SAMPLE_PERIOD_US;
  outputCounter = 0;
}

void captureSample(int n) {

  if (n < 50) n = 50;
  if (n > 1000) n = 1000;

  double sum[6] = {0, 0, 0, 0, 0, 0};
  double sq[6] = {0, 0, 0, 0, 0, 0};

  for (int i = 0; i < n; i++) {

    float raw[6];
    readRaw(raw);

    if (sensorFault) {
      Serial.println("# SAMPLE FAILED sensor fault");
      resetTiming();
      return;
    }

    for (int j = 0; j < 6; j++) {
      sum[j] += raw[j];
      sq[j] += (double)raw[j] * raw[j];
    }

    delay(10);
  }

  float m[6], s[6];

  for (int j = 0; j < 6; j++) {
    m[j] = sum[j] / n;
    double v = sq[j] / n - (double)m[j] * m[j];
    s[j] = v > 0.0 ? sqrt(v) : 0.0;
  }

  Serial.printf(
    "# SAMPLE n=%d a=%.5f,%.5f,%.5f g=%.6f,%.6f,%.6f sa=%.5f,%.5f,%.5f sg=%.6f,%.6f,%.6f\n",
    n, m[0], m[1], m[2], m[3], m[4], m[5], s[0], s[1], s[2], s[3], s[4], s[5]
  );

  resetTiming();
}

void applySensorSettings() {
  mpu.setAccelerometerRange(MPU6050_RANGE_2_G);
  mpu.setGyroRange(MPU6050_RANGE_500_DEG);
  mpu.setFilterBandwidth(MPU6050_BAND_44_HZ);
}

void initOrientation() {

  const int N = 50;

  double sa[3] = {0, 0, 0};
  double sg[3] = {0, 0, 0};
  double qg[3] = {0, 0, 0};

  for (int i = 0; i < N; i++) {

    float ax, ay, az, gx, gy, gz;
    readSensor(ax, ay, az, gx, gy, gz);

    sa[0] += ax; sa[1] += ay; sa[2] += az;
    sg[0] += gx; sg[1] += gy; sg[2] += gz;
    qg[0] += (double)gx * gx;
    qg[1] += (double)gy * gy;
    qg[2] += (double)gz * gz;

    delay(10);
  }

  if (sensorFault) {
    needReinit = true;
    return;
  }

  if (AUTO_ZERO) {

    float gm[3];
    bool still = true;

    for (int i = 0; i < 3; i++) {
      gm[i] = sg[i] / N;
      double v = qg[i] / N - (double)gm[i] * gm[i];
      float sd = v > 0.0 ? sqrt(v) : 0.0;
      if (sd > AUTO_ZERO_STD) still = false;
    }

    float nb[3];
    bool inRange = true;

    for (int i = 0; i < 3; i++) {
      nb[i] = runBias[i] + gm[i];
      if (fabsf(nb[i] - cal.gyro[i]) > AUTO_ZERO_MAX) inRange = false;
    }

    if (still && inRange) {
      for (int i = 0; i < 3; i++) runBias[i] = nb[i];
      Serial.printf("# GYRO ZERO %.4f,%.4f,%.4f\n", runBias[0], runBias[1], runBias[2]);
    } else {
      Serial.println("# GYRO ZERO skipped (board moving)");
    }
  }

  float ax = sa[0] / N;
  float ay = sa[1] / N;
  float az = sa[2] / N;

  float norm = sqrtf(ax * ax + ay * ay + az * az);

  if (norm < 0.000001f) {

    q0 = 1.0f; q1 = 0.0f; q2 = 0.0f; q3 = 0.0f;

  } else {

    ax /= norm;
    ay /= norm;
    az /= norm;

    if (az < -0.999f) {

      q0 = 0.0f; q1 = 1.0f; q2 = 0.0f; q3 = 0.0f;

    } else {

      q0 = 1.0f + az;
      q1 = ay;
      q2 = -ax;
      q3 = 0.0f;

      float qn = sqrtf(q0 * q0 + q1 * q1 + q2 * q2);

      q0 /= qn;
      q1 /= qn;
      q2 /= qn;
    }
  }

  boostStartMs = millis();
  resetTiming();
}

float computeBeta(float accelNorm) {

  float b = BETA_NORMAL;

  uint32_t t = millis() - boostStartMs;

  if (t < BOOST_HOLD_MS) {

    b = BETA_BOOST;

  } else if (t < BOOST_HOLD_MS + BOOST_RAMP_MS) {

    float f = (float)(t - BOOST_HOLD_MS) / (float)BOOST_RAMP_MS;
    b = BETA_BOOST + (BETA_NORMAL - BETA_BOOST) * f;
  }

  if (mode == MODE_ADAPTIVE) {

    float dev = fabsf(accelNorm - GRAVITY);

    float trust = 1.0f - (dev - TRUST_FULL_DEV) / (TRUST_ZERO_DEV - TRUST_FULL_DEV);

    if (trust < 0.0f) trust = 0.0f;
    if (trust > 1.0f) trust = 1.0f;

    b *= trust;
  }

  return b;
}

void madgwickUpdate(
  float gx, float gy, float gz,
  float ax, float ay, float az,
  float dt, float betaNow
) {

  float qDot0, qDot1, qDot2, qDot3;
  float norm;
  float s0, s1, s2, s3;

  qDot0 = 0.5f * (-q1 * gx - q2 * gy - q3 * gz);
  qDot1 = 0.5f * ( q0 * gx + q2 * gz - q3 * gy);
  qDot2 = 0.5f * ( q0 * gy - q1 * gz + q3 * gx);
  qDot3 = 0.5f * ( q0 * gz + q1 * gy - q2 * gx);

  norm = sqrtf(ax * ax + ay * ay + az * az);

  if (norm > 0.000001f) {

    ax /= norm;
    ay /= norm;
    az /= norm;

    float _2q0 = 2.0f * q0;
    float _2q1 = 2.0f * q1;
    float _2q2 = 2.0f * q2;
    float _2q3 = 2.0f * q3;

    float _4q0 = 4.0f * q0;
    float _4q1 = 4.0f * q1;
    float _4q2 = 4.0f * q2;

    float _8q1 = 8.0f * q1;
    float _8q2 = 8.0f * q2;

    float q0q0 = q0 * q0;
    float q1q1 = q1 * q1;
    float q2q2 = q2 * q2;
    float q3q3 = q3 * q3;

    s0 = _4q0 * q2q2 +
         _2q2 * ax +
         _4q0 * q1q1 -
         _2q1 * ay;

    s1 = _4q1 * q3q3 -
         _2q3 * ax +
         4.0f * q0q0 * q1 -
         _2q0 * ay -
         _4q1 +
         _8q1 * q1q1 +
         _8q1 * q2q2 +
         _4q1 * az;

    s2 = 4.0f * q0q0 * q2 +
         _2q0 * ax +
         _4q2 * q3q3 -
         _2q3 * ay -
         _4q2 +
         _8q2 * q1q1 +
         _8q2 * q2q2 +
         _4q2 * az;

    s3 = 4.0f * q1q1 * q3 -
         _2q1 * ax +
         4.0f * q2q2 * q3 -
         _2q2 * ay;

    norm = sqrtf(s0*s0 + s1*s1 + s2*s2 + s3*s3);

    if (norm > 0.000001f) {

      s0 /= norm;
      s1 /= norm;
      s2 /= norm;
      s3 /= norm;

      qDot0 -= betaNow * s0;
      qDot1 -= betaNow * s1;
      qDot2 -= betaNow * s2;
      qDot3 -= betaNow * s3;
    }
  }

  q0 += qDot0 * dt;
  q1 += qDot1 * dt;
  q2 += qDot2 * dt;
  q3 += qDot3 * dt;

  norm = sqrtf(q0*q0 + q1*q1 + q2*q2 + q3*q3);

  if (norm > 0.000001f) {
    q0 /= norm;
    q1 /= norm;
    q2 /= norm;
    q3 /= norm;
  }
}

const char *modeName(FilterMode m) {
  return m == MODE_IMPROVED ? "IMPROVED" : "ADAPTIVE";
}

void printStatus() {

  bool up = WiFi.status() == WL_CONNECTED;

  Serial.printf(
    "# STATUS mode=%d name=%s id=%s beta=%.3f clamped=%lu restmag=%.3f faults=%lu cal=%s score=%.0f wifi=%s rssi=%d sent=%lu failed=%lu\n",
    (int)mode,
    modeName(mode),
    boardIdText,
    computeBeta(GRAVITY),
    (unsigned long)clampedSamples,
    accelNormAvg,
    (unsigned long)faultCount,
    calStored ? "STORED" : "DEFAULT",
    cal.score,
    up ? "OK" : "DOWN",
    up ? (int)WiFi.RSSI() : 0,
    (unsigned long)udpSent,
    (unsigned long)udpFailed
  );
}

void setMode(FilterMode m) {

  mode = m;

  Serial.printf("# MODE mode=%d name=%s (keep board still)\n", (int)mode, modeName(mode));

  clampedSamples = 0;

  initOrientation();
}

const char *wifiStatusText(wl_status_t st) {
  switch (st) {
    case WL_CONNECTED:      return "connected";
    case WL_NO_SSID_AVAIL:  return "network not found (wrong name, or not 2.4 GHz)";
    case WL_CONNECT_FAILED: return "connection failed (check the password)";
    case WL_DISCONNECTED:   return "disconnected, retrying";
    case WL_IDLE_STATUS:    return "starting up";
    default:                return "unknown";
  }
}

void reportWifiState() {

  static bool wasConnected = false;

  bool connected = (WiFi.status() == WL_CONNECTED);

  if (connected && !wasConnected) {
    Serial.printf("# Wi-Fi connected. Board IP %s, sending to %s:%u\n",
                  WiFi.localIP().toString().c_str(), pcAddr.toString().c_str(), (unsigned)UDP_PORT);
  }

  if (!connected && wasConnected) {
    Serial.println("# Wi-Fi LOST. Sensor keeps running, reconnecting...");
  }

  wasConnected = connected;
}

void printWifiStatus() {

  if (STATUS_EVERY_S == 0) return;

  static uint32_t lastPrintMs = 0;
  static uint32_t lastFailed = 0;

  if (millis() - lastPrintMs < (uint32_t)STATUS_EVERY_S * 1000UL) return;
  lastPrintMs = millis();

  wl_status_t st = WiFi.status();

  if (st == WL_CONNECTED) {
    Serial.printf("# [%s] Wi-Fi OK rssi=%d sent=%lu failed=%lu\n",
                  boardIdText, (int)WiFi.RSSI(), (unsigned long)udpSent, (unsigned long)udpFailed);
  } else {
    Serial.printf("# [%s] Wi-Fi DOWN: %s\n", boardIdText, wifiStatusText(st));
  }

  if (!pcValid) {
    Serial.println("# WARNING: PC_IP is not a valid address, nothing is being sent");
  }

  if (udpFailed > lastFailed) {
    Serial.printf("# WARNING: %lu packets failed to send since the last report\n",
                  (unsigned long)(udpFailed - lastFailed));
    lastFailed = udpFailed;
  }
}

void sendUdpPacket() {

  if (!pcValid || WiFi.status() != WL_CONNECTED) {
    return;
  }

  char buf[96];

  int n = snprintf(
    buf, sizeof(buf),
    "%s,%lu,%.5f,%.5f,%.5f,%.5f\n",
    boardIdText, (unsigned long)millis(),
    q0, q1, q2, q3
  );

  udp.beginPacket(pcAddr, UDP_PORT);
  udp.write((const uint8_t *)buf, n);

  if (udp.endPacket()) {
    udpSent++;
  } else {
    udpFailed++;
  }
}

void housekeeping() {

  if (++housekeepingCounter < 10) return;

  housekeepingCounter = 0;

  reportWifiState();
  printWifiStatus();
}

void handleLine(char *s) {

  if (strncmp(s, "SAMPLE", 6) == 0) {
    int n = 200;
    sscanf(s + 6, " %d", &n);
    captureSample(n);
  } else if (strncmp(s, "SETCAL", 6) == 0) {
    setCal(s + 6);
  } else if (strcmp(s, "GETCAL") == 0) {
    printCal();
  } else if (strcmp(s, "CLEARCAL") == 0) {
    clearCal();
  } else if (strncmp(s, "STREAM", 6) == 0) {
    int v = 1;
    sscanf(s + 6, " %d", &v);
    streaming = v != 0;
    Serial.println(streaming ? "# STREAM ON" : "# STREAM OFF");
  } else if (strncmp(s, "MODE", 4) == 0) {
    int v = 0;
    sscanf(s + 4, " %d", &v);
    if (v == 1) setMode(MODE_IMPROVED);
    else if (v == 2) setMode(MODE_ADAPTIVE);
    else Serial.println("# MODE must be 1 or 2");
  } else if (strcmp(s, "STATUS") == 0) {
    printStatus();
  } else {
    Serial.println("# UNKNOWN COMMAND");
  }
}

void handleSingle(char c) {

  switch (c) {

    case '1': setMode(MODE_IMPROVED); break;
    case '2': setMode(MODE_ADAPTIVE); break;

    case 'r':
    case 'R':
      Serial.println("# REINIT");
      initOrientation();
      break;

    case 'i':
    case 'I':
      printStatus();
      break;

    case 'x':
    case 'X':
      streaming = !streaming;
      Serial.println(streaming ? "# STREAM ON" : "# STREAM OFF");
      break;

    default:
      break;
  }
}

void handleCommands() {

  while (Serial.available()) {

    char c = Serial.read();

    if (lineLen == 0 && c != 0 && strchr("012rRiIxX", c)) {
      handleSingle(c);
      continue;
    }

    if (c == '\r' || c == '\n') {
      if (lineLen > 0) {
        lineBuf[lineLen] = 0;
        handleLine(lineBuf);
        lineLen = 0;
      }
      continue;
    }

    if (lineLen < sizeof(lineBuf) - 1) {
      lineBuf[lineLen++] = c;
    } else {
      lineLen = 0;
    }
  }
}

void setup() {

  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);
  delay(1500);

  uint64_t mac = ESP.getEfuseMac();
  snprintf(boardIdText, sizeof(boardIdText), "%02X%02X%02X",
           (unsigned)((mac >> 24) & 0xFF),
           (unsigned)((mac >> 32) & 0xFF),
           (unsigned)((mac >> 40) & 0xFF));

  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(I2C_SPEED);

  Serial.println();
  Serial.printf("# TRACKER FIRMWARE (Wi-Fi and USB), board %s\n", boardIdText);

  while (!mpu.begin(MPU_ADDRESS, &Wire)) {
    Serial.println("# ERROR: MPU6050 not detected, check wiring. Retrying...");
    delay(2000);
  }

  applySensorSettings();

  prefs.begin("imucal", false);
  loadCal();

  Serial.println("# MPU6050 OK");

  WiFi.mode(WIFI_STA);

  pcValid = pcAddr.fromString(PC_IP);

  if (pcValid) {
    Serial.printf("# UDP target %s:%u\n", PC_IP, (unsigned)UDP_PORT);
  } else {
    Serial.println("# ERROR: PC_IP is not a valid IP address (check for stray spaces)");
  }

  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  WiFi.setSleep(false);

  Serial.println("# Wi-Fi connecting in the background...");

  setMode(mode);
}

void loop() {

  handleCommands();

  uint32_t currentUs = micros();

  if ((int32_t)(currentUs - nextSampleUs) < 0) {
    return;
  }

  float dt = (currentUs - lastSampleUs) / 1000000.0f;

  lastSampleUs = currentUs;
  nextSampleUs += SAMPLE_PERIOD_US;

  if ((int32_t)(currentUs - nextSampleUs) >= 0) {
    nextSampleUs = currentUs + SAMPLE_PERIOD_US;
  }

  if (dt <= 0.0f) {
    return;
  }

  if (dt > DT_MAX) {
    clampedSamples++;
    dt = DT_MAX;
  }

  housekeeping();

  float ax, ay, az, gx, gy, gz;

  readSensor(ax, ay, az, gx, gy, gz);

  if (sensorFault) {

    static uint32_t lastMsgMs = 0;

    if (millis() - lastMsgMs > 1000) {
      lastMsgMs = millis();
      Serial.println("# FAULT still no sensor data");
    }

    return;
  }

  if (needReinit) {
    needReinit = false;
    initOrientation();
    return;
  }

  float accelNorm = sqrtf(ax * ax + ay * ay + az * az);

  lastAccelNorm = accelNorm;
  accelNormAvg += 0.02f * (accelNorm - accelNormAvg);

  madgwickUpdate(gx, gy, gz, ax, ay, az, dt, computeBeta(accelNorm));

  if (++outputCounter >= 2) {

    outputCounter = 0;

    sendUdpPacket();

    if (streaming) {
      Serial.printf(
        "QW:%.6f,QX:%.6f,QY:%.6f,QZ:%.6f,T:%lu,A:%.3f\n",
        q0, q1, q2, q3, (unsigned long)millis(), lastAccelNorm
      );
    }
  }
}
