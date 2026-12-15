const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.ACCIDENTS_LOG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'helmet-')), 'accidents.json');
const { buildRecord, logAccident, getAccidentLogs } = require('../services/alertService');

beforeEach(() => fs.rmSync(process.env.ACCIDENTS_LOG, { force: true }));

test('a confirmed crash is high severity, a cancelled one low', () => {
    const confirmed = buildRecord({ outcome: 'confirmed', source: 'ESP32', gForce: 3.1 });
    assert.equal(confirmed.severity, 'high');
    assert.equal(confirmed.status, 'Confirmed');
    assert.equal(confirmed.isCancelled, false);

    const cancelled = buildRecord({ outcome: 'cancelled', source: 'ESP32' });
    assert.equal(cancelled.severity, 'low');
    assert.equal(cancelled.status, 'Cancelled');
    assert.equal(cancelled.isCancelled, true);
});

test('missing telemetry stays null instead of being filled in', () => {
    const r = buildRecord({ outcome: 'confirmed', gForce: undefined, tilt: 'abc', location: { latitude: 15.3 } });
    assert.equal(r.gForce, null);
    assert.equal(r.tilt, null);
    assert.equal(r.location, null);
    assert.equal(r.acceleration, null);
});

test('an unknown outcome is rejected', () => {
    assert.throws(() => buildRecord({ outcome: 'maybe' }));
});

test('records are appended to the file log and read back newest first', async () => {
    await logAccident(buildRecord({ outcome: 'cancelled', timestamp: 1000 }));
    await logAccident(buildRecord({ outcome: 'confirmed', timestamp: 3000 }));
    await logAccident(buildRecord({ outcome: 'cancelled', timestamp: 2000 }));
    const logs = await getAccidentLogs();
    assert.deepEqual(logs.map((r) => r.timestamp), [3000, 2000, 1000]);
    assert.ok(logs.every((r) => typeof r.loggedAt === 'string'));
});

test('a missing log file reads as empty', async () => {
    assert.deepEqual(await getAccidentLogs(), []);
});
