const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildEmail, sendAccidentEmail } = require('../services/emailService');
const { buildRecord } = require('../services/alertService');

test('missing telemetry and location are stated, not invented', () => {
    const { html } = buildEmail(buildRecord({ outcome: 'confirmed', helmetId: 'H001', source: 'ESP32' }));
    assert.match(html, /not reported/);
    assert.match(html, /not available/);
    assert.doesNotMatch(html, /NaN|undefined|google\.com\/maps/);
});

test('a located crash links to the map', () => {
    const { html } = buildEmail(buildRecord({
        outcome: 'confirmed', gForce: 3.4, tilt: 80, location: { latitude: 15.3647, longitude: 75.124 },
    }));
    assert.match(html, /3\.40 g/);
    assert.match(html, /google\.com\/maps\?q=15\.3647,75\.124/);
});

test('simulated alerts are labelled as simulations', () => {
    const { subject, html } = buildEmail(buildRecord({ outcome: 'confirmed', source: 'SIMULATION' }));
    assert.match(subject, /^\[SIMULATION\]/);
    assert.match(html, /No crash happened/);
});

test('without credentials nothing is sent', async () => {
    for (const k of ['EMAIL_USER', 'EMAIL_PASS', 'EMAIL_TO']) delete process.env[k];
    assert.equal(await sendAccidentEmail(buildRecord({ outcome: 'confirmed' })), 'not_configured');
});
