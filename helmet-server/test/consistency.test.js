// Cross-component checks: values that are copied between the firmware, the phone app
// and the ML pipeline must stay identical.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function firmwareDefine(name) {
    const m = read('SmartHelmet/config.h').match(new RegExp(`#define\\s+${name}\\s+([-\\d.]+)`));
    assert.ok(m, `${name} missing from config.h`);
    return Number(m[1]);
}

function appThreshold(name) {
    const m = read('helmet-sensor-app/services/sensorService.ts').match(new RegExp(`${name}:\\s*([-\\d.]+)`));
    assert.ok(m, `${name} missing from sensorService.ts`);
    return Number(m[1]);
}

test('the phone app uses the same crash thresholds as the helmet', () => {
    for (const name of ['ACCEL_CRASH_G', 'HARD_IMPACT_G', 'TILT_THRESHOLD_DEG', 'CRASH_CONFIDENCE']) {
        assert.equal(appThreshold(name), firmwareDefine(name), name);
    }
});

test('the hard-impact threshold is above the crash threshold and inside the +-4 g range', () => {
    assert.ok(firmwareDefine('HARD_IMPACT_G') > firmwareDefine('ACCEL_CRASH_G'));
    assert.ok(firmwareDefine('HARD_IMPACT_G') < 4);
    assert.equal(firmwareDefine('ACCEL_SCALE'), 8192);  // LSB per g at +-4 g (ACCEL_CONFIG 0x08)
});

test('the helmet ID matches across firmware and app', () => {
    const fw = read('SmartHelmet/config.h').match(/#define\s+HELMET_ID\s+"(\w+)"/)[1];
    const app = read('helmet-sensor-app/services/mqttService.ts').match(/HELMET_ID = '(\w+)'/)[1];
    assert.equal(app, fw);
});

test('the firmware normalises with the scaler saved by the training notebook', () => {
    const scaler = JSON.parse(read('ml-data/scaler_params.json'));
    const src = read('SmartHelmet/ml_crash_detector.cpp');
    const arr = (name) => src.match(new RegExp(`${name}\\[\\]\\s*=\\s*\\{([^}]*)\\}`))[1].split(',').map(Number);
    arr('MEAN').forEach((v, i) => assert.ok(Math.abs(v - scaler.mean[i]) < 1e-4, `MEAN[${i}]`));
    arr('SCALE').forEach((v, i) => assert.ok(Math.abs(v - scaler.scale[i]) < 1e-4, `SCALE[${i}]`));
});

test('the model compiled into the firmware is byte-identical to accident_model_tflm.tflite', () => {
    const header = read('SmartHelmet/accident_model.h');
    const len = Number(header.match(/accident_model_len = (\d+)/)[1]);
    const bytes = Buffer.from(header.split('{').slice(1).join('{').match(/0x[0-9a-f]{2}/gi).map((h) => parseInt(h, 16)));
    const tflite = fs.readFileSync(path.join(root, 'ml-data', 'accident_model_tflm.tflite'));
    assert.equal(len, tflite.length);
    assert.ok(bytes.equals(tflite));
});
