const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { handleHelmetEvent, _pendingCache } = require('../services/mqttService');
const { buildRecord } = require('../services/alertService');

function fakeDeps(emailResult = 'sent') {
    const calls = { logged: [], emailed: [], emitted: [] };
    return {
        calls,
        deps: {
            alerts: { buildRecord, logAccident: async (r) => { calls.logged.push(r); return r; } },
            email: { sendAccidentEmail: async (r) => { calls.emailed.push(r); return emailResult; } },
            emit: (name, data) => calls.emitted.push([name, data]),
        },
    };
}

beforeEach(() => _pendingCache.clear());

test('helmet telemetry and phone location are merged into one confirmed record', async () => {
    const { calls, deps } = fakeDeps();
    await handleHelmetEvent({ type: 'ACCIDENT_PENDING', helmetId: 'H001', source: 'ESP32', gForce: 3.2, tilt: 71 }, deps);
    await handleHelmetEvent({ type: 'ACCIDENT_PENDING', helmetId: 'H001', source: 'MOBILE', location: { latitude: 15.36, longitude: 75.12 } }, deps);
    const record = await handleHelmetEvent({ type: 'CRASH_CONFIRMED', helmetId: 'H001', source: 'ESP32', gForce: 3.2, tilt: 71 }, deps);

    assert.equal(record.severity, 'high');
    assert.equal(record.gForce, 3.2);
    assert.deepEqual(record.location, { latitude: 15.36, longitude: 75.12 });
    assert.equal(record.emailStatus, 'sent');
    assert.equal(calls.emailed.length, 1);
    assert.equal(calls.logged.length, 1);
    assert.equal(_pendingCache.size, 0);
});

test('a cancelled crash is logged as low severity and sends no email', async () => {
    const { calls, deps } = fakeDeps();
    await handleHelmetEvent({ type: 'ACCIDENT_PENDING', helmetId: 'H001', source: 'ESP32', gForce: 2.8 }, deps);
    const record = await handleHelmetEvent({ type: 'CRASH_CANCELLED', helmetId: 'H001', source: 'ESP32' }, deps);
    assert.equal(record.severity, 'low');
    assert.equal(record.gForce, 2.8);
    assert.equal(record.emailStatus, 'not_sent');
    assert.equal(calls.emailed.length, 0);
});

test('the email result is stored on the record', async () => {
    const { deps } = fakeDeps('not_configured');
    const record = await handleHelmetEvent({ type: 'CRASH_CONFIRMED', helmetId: 'H002', source: 'SIMULATION' }, deps);
    assert.equal(record.emailStatus, 'not_configured');
    assert.equal(record.helmetId, 'H002');
    assert.equal(record.gForce, null);
});

test('every event is forwarded to the dashboard, outcomes also as accident_logged', async () => {
    const { calls, deps } = fakeDeps();
    await handleHelmetEvent({ type: 'ACCIDENT_PENDING', helmetId: 'H001' }, deps);
    await handleHelmetEvent({ type: 'CRASH_CANCELLED', helmetId: 'H001' }, deps);
    assert.deepEqual(calls.emitted.map(([name]) => name), ['helmet_event', 'helmet_event', 'accident_logged']);
});

test('unknown or malformed events are ignored', async () => {
    const { calls, deps } = fakeDeps();
    assert.equal(await handleHelmetEvent({ type: 'SOMETHING_ELSE' }, deps), null);
    assert.equal(await handleHelmetEvent(null, deps), null);
    assert.equal(calls.logged.length, 0);
});
