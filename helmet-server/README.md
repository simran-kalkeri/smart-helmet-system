# Helmet server

Node.js (Express 5 + Socket.IO) bridge between the helmet, the phone app and the dashboard. See the [main README](../README.md) for the whole system.

## What it does

- Subscribes to `helmet/+/event` on MQTT and forwards every event to dashboard clients as `helmet_event`.
- On `CRASH_CONFIRMED` / `CRASH_CANCELLED` it logs one record (merging the helmet's telemetry with the phone's location from the pending events) and, for a confirmed crash, sends the emergency email. Clients receive the record as `accident_logged`.
- Rebroadcasts the phone's `sensor_data` and `location_update` to the dashboard.
- Prints a pairing QR code and broadcasts its URL on UDP 45454 for the phone app.

## Run

```bash
cp .env.example .env    # optional: email, MongoDB, broker
npm install
npm start               # http://<laptop-ip>:3001
npm test                # 19 tests, Node's built-in runner
```

Without `EMAIL_USER`, `EMAIL_PASS` and `EMAIL_TO`, confirmed crashes are logged with `emailStatus: "not_configured"` and nothing is sent.

## Endpoints

| Method | Path | |
|---|---|---|
| GET | `/api/accidents` | `{ total, accidents }`, newest first (MongoDB if enabled, else `logs/accidents.json`) |
| POST | `/api/simulate` | `{ "outcome": "confirmed" \| "cancelled", "location"? }`; runs a `SIMULATION` record through the same handler |
| GET | `/api/sensor-data`, `/api/location` | Latest phone readings |
| GET | `/api/qr-code` | Pairing QR code |

## Record shape

```json
{
  "id": "EVT-1797323672836-03ea", "helmetId": "H001", "source": "ESP32",
  "severity": "high", "status": "Confirmed", "isCancelled": false,
  "gForce": 3.21, "tilt": 71.4, "acceleration": { "x": -0.42, "y": 0.18, "z": 0.95 },
  "confidence": 0.91, "location": { "latitude": 15.3647, "longitude": 75.124 },
  "timestamp": 1797323672836, "emailStatus": "sent", "loggedAt": "2026-12-15T08:34:32.837Z"
}
```

Telemetry a source did not report is `null`. `severity` is `high` for a confirmed crash and `low` for one the rider cancelled.

## Files

```
server.js                 REST + Socket.IO
services/mqttService.js   MQTT bridge, event handling, publishEvent
services/alertService.js  record shape, file log
services/emailService.js  emergency email
services/dbService.js     optional MongoDB
services/qrService.js, discoveryService.js   pairing
test/                     unit tests and cross-component checks
```
