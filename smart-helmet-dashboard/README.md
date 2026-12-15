# Smart helmet dashboard

Next.js 16 / React 19 dashboard. See the [main README](../README.md) for the whole system.

## What it does

- Overview with a live map and live helmet events from the helmet server (Socket.IO `helmet_event`).
- Alerts, history, analytics and notifications pages. All of them read the same records from the helmet server's `GET /api/accidents` through `lib/helmet-server.ts`, so they always agree.
- Notifications show whether the emergency email was actually sent, not configured, or failed.
- **Simulate crash** runs the 10-second cancel modal and sends the outcome to the server's `POST /api/simulate`. It is logged with source `SIMULATION`, and the email (for a confirmed crash) is marked as a test. No telemetry is invented.
- Dark / light theme.

## Run

```bash
cp .env.example .env.local   # NEXT_PUBLIC_HELMET_SERVER_URL, RIDER_NAME
npm install
npm run dev                  # http://localhost:3000
npm run lint && npx tsc --noEmit && npm run build   # what CI runs
```

The helmet server must be running; without it the API routes return 502 and the pages stay empty.

## API routes

| Method | Path | |
|---|---|---|
| GET | `/api/accidents` | Records plus counts by severity |
| GET | `/api/alerts`, `/api/alerts/active-count` | Alert list (active = under 24 h old) and count |
| GET | `/api/history`, `/api/notifications` | History rows and notifications |
| POST | `/api/simulate-accident` | `{ "outcome": "confirmed" \| "cancelled", "latitude"?, "longitude"? }` |

The login page is a front-end placeholder, and the profile page is local only (it isn't saved anywhere).
