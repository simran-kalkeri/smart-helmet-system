// Measure alert latency through the real pipeline with a simulated helmet:
// helmet publish -> public HiveMQ broker -> helmet-server -> Socket.IO client (the dashboard's path).
// Usage (from the repo root, after npm ci in helmet-server and smart-helmet-dashboard):
//   node tools/measure_latency.js [runs]      # writes results/latency.json
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const os = require('os');
const repo = path.resolve(__dirname, '..');
const RUNS = Number(process.argv[2] || 30);
const mqtt = require(path.join(repo, 'helmet-server/node_modules/mqtt'));
const { io } = require(path.join(repo, 'smart-helmet-dashboard/node_modules/socket.io-client'));
const PORT = 3094;
const BROKER = 'mqtt://broker.hivemq.com:1883';
const tag = `LAT${Date.now().toString(36)}`;

const env = { ...process.env, PORT: String(PORT), ACCIDENTS_LOG: path.join(os.tmpdir(), `${tag}.json`),
  EMAIL_USER: '', EMAIL_PASS: '', EMAIL_TO: '', USE_MONGODB: 'false' };
const server = spawn(process.execPath, ['server.js'], { cwd: path.join(repo, 'helmet-server'), env });
let mqttReady;
const ready = new Promise((r) => (mqttReady = r));
server.stdout.on('data', (d) => { if (/MQTT connected/.test(d)) mqttReady(); });
server.stderr.on('data', () => {});

const stats = (a) => { const s = [...a].sort((x, y) => x - y); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, median: q(0.5), p90: q(0.9), min: s[0], max: s[s.length - 1] }; };

(async () => {
  const timeout = setTimeout(() => { console.log('timed out'); server.kill(); process.exit(1); }, 180000);
  await ready;
  const sock = io(`http://localhost:${PORT}`, { transports: ['websocket'] });
  await new Promise((r) => sock.on('connect', r));
  const helmet = mqtt.connect(BROKER, { clientId: `${tag}-helmet` });
  await new Promise((r) => helmet.on('connect', r));
  const waiters = new Map();
  const wait = (key) => new Promise((r) => waiters.set(key, r));
  sock.on('helmet_event', (e) => { const w = waiters.get(`ev:${e.helmetId}:${e.type}`); if (w) w(performance.now()); });
  sock.on('accident_logged', (rec) => { const w = waiters.get(`log:${rec.helmetId}`); if (w) w(performance.now()); });

  const pendingMs = [], loggedMs = [];
  for (let i = 0; i < RUNS; i++) {
    const helmetId = `${tag}-${i}`;
    const topic = `helmet/${helmetId}/event`;
    let p = wait(`ev:${helmetId}:ACCIDENT_PENDING`); let t0 = performance.now();
    helmet.publish(topic, JSON.stringify({ type: 'ACCIDENT_PENDING', helmetId, source: 'LATENCY_TEST', gForce: 3.1, tilt: 70 }), { qos: 1 });
    pendingMs.push((await p) - t0);
    p = wait(`log:${helmetId}`); t0 = performance.now();
    helmet.publish(topic, JSON.stringify({ type: 'CRASH_CONFIRMED', helmetId, source: 'LATENCY_TEST' }), { qos: 1 });
    loggedMs.push((await p) - t0);
    await new Promise((r) => setTimeout(r, 300));
  }
  clearTimeout(timeout);
  const result = { date: new Date().toISOString().slice(0, 10), broker: BROKER, runs: RUNS,
    pending_to_dashboard_ms: stats(pendingMs.map((v) => +v.toFixed(1))),
    confirmed_to_logged_ms: stats(loggedMs.map((v) => +v.toFixed(1))) };
  fs.writeFileSync(path.join(repo, 'results', 'latency.json'), JSON.stringify(result, null, 1) + '\n');
  console.log(JSON.stringify(result, null, 1));
  helmet.end(); sock.close(); server.kill();
  process.exit(0);
})();
