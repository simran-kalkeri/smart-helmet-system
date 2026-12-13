# Smart Helmet IoT System

An end-to-end accident detection system for two-wheeler riders. An ESP32 helmet with an MPU6050 IMU runs a small 1D-CNN on-device (TensorFlow Lite Micro) to spot crashes, gives the rider a 10-second window to cancel with a button, and otherwise publishes a confirmed crash over MQTT. A Node.js server logs the event, emails an emergency contact with telemetry and a Google Maps link, and streams everything to a Next.js dashboard. An Expo mobile app can stand in for the helmet by using the phone's own sensors and GPS.

**Problem it solves:** after a crash a rider may be unable to call for help. The helmet detects the impact itself and raises the alarm automatically, while the cancel window keeps false alarms (dropped helmet, bumps) from paging anyone.

![C++](https://img.shields.io/badge/C++-ESP32%20%2F%20Arduino-00599C?logo=cplusplus&logoColor=white)
![TensorFlow Lite Micro](https://img.shields.io/badge/TensorFlow%20Lite-Micro-FF6F00?logo=tensorflow&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-Express%205-339933?logo=node.js&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white)
![Expo](https://img.shields.io/badge/Expo-SDK%2054-000020?logo=expo&logoColor=white)
![MQTT](https://img.shields.io/badge/MQTT-HiveMQ-660066?logo=mqtt&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)

## Table of Contents

- [Features](#features)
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
- MPU6050 accelerometer + gyroscope read over I2C, with filtering in `imu_filters.cpp`.
- **ML detector** (`ml_crash_detector.cpp`): samples the IMU at 50 Hz into a 100-sample (2 s) ring buffer, normalises each axis with the training scaler, and runs the CNN through the TensorFlow Lite Micro interpreter every 5 samples (100 ms). A crash is reported only when the probability is at least `ML_CRASH_THRESHOLD` (0.80) for `ML_CONSECUTIVE_HITS` (2) runs in a row **and** the window contains a real impact (`ML_IMPACT_GATE`), so a helmet lying still never triggers.
- **Threshold fallback** (`crash_detector.cpp`): used automatically if the model fails to load. It adds confidence for acceleration above `ACCEL_CRASH_G` (4.5 g) and tilt above 60 degrees, triggers instantly above `HARD_IMPACT_G` (3.5 g), and decays confidence over time.
- **State machine** (Monitor, Pending, Cancelled) with an LED that lights during the 10-second cancel window and a push button to cancel.
- **MQTT** client (PubSubClient) on the public HiveMQ broker, publishing `ACCIDENT_PENDING`, `CRASH_CANCELLED` and `CRASH_CONFIRMED` to `helmet/H001/event`.
- **Data-logging mode**: send `START:<label>`, `STOP` or `STATUS` over serial to stream labelled samples for training.

### ML pipeline (`ml-data/`)
- `data_collector.py` drives the ESP32's logging mode over serial and saves labelled CSVs (`normal`, `accident`, `edge_case`).
- `Smart_Helmet_ML_Training.ipynb` (Google Colab) trains a binary normal-vs-accident 1D-CNN on 2 s windows of 6 features (`ax, ay, az, gx, gy, gz`): Conv1D(16) -> MaxPool -> Conv1D(32) -> GlobalAvgPool -> Dense(16) -> Dropout(0.3) -> sigmoid, with Adam and binary cross-entropy, then exports `accident_model.tflite`, a C header and `scaler_params.json`.
- `make_tflm_model.py` makes the exported model runnable on TFLite Micro. Converting with `Optimize.DEFAULT` left the second Conv1D with int8 weights and float input ("hybrid" quantization), which TFLite Micro cannot run. The script dequantizes those weights to float32 and regenerates `SmartHelmet/accident_model.h` as a 16-byte-aligned array (16,352 bytes).

### Server (`helmet-server/`)
- Express 5 + Socket.IO server on port 3001 for the mobile app and dashboard.
- Subscribes to `helmet/+/event` on MQTT to receive events from any helmet. A pending event is cached, a cancel is logged as low severity, and a confirmed crash is logged as high severity and emailed.
- Server-side validation of phone-reported accidents (confidence scoring on g-force and tilt) with a 30-second duplicate guard per client.
- Emergency email via Nodemailer (Gmail) with g-force, gyroscope data, tilt, GPS coordinates and a Google Maps link.
- Accident log in `logs/accidents.json`, plus optional MongoDB (Mongoose) storage with automatic fallback to the file.
- Pairing helpers: QR code of the server URL printed in the terminal and served at `/api/qr-code`, and UDP auto-discovery broadcast on port 45454.

### Mobile app (`helmet-sensor-app/`)
- Expo / React Native app that streams phone accelerometer, gyroscope and GPS data to the server.
- On-phone confidence-based detection, a 10-second "I'M OKAY" countdown, and a live map (WebView).
- Connects by QR scan, UDP auto-discovery or a manually entered URL. Includes an MQTT service for publishing helmet events.

### Dashboard (`smart-helmet-dashboard/`)
- Next.js 16 / React 19 app with pages for the overview, alerts, history, analytics, live map, notifications, profile and settings.
- Live connection to the helmet server over Socket.IO, Leaflet map, Chart.js analytics and a safety score based on accident history.
- Alert filtering by severity, status and time, CSV export, and auto-deactivation of alerts after 24 hours.
- API routes that read the server's accident log, plus a `simulate-accident` route that sends a styled emergency email.
- Dark / light theme.

### How an event flows

```
ESP32 helmet ── MQTT (HiveMQ, helmet/H001/event) ──► Helmet server ── Socket.IO ──► Dashboard
                                                       ▲   │
Expo mobile app ────────── Socket.IO ──────────────────┘   └── Nodemailer email + accidents.json / MongoDB
```

1. The detector flags a crash and publishes `ACCIDENT_PENDING`; the helmet LED turns on.
2. Button pressed within 10 s: `CRASH_CANCELLED`, logged as **low** severity (false alarm).
3. No response: `CRASH_CONFIRMED`, logged as **high** severity and an emergency email is sent.

### Model notes
- The deployed model is about 16 KB and runs in a 24 KB tensor arena on the ESP32.
- The training notebook prints test accuracy when it runs, but no saved run or metrics file is committed, so no accuracy figure is claimed here. Set `ML_DEBUG 1` in `config.h` to print the probability and inference time on every run.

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
| **Embedded** | ESP32 (Arduino core 3.x), MPU6050, PubSubClient, TensorFlow Lite Micro |
| **ML / AI** | Python, TensorFlow / Keras, scikit-learn, pandas, NumPy, pyserial, `tflite` (flatbuffer patching) |
| **Tools & DevOps** | Arduino IDE, Google Colab, HiveMQ public broker, ESLint; no CI or containers |

## Project Structure

```
smart-helmet-system/
├── SmartHelmet/                 # ESP32 firmware (Arduino sketch)
│   ├── SmartHelmet.ino          # Setup/loop, serial data-collection commands
│   ├── config.h                 # Thresholds, ML settings, pins
│   ├── ml_crash_detector.*      # TFLite Micro CNN inference
│   ├── crash_detector.*         # Threshold fallback detector
│   ├── accident_model.h         # Model as a C array (generated)
│   ├── state_machine.*          # Monitor / Pending / Cancelled states
│   ├── mqtt_manager.*           # WiFi + MQTT client
│   ├── mpu6050.*, imu_filters.* # IMU driver and filtering
│   ├── led.*, button.*          # Status LED and cancel button
│   └── data_logger.*            # Labelled sample logging for training
├── ml-data/                     # Data collection and training
│   ├── data_collector.py        # Serial data collector
│   ├── Smart_Helmet_ML_Training.ipynb
│   ├── make_tflm_model.py       # Makes the model TFLite Micro compatible
│   ├── accident_model*.tflite   # Exported models
│   └── scaler_params.json       # Feature scaling used on-device
├── helmet-server/               # Node.js server
│   ├── server.js                # Express REST + Socket.IO events
│   └── services/                # mqtt, detection, alert, email, db, qr, discovery
├── helmet-sensor-app/           # Expo mobile app
│   ├── App.tsx, screens/SensorScreen.tsx
│   ├── components/              # Cancel button, map, QR scanner
│   └── services/                # sensor, socket, mqtt, discovery
└── smart-helmet-dashboard/      # Next.js dashboard
    ├── app/(dashboard)/         # alerts, analytics, history, map, notifications, profile, settings
    ├── app/api/                 # accidents, alerts, history, notifications, simulate-accident
    ├── components/, context/    # UI and accident/theme state
    └── lib/                     # Socket client and data stores
```

Each of `ml-data/`, `helmet-server/`, `helmet-sensor-app/` and `smart-helmet-dashboard/` also has its own README with component-level detail.

## Installation & Setup

### Prerequisites
- Node.js 18+ and npm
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

`helmet-server/.env`

| Variable | Purpose |
|----------|---------|
| `PORT` | Server port (default `3001`) |
| `EMAIL_USER` | Gmail address used to send alerts |
| `EMAIL_PASS` | Gmail App Password |
| `USE_MONGODB` | `true` to enable MongoDB, otherwise file logging only |
| `MONGODB_URI` | MongoDB connection string |
| `MONGODB_DATABASE` | Database name (default `smart_helmet_db`) |

`smart-helmet-dashboard/.env.local`

| Variable | Purpose |
|----------|---------|
| `EMAIL_USER`, `EMAIL_PASS` | Gmail credentials for the `simulate-accident` email route |
| `NEXT_PUBLIC_HELMET_SERVER_URL` | Helmet server URL, e.g. `http://<laptop-ip>:3001` |

The email recipient of the dashboard route is set in `smart-helmet-dashboard/app/api/simulate-accident/route.ts`; change it to your emergency contact.

### 3. ESP32 hardware (optional)

Wiring:

```
MPU6050 VCC -> 3.3V    MPU6050 GND -> GND
MPU6050 SCL -> GPIO 22 MPU6050 SDA -> GPIO 21
Button      -> GPIO 26 (pull-up)
LED         -> GPIO 2 (built-in)
```

1. Set your WiFi SSID and password at the top of `SmartHelmet/mqtt_manager.cpp`.
2. Open `SmartHelmet/SmartHelmet.ino` in Arduino IDE (ESP32 core 3.x, which bundles TFLite Micro) and upload.
3. The serial monitor (115200 baud) should show `ML: TFLite model loaded ...` and `System ready - ML-based accident detection active`.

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

### Simulate an accident with the phone
1. Drop the phone onto a bed or couch, or tilt it sharply.
2. The app shows a 10-second countdown.
3. Tap **I'M OKAY** to log a false alarm, or let it expire to log a high-severity accident and send the email.
4. Watch the alert appear on the dashboard.

### Collect training data and retrain

```bash
cd ml-data
pip install -r requirements.txt
python data_collector.py        # then: collect normal / collect accident / collect edge_case
```

Train in `Smart_Helmet_ML_Training.ipynb` on Colab, copy the exported `accident_model.tflite` into `ml-data/`, then make it TFLite Micro compatible:

```bash
pip install tflite==2.18.0 numpy
python make_tflm_model.py       # writes accident_model_tflm.tflite and SmartHelmet/accident_model.h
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

`GET /api/accidents`

```json
{
  "total": 1,
  "accidents": [
    {
      "detected": true,
      "reason": "G_FORCE",
      "confidence": 0.8,
      "severity": "HIGH",
      "timestamp": 1703234567890,
      "sensorData": { "gForce": 7.1, "tilt": 64.2 },
      "status": "No response from user - Emergency!",
      "responseTime": 1703234577890,
      "userResponse": "NO_RESPONSE",
      "loggedAt": "2025-12-22T09:42:47.890Z"
    }
  ]
}
```

`GET /api/qr-code`

```json
{ "qrCode": "data:image/png;base64,...", "serverUrl": "http://192.168.1.5:3001" }
```

### Socket.IO events

| Direction | Event | Payload / effect |
|-----------|-------|------------------|
| App -> server | `accident_detected` | `{ gForce, tilt, timestamp, location }`; validated, then `accident_confirmed` is sent back |
| App -> server | `accident_cancelled` | Logs a false alarm |
| App -> server | `no_response` | Logs a high-severity accident |
| App -> server | `sensor_data`, `location_update` | Rebroadcast to other clients (dashboard) |
| App -> server | `send_email_notification` | Sends the alert email, replies with `email_sent` |
| App/dashboard -> server | `trigger_accident_pending` | Publishes `ACCIDENT_PENDING` to MQTT |

### MQTT

- Topic: `helmet/<helmetId>/event` (server subscribes to `helmet/+/event`)
- Message `type`: `ACCIDENT_PENDING`, `CRASH_CANCELLED`, `CRASH_CONFIRMED`

### Dashboard API routes (`http://localhost:3000`)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/accidents` | Accidents from `../helmet-server/logs/accidents.json` with counts by severity |
| GET | `/api/alerts`, `/api/alerts/active-count` | Alert list and active-alert count |
| GET | `/api/history`, `/api/notifications` | Event history and notifications |
| POST | `/api/simulate-accident` | Sends an emergency email; body may include `latitude`, `longitude`, `severity`, `gForce`, `tilt` |

## Testing

There are no automated tests (`npm test` in `helmet-server` is the npm placeholder). The dashboard has a linter:

```bash
cd smart-helmet-dashboard && npm run lint
```

Manual checks:

| Check | Action | Expected |
|-------|--------|----------|
| Phone drop / tilt | Drop phone onto a soft surface or tilt it sharply | Countdown appears in the app |
| Cancel | Tap **I'M OKAY** | Logged as a false alarm |
| Timeout | Wait 10 s | Logged as high severity, email sent |
| ESP32 boot | Power on and open the serial monitor | WiFi, MQTT and model-loaded messages |
| ESP32 crash | Drop or shake the helmet | LED on, `ACCIDENT_PENDING` published |
| ESP32 cancel | Press the button while the LED is on | `CRASH_CANCELLED` published, LED off |
| Logs | Open `http://localhost:3001/api/accidents` | New entry present |

## Deployment

The project is built for local, same-network use and has no deployment configuration. General guidance if you want to host it:

- **Server:** run `helmet-server` on any Node.js host (a VM, Render, Railway) with the environment variables above. Enable MongoDB, since the JSON log file does not survive redeploys on most platforms. Open the port for Socket.IO.
- **Dashboard:** deploy with `npm run build && npm start` or on Vercel, and set `NEXT_PUBLIC_HELMET_SERVER_URL` to the hosted server. The file-reading API routes assume the server's `logs/` folder sits next to the dashboard, so they need changing to call the server API instead.
- **MQTT:** the public HiveMQ broker is shared and unauthenticated. Use a private broker with credentials for anything beyond a demo.
- **Mobile app:** build with EAS (`eas build`) if you need an installable APK instead of Expo Go.

## Contributing

1. Fork the repository and create a branch: `git checkout -b feature/your-change`.
2. Keep changes focused on one component and follow the existing code style. Run `npm run lint` in the dashboard.
3. If you change detection thresholds or retrain the model, describe how you tested it on hardware.
4. Commit with a clear message and open a pull request describing what changed and why.

## Roadmap / Future Improvements

- Pass the Socket.IO instance into the MQTT service (`setSocketIO`) so hardware events reach the dashboard live; the server calls `initializeMQTT(io, ...)` but the function ignores its arguments.
- Use one set of detection thresholds across firmware, server and mobile app (currently 4.5 g / 6.5 g / 2.0 g respectively).
- Move WiFi credentials and the email recipient into configuration instead of source files.
- Have the dashboard read accidents from the server API instead of the server's log file on disk.
- Train on the `edge_case` data the collector already records, and save the evaluation results with the notebook.
- Real authentication for the dashboard login page, which is currently a front-end placeholder.
- SMS alerts and automated tests for the server.

## License

No license has been chosen for this project yet, so all rights are reserved by the author. Open an issue if you'd like to use it.

## Contact / Author

**Simran Kalkeri**
- GitHub: [@simran-kalkeri](https://github.com/simran-kalkeri)
- LinkedIn: [simran-kalkeri](https://www.linkedin.com/in/simran-kalkeri/)
