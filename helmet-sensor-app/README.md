# Helmet sensor app

Expo / React Native app (SDK 54). See the [main README](../README.md) for the whole system.

## What it does

- Streams the phone's accelerometer, gyroscope and GPS to the helmet server (Socket.IO), which shows them on the dashboard.
- Runs the helmet's threshold rule on the phone (`CRASH_THRESHOLDS` in `services/sensorService.ts`, identical to `SmartHelmet/config.h`): an impact above 2.5 g and a tilt above 60 degrees together, or any impact above 3.5 g.
- On a detection it publishes `ACCIDENT_PENDING` with the phone's location over MQTT. That starts the helmet's 10-second cancel window; the app shows the pending alert and waits for the helmet's `CRASH_CANCELLED` or `CRASH_CONFIRMED`.
- When the helmet detects a crash itself, the app answers with the phone's location so the alert has a position.

Cancelling is done with the helmet's button. Without a helmet online, a phone detection stays pending (a phone-only mode is on the roadmap).

## Run

```bash
npm install
npm start          # scan the QR code with Expo Go
npx tsc --noEmit   # type check (also run in CI)
```

Start the helmet server first, then connect by scanning its QR code, by auto-discovery, or by typing `http://<laptop-ip>:3001`. Tap **Start Monitoring**.

## Files

```
screens/SensorScreen.tsx      main screen
services/sensorService.ts     sensors, location, crash rule
services/mqttService.ts       MQTT events (HELMET_ID, ignores retained messages)
services/socketService.ts     sensor stream to the server
services/discoveryService.ts  UDP server discovery
components/                   live map, QR scanner
```
