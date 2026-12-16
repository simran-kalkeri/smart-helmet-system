# Smart Helmet IoT System

An end-to-end accident detection system for two-wheeler riders. An ESP32 helmet with an MPU6050 IMU runs a small 1D-CNN on-device (TensorFlow Lite Micro) to spot crashes, gives the rider a 10-second window to cancel with a button, and otherwise publishes a confirmed crash over MQTT. A Node.js server logs the event, emails an emergency contact with telemetry and a Google Maps link, and streams everything to a Next.js dashboard. An Expo mobile app adds the phone's GPS position to the alert and can start the helmet's cancel window from the phone's own sensors.

**Project site:** [simran-kalkeri.github.io/smart-helmet-system](https://simran-kalkeri.github.io/smart-helmet-system/) replays the real sensor recordings through the shipped model and the firmware's alarm rule in your browser.

**Problem it solves:** after a crash a rider may be unable to call for help. The helmet detects the impact itself and raises the alarm automatically, while the cancel window keeps false alarms (dropped helmet, bumps) from paging anyone.

![C++](https://img.shields.io/badge/C++-ESP32%20%2F%20Arduino-00599C?logo=cplusplus&logoColor=white)
![TensorFlow Lite Micro](https://img.shields.io/badge/TensorFlow%20Lite-Micro-FF6F00?logo=tensorflow&logoColor=white)
[![CI](https://github.com/simran-kalkeri/smart-helmet-system/actions/workflows/ci.yml/badge.svg)](https://github.com/simran-kalkeri/smart-helmet-system/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-Express%205-339933?logo=node.js&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white)
![Expo](https://img.shields.io/badge/Expo-SDK%2054-000020?logo=expo&logoColor=white)
![MQTT](https://img.shields.io/badge/MQTT-HiveMQ-660066?logo=mqtt&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)

## Table of Contents

- [Features](#features)
- [Results](#results)
- [Demo / Screenshots](#demo--screenshots)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Installation & Setup](#installation--setup)
- [Usage](#usage)
- [API Documentation](#api-documentation)
- [Testing](#testing)
- [Deployment](#deployment)
- [Contributing](#contributing)
- [Roadmap / Future Improvements](#roadmap--future-improvements)
- [License](#license)
- [Contact / Author](#contact--author)

## Features

### On-device crash detection (ESP32 firmware, `SmartHelmet/`)
- MPU6050 accelerometer (+-4 g) and gyroscope (+-250 deg/s) read over I2C. The driver wakes the sensor at boot (it powers up asleep) and converts readings to g and deg/s.
- **ML detector** (`ml_crash_detector.cpp`): samples the IMU at 50 Hz into a 100-sample (2 s) ring buffer, normalises each axis with the training scaler, and runs the CNN through the TensorFlow Lite Micro interpreter every 5 samples (100 ms). A crash is reported only when the probability is at least `ML_CRASH_THRESHOLD` (0.80) for `ML_CONSECUTIVE_HITS` (2) runs in a row **and** the window holds a jump of at least `ML_IMPACT_GATE_G` (1.5 g), so a helmet lying still never triggers.
- **Threshold fallback** (`crash_detector.cpp`): used automatically if the model fails to load. An impact above `ACCEL_CRASH_G` (2.5 g) and a tilt above 60 degrees each add 0.4 confidence, 0.7 triggers (so it needs both), and above `HARD_IMPACT_G` (3.5 g) triggers at once. The phone app uses the same rule and numbers; a test checks they match.
- **State machine** (Monitor, Pending) with an LED that lights during the 10-second cancel window and a debounced push button to cancel.
- **MQTT** client (PubSubClient) on the public HiveMQ broker, publishing `ACCIDENT_PENDING`, `CRASH_CANCELLED` and `CRASH_CONFIRMED` to `helmet/<HELMET_ID>/event`. Each event carries the peak g-force and tilt measured at the crash, not the readings 10 seconds later. Events are never retained, and an event that can't be sent while offline is retried after reconnecting.
- **Works offline**: boot gives WiFi 15 seconds and carries on, and reconnecting never blocks the cancel window.
- **Data-logging mode**: send `START:<label>`, `STOP` or `STATUS` over serial to stream labelled samples for training.

### ML pipeline (`ml-data/`)
- `data_collector.py` drives the ESP32's logging mode over serial and saves labelled CSVs (`normal`, `accident`, `edge_case`).
- `Smart_Helmet_ML_Training.ipynb` (Google Colab) trains a binary normal-vs-accident 1D-CNN on 2 s windows of 6 features (`ax, ay, az, gx, gy, gz`): Conv1D(16) -> MaxPool -> Conv1D(32) -> GlobalAvgPool -> Dense(16) -> Dropout(0.3) -> sigmoid, with Adam and binary cross-entropy, then exports `accident_model.tflite` and `scaler_params.json`. It does not use the `edge_case` recordings yet.
- `make_tflm_model.py` makes the exported model runnable on TFLite Micro. Converting with `Optimize.DEFAULT` left the second Conv1D with int8 weights and float input ("hybrid" quantization), which TFLite Micro cannot run. The script dequantizes those weights to float32 and regenerates `SmartHelmet/accident_model.h` as a 16-byte-aligned array (16,352 bytes). A test checks that the header is byte-identical to `accident_model_tflm.tflite` and that the firmware's scaler matches `scaler_params.json`.
- **Units:** the training data was recorded while the firmware divided +-4 g readings by the +-2 g factor, so its accelerations are half the true g (a helmet at rest reads about 0.5, which matches the scaler's mean). The firmware now reads true g and multiplies by `MODEL_ACCEL_UNITS` (0.5) before inference and when logging, so the model and any new recordings keep the units it was trained on.

### Server (`helmet-server/`)
- Express 5 + Socket.IO server on port 3001 for the mobile app and dashboard.
- Subscribes to `helmet/+/event` on MQTT and forwards every event to the dashboard live (`helmet_event`). Helmet telemetry and the phone's location from the pending events are merged; a cancel is logged as low severity, and a confirmed crash is logged as high severity and emailed. Retained (replayed) messages are ignored.
- One record shape for every source (helmet, phone, dashboard simulation): severity `high` or `low`, status `Confirmed` or `Cancelled`, the measured telemetry (or `null` when not reported, never filled in) and whether the email went out.
- Emergency email via Nodemailer (Gmail) to `EMAIL_TO` with the peak g-force, tilt, GPS coordinates and a Google Maps link.
- Accident log in `logs/accidents.json`, plus optional MongoDB (Mongoose) storage with automatic fallback to the file.
- `POST /api/simulate` runs a test crash through the same handler, marked `SIMULATION`.
- Pairing helpers: QR code of the server URL printed in the terminal and served at `/api/qr-code`, and UDP auto-discovery broadcast on port 45454.

### Mobile app (`helmet-sensor-app/`)
- Expo / React Native app that streams phone accelerometer, gyroscope and GPS data to the server.
- On-phone detection with the helmet's threshold rule. A detection publishes `ACCIDENT_PENDING` over MQTT, which starts the helmet's 10-second cancel window; the app then shows the pending alert and waits for the helmet's outcome. When the helmet itself detects a crash, the app adds the phone's GPS position.
- Connects by QR scan, UDP auto-discovery or a manually entered URL. Live map (WebView).

### Dashboard (`smart-helmet-dashboard/`)
- Next.js 16 / React 19 app with pages for the overview, alerts, history, analytics, live map, notifications, profile and settings.
- Live connection to the helmet server over Socket.IO: helmet events appear as they happen, and the status card shows the last helmet event and the last sensor update.
- Every page reads the same records from the server's `GET /api/accidents`, so alerts, history, analytics and notifications agree. Notifications show whether the email was actually sent.
- Alert filtering by severity, status and time, CSV export, and auto-deactivation of alerts after 24 hours.
- A **Simulate crash** button that runs the 10-second cancel flow and sends the outcome to the server as a simulation (the email says it is a test).
- Dark / light theme.

### How an event flows

```
ESP32 helmet ◄── MQTT (HiveMQ, helmet/H001/event) ──► Helmet server ── Socket.IO ──► Dashboard
                      ▲                                  ▲   │
Expo mobile app ──────┘ (pending + GPS)   sensor stream ─┘   └── Nodemailer email + accidents.json / MongoDB
```

1. The detector flags a crash and publishes `ACCIDENT_PENDING`; the helmet LED turns on.
2. Button pressed within 10 s: `CRASH_CANCELLED`, logged as **low** severity (false alarm).
3. No response: `CRASH_CONFIRMED`, logged as **high** severity and an emergency email is sent.

### Model notes
- The deployed model is about 16 KB and runs in a 24 KB tensor arena on the ESP32.
- Accuracy, false alarms and latency are in [Results](#results). Set `ML_DEBUG 1` in `config.h` to print the probability and inference time on every run.

## Results

Measured on the six recordings in [`ml-data/collected_data/`](ml-data/collected_data) (3 `normal`, 3 `accident`, about 5 minutes at 50 Hz, recorded on 10 Jan 2026) and on the running server. Raw numbers: [`results/evaluation.json`](results/evaluation.json) and [`results/latency.json`](results/latency.json).

| Metric | Result |
|---|---|
| Window accuracy with whole recordings held out (balanced) | **86.5%** (79.5–93.3% across 9 folds × 3 seeds) |
| Accident recordings that raised an alarm (firmware logic, held-out recordings) | **27 / 27**, median **4.5 s** to the first alarm |
| False alarms during normal handling, ML detector | **1.0 per minute** (19 in 19.4 replay-minutes) |
| False alarms during normal handling, threshold fallback | 4.2 per minute (9 in 2.15 minutes) |
| Alert latency, helmet MQTT message to dashboard | **median 223 ms**, p90 288 ms (30 runs over the public HiveMQ broker) |
| Crash confirmed to event logged | median 211 ms, p90 272 ms |
| Model size | 16 KB (float32), 24 KB tensor arena |
| Inference time on the ESP32 | **79 ms** per run (`ML_DEBUG 1` serial output, TFLite Micro reference float kernels, about 101k multiply-adds) |

How it was measured:

- **Held-out recordings:** each fold trains the notebook's model on 2 `normal` + 2 `accident` recordings and tests on the other pair, with the scaler fit on the training recordings only (9 folds × 3 seeds). The notebook's own random split gives 91.4% on the same data; that is optimistic, because overlapping windows from one recording end up in both train and test.
- **Alarm replay:** each held-out recording is streamed through the firmware's rule: inference every 5 samples, probability ≥ 0.80 on 2 inferences in a row, at least a 1.5 g jump in the window, then the 10 s cancel window, 0.5 s guard and 2 s buffer refill before the next alarm. The threshold fallback is replayed the same way. With the ML rule, false alarms drop about 4× while every accident recording is still caught.
- **Inference time:** measured on the helmet's ESP32 by a team member with `ML_DEBUG 1`, which prints the `Invoke()` time on every run; the serial log is not in the repository.
- **Latency:** [`tools/measure_latency.js`](tools/measure_latency.js) starts the server, publishes helmet events to the broker the way the firmware does, and times their arrival on a Socket.IO client (the dashboard's path). It does not include the ESP32's own WiFi hop or sending the email.

Limits: the `accident` recordings are about a minute each of hitting and shaking the helmet by hand (the sensor clips at ±4 g for 25–39% of samples), not real crashes, and the `normal` recordings are handling, not riding; all six come from one person on one evening. Read these as a lab benchmark, not real-world crash accuracy.

## Demo / Screenshots

No demo video or screenshots are in the repository yet. Suggested additions:

- `docs/helmet-hardware.jpg`: the ESP32 + MPU6050 helmet build
- `docs/dashboard.png`: dashboard overview and live map
- `docs/mobile-alert.png`: the 10-second cancel countdown in the app

## Tech Stack

| Layer | Technologies |
|-------|--------------|
| **Frontend** | Next.js 16, React 19, TypeScript, Leaflet / react-leaflet, Chart.js, Lucide React, React Hot Toast (dashboard); Expo SDK 54, React Native 0.81, expo-sensors, expo-location, expo-camera, react-native-webview (mobile app) |
| **Backend** | Node.js, Express 5, Socket.IO 4, MQTT.js, Nodemailer 7, qrcode, dotenv |
| **Database** | JSON file log (`helmet-server/logs/accidents.json`); optional MongoDB via Mongoose 8 |
| **Embedded** | ESP32 (Arduino core 3.x; 4.0 dropped the bundled TFLite Micro), MPU6050, PubSubClient, TensorFlow Lite Micro |
| **ML / AI** | Python, TensorFlow / Keras, scikit-learn, pandas, NumPy, pyserial, `tflite` (flatbuffer patching) |
| **Tools & DevOps** | Arduino IDE / arduino-cli, Google Colab, HiveMQ public broker, ESLint, GitHub Actions CI, Node test runner |

## Project Structure

```
smart-helmet-system/
├── SmartHelmet/                 # ESP32 firmware (Arduino sketch)
│   ├── SmartHelmet.ino          # Setup/loop, serial data-collection commands
│   ├── config.h                 # Helmet ID, thresholds, ML settings, pins
│   ├── secrets.example.h        # WiFi credentials template (copy to secrets.h)
│   ├── ml_crash_detector.*      # TFLite Micro CNN inference
│   ├── crash_detector.*         # Threshold fallback detector
│   ├── accident_model.h         # Model as a C array (generated)
│   ├── state_machine.*          # Monitor / Pending states, cancel window
│   ├── mqtt_manager.*           # WiFi + MQTT client
│   ├── mpu6050.*, imu_filters.* # IMU driver, pitch and roll
│   ├── led.*, button.*          # Status LED and cancel button
│   └── data_logger.*            # Labelled sample logging for training
├── ml-data/                     # Data collection and training
│   ├── collected_data/          # The six labelled recordings
│   ├── data_collector.py        # Serial data collector
│   ├── evaluate.py              # Held-out evaluation and alarm replay
│   ├── Smart_Helmet_ML_Training.ipynb
│   ├── make_tflm_model.py       # Makes the model TFLite Micro compatible
│   ├── accident_model*.tflite   # Exported models
│   └── scaler_params.json       # Feature scaling used on-device
├── results/                     # evaluation.json, latency.json, inference.json
├── site/                        # Project site (GitHub Pages); data built by tools/build_site_data.py
├── tools/measure_latency.js     # Alert latency through broker, server and Socket.IO
├── tools/build_site_data.py     # Recordings, model weights and results -> site/assets/data.js
├── helmet-server/               # Node.js server
│   ├── server.js                # Express REST + Socket.IO events
│   ├── services/                # mqtt, alert, email, db, qr, discovery
│   └── test/                    # node:test suites incl. cross-component checks
├── helmet-sensor-app/           # Expo mobile app
│   ├── App.tsx, screens/SensorScreen.tsx
│   ├── components/              # map, QR scanner
│   └── services/                # sensor, socket, mqtt, discovery
└── smart-helmet-dashboard/      # Next.js dashboard
    ├── app/(dashboard)/         # alerts, analytics, history, map, notifications, profile, settings
    ├── app/api/                 # accidents, alerts, history, notifications, simulate-accident
    ├── components/, context/    # UI and accident/theme state
    └── lib/                     # Socket client and helmet-server API client
```

Each of `ml-data/`, `helmet-server/`, `helmet-sensor-app/` and `smart-helmet-dashboard/` also has its own README with component-level detail.

## Installation & Setup

### Prerequisites
- Node.js 20+ and npm
- Expo Go on an Android or iOS phone (for the mobile app)
- Laptop and phone on the same WiFi network
- A Gmail account with an App Password (for email alerts)
- Optional: ESP32 board, MPU6050, push button, Arduino IDE with ESP32 core 3.x
- Optional: Python 3 for data collection and model conversion

### 1. Clone and install

```bash
git clone https://github.com/simran-kalkeri/smart-helmet-system.git
cd smart-helmet-system

cd helmet-server && npm install && cd ..
cd smart-helmet-dashboard && npm install && cd ..
cd helmet-sensor-app && npm install && cd ..
```

### 2. Environment variables

`helmet-server/.env` (copy `helmet-server/.env.example`)

| Variable | Purpose |
|----------|---------|
| `PORT` | Server port (default `3001`) |
| `MQTT_BROKER_URL` | Broker (default `mqtt://broker.hivemq.com:1883`) |
| `EMAIL_USER` | Gmail address used to send alerts |
| `EMAIL_PASS` | Gmail App Password |
| `EMAIL_TO` | Emergency contact(s), comma-separated. Without the three email settings, alerts are logged but not emailed |
| `USE_MONGODB` | `true` to enable MongoDB, otherwise file logging only |
| `MONGODB_URI` | MongoDB connection string |
| `MONGODB_DATABASE` | Database name (default `smart_helmet_db`) |

`smart-helmet-dashboard/.env.local` (copy `smart-helmet-dashboard/.env.example`)

| Variable | Purpose |
|----------|---------|
| `NEXT_PUBLIC_HELMET_SERVER_URL` | Helmet server URL, e.g. `http://<laptop-ip>:3001` (default `http://localhost:3001`) |
| `HELMET_SERVER_URL` | Optional server-side URL for the API routes, if different |
| `RIDER_NAME` | Name shown on alerts, history and notifications (default `Rider`) |

### 3. ESP32 hardware (optional)

Wiring:

```
MPU6050 VCC -> 3.3V    MPU6050 GND -> GND
MPU6050 SCL -> GPIO 22 MPU6050 SDA -> GPIO 21
Button      -> GPIO 26 (pull-up)
LED         -> GPIO 2 (built-in)
```

1. Copy `SmartHelmet/secrets.example.h` to `SmartHelmet/secrets.h` (git ignores it) and fill in your WiFi. Change `HELMET_ID` in `config.h` if you run more than one helmet.
2. Open `SmartHelmet/SmartHelmet.ino` in Arduino IDE with the ESP32 core **3.x**, install the **PubSubClient** library and upload. Core 3.x bundles TFLite Micro; core 4.0 removed it, so on 4.x the sketch won't compile without an external TFLite Micro library.
3. The serial monitor (115200 baud) should show `ML: TFLite model loaded ...` and `System ready - ML crash detection active`.

### 4. Run locally

```bash
# Terminal 1: server (prints its LAN URL and a pairing QR code)
cd helmet-server && npm start

# Terminal 2: dashboard at http://localhost:3000
cd smart-helmet-dashboard && npm run dev

# Terminal 3: mobile app, then scan the Expo QR code with Expo Go
cd helmet-sensor-app && npm start
```

In the app, connect to `http://<laptop-ip>:3001` (or scan the server's QR code) and tap **Start Monitoring**.

## Usage

### Test the alert chain from the dashboard
1. Open the dashboard and click **Simulate crash**.
2. Click cancel within 10 seconds to log a cancelled alert, or let it run out to log a confirmed crash and send the email (marked `[SIMULATION]`).
3. The record appears on the alerts, history, analytics and notifications pages.

### Trigger the helmet from the phone
1. With the helmet powered on and connected, tap **Start Monitoring** in the app.
2. Drop the phone onto a bed or couch while tilting it sharply.
3. The helmet LED lights: press the helmet button to cancel, or wait 10 seconds for a confirmed crash.

### Collect training data and retrain

```bash
cd ml-data
pip install -r requirements.txt
python data_collector.py        # then: collect normal / collect accident / collect edge_case
```

The logger writes accelerations in the model's half-g units (see *Units* above), so new recordings match the existing data. Train in `Smart_Helmet_ML_Training.ipynb` on Colab, copy the exported `accident_model.tflite` into `ml-data/`, then make it TFLite Micro compatible:

```bash
pip install tflite==2.18.0 numpy
python make_tflm_model.py       # writes accident_model_tflm.tflite and SmartHelmet/accident_model.h
```

### Reproduce the results

```bash
cd ml-data && pip install -r requirements.txt
python evaluate.py              # held-out folds, alarm replay, threshold baseline -> results/evaluation.json
cd .. && node tools/measure_latency.js 30   # needs npm ci in helmet-server and smart-helmet-dashboard -> results/latency.json
pip install tflite==2.18.0 numpy && python tools/build_site_data.py   # rebuilds the site's data and checks its model copy
```

## API Documentation

### Helmet server REST (`http://<host>:3001`)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/` | Server status, connected clients, LAN IP, endpoint list |
| GET | `/api/accidents` | Accident log (MongoDB if connected, else the JSON file) |
| GET | `/api/sensor-data` | Latest sensor reading from the app |
| GET | `/api/location` | Latest GPS location |
| GET | `/api/qr-code` | QR code data URL and server URL for pairing |
| POST | `/api/simulate` | Body `{ "outcome": "confirmed" \| "cancelled", "location"? }`; logs a `SIMULATION` record (and emails if confirmed) |

`GET /api/accidents`

```json
{
  "total": 1,
  "accidents": [
    {
      "id": "EVT-1797323672836-03ea",
      "helmetId": "H001",
      "source": "ESP32",
      "severity": "high",
      "status": "Confirmed",
      "isCancelled": false,
      "gForce": 3.21,
      "tilt": 71.4,
      "acceleration": { "x": -0.42, "y": 0.18, "z": 0.95 },
      "confidence": 0.91,
      "location": { "latitude": 15.3647, "longitude": 75.124 },
      "timestamp": 1797323672836,
      "emailStatus": "sent",
      "loggedAt": "2026-12-15T08:34:32.837Z"
    }
  ]
}

(An example record; telemetry the source didn't report is `null`.)
```

`GET /api/qr-code`

```json
{ "qrCode": "data:image/png;base64,...", "serverUrl": "http://192.168.1.5:3001" }
```

### Socket.IO events

| Direction | Event | Payload / effect |
|-----------|-------|------------------|
| App -> server | `sensor_data`, `location_update` | Rebroadcast to other clients (dashboard) |
| Server -> dashboard | `helmet_event` | Every MQTT helmet event, as received |
| Server -> dashboard | `accident_logged` | The record logged for a confirmed or cancelled crash |
| App/dashboard -> server | `trigger_accident_pending` | Publishes `ACCIDENT_PENDING` to MQTT |

### MQTT

- Topic: `helmet/<helmetId>/event` (server subscribes to `helmet/+/event`)
- Message `type`: `ACCIDENT_PENDING`, `CRASH_CANCELLED`, `CRASH_CONFIRMED`; fields `helmetId`, `source`, `gForce`, `tilt`, `confidence`, `acceleration`, `location` (phone only)
- Published with `retain: false`. A retained crash would be replayed to every new subscriber and logged again

### Dashboard API routes (`http://localhost:3000`)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/accidents` | Accidents from the helmet server's `GET /api/accidents`, with counts by severity |
| GET | `/api/alerts`, `/api/alerts/active-count` | Alert list and active-alert count (same records) |
| GET | `/api/history`, `/api/notifications` | Event history and notifications (same records) |
| POST | `/api/simulate-accident` | Body `{ "outcome", "latitude"?, "longitude"? }`; forwarded to the server's `POST /api/simulate` |

## Testing

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every push:

- **Server tests** (`cd helmet-server && npm test`, Node's built-in test runner, 19 tests): record building and the file log, MQTT event handling with mocked email and storage (merging helmet telemetry with the phone's location, cancel vs confirm, email status), the email body (missing data is stated, never invented; simulations are labelled), and cross-component checks: the app's thresholds and helmet ID match `config.h`, the firmware's scaler matches `scaler_params.json`, and the compiled-in model is byte-identical to `accident_model_tflm.tflite`.
- **Dashboard:** lint, type check and production build.
- **Mobile app:** type check.
- **Firmware:** compiles for `esp32:esp32:esp32` with arduino-cli (newest ESP32 core 3.x, PubSubClient).

Hardware checks (not automated):

| Check | Action | Expected |
|-------|--------|----------|
| ESP32 boot | Power on and open the serial monitor | `MPU6050 initialized`, WiFi, MQTT and model-loaded messages |
| ESP32 crash | Drop the helmet onto a soft surface | LED on, `ACCIDENT_PENDING` with the peak g-force |
| ESP32 cancel | Press the button while the LED is on | `CRASH_CANCELLED`, LED off, a low-severity record |
| ESP32 timeout | Wait 10 s | `CRASH_CONFIRMED`, a high-severity record and the email |
| Offline | Power on with WiFi off, then drop the helmet | LED and cancel window still work; the event is sent once WiFi is back |

## Deployment

The project is built for local, same-network use and has no deployment configuration. General guidance if you want to host it:

- **Server:** run `helmet-server` on any Node.js host (a VM, Render, Railway) with the environment variables above. Enable MongoDB, since the JSON log file does not survive redeploys on most platforms. Open the port for Socket.IO.
- **Dashboard:** deploy with `npm run build && npm start` or on Vercel, and set `NEXT_PUBLIC_HELMET_SERVER_URL` to the hosted server. Set `HELMET_SERVER_URL` if the API routes reach the server at a different address than the browser.
- **MQTT:** the public HiveMQ broker is shared and unauthenticated. Use a private broker with credentials for anything beyond a demo.
- **Mobile app:** build with EAS (`eas build`) if you need an installable APK instead of Expo Go.

## Contributing

1. Fork the repository and create a branch: `git checkout -b feature/your-change`.
2. Keep changes focused on one component and follow the existing code style. Run `npm test` in `helmet-server` and `npm run lint` in the dashboard.
3. If you change detection thresholds, change them in `SmartHelmet/config.h` and `helmet-sensor-app/services/sensorService.ts` together (the tests check). If you retrain the model, describe how you tested it on hardware.
4. Commit with a clear message and open a pull request describing what changed and why.

## Roadmap / Future Improvements

- Cut inference time: 79 ms blocks the loop, so after each inference the next 50 Hz samples are taken late and a 100-sample window covers about 3 s instead of 2 s. Enabling ESP-NN optimized kernels or running inference on the ESP32's second core would keep sampling on time.
- Record real riding and single-drop sessions (the current `accident` data is continuous shaking), train on `edge_case` recordings, and re-run `ml-data/evaluate.py`.
- A phone-only mode where the app runs the cancel window itself when no helmet is online.
- Real authentication for the dashboard login page, which is currently a front-end placeholder.
- A private, authenticated MQTT broker: anyone can publish to the public HiveMQ topic.
- SMS alerts.

## License

No license has been chosen for this project yet, so all rights are reserved by the author. Open an issue if you'd like to use it.

## Contact / Author

**Simran Kalkeri**
- GitHub: [@simran-kalkeri](https://github.com/simran-kalkeri)
- LinkedIn: [simran-kalkeri](https://www.linkedin.com/in/simran-kalkeri/)
