/**
 * Accident records: one shape for every source (helmet, phone, dashboard simulation),
 * saved to logs/accidents.json and, when configured, MongoDB.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { saveAccident, getAccidents, isMongoDBConnected } = require('./dbService');

function logPath() {
    return process.env.ACCIDENTS_LOG || path.join(__dirname, '..', 'logs', 'accidents.json');
}

function readLog() {
    const file = logPath();
    if (!fs.existsSync(file)) return [];
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
        console.error('Accident log is not valid JSON:', error.message);
        return [];
    }
}

function writeLog(records) {
    const file = logPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(records, null, 2));
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function cleanLocation(location) {
    if (!location) return null;
    const latitude = num(location.latitude);
    const longitude = num(location.longitude);
    if (latitude === null || longitude === null) return null;
    return { latitude, longitude };
}

/**
 * Build a record. `outcome` is 'confirmed' (no response in the cancel window: high
 * severity) or 'cancelled' (the rider pressed the button: low severity). Missing
 * telemetry stays null; nothing is filled in.
 */
function buildRecord({
    outcome,
    helmetId = 'H001',
    source = 'UNKNOWN',
    gForce = null,
    tilt = null,
    acceleration = null,
    confidence = null,
    location = null,
    timestamp = Date.now(),
    emailStatus = 'not_sent',
}) {
    if (outcome !== 'confirmed' && outcome !== 'cancelled') {
        throw new Error(`unknown outcome: ${outcome}`);
    }
    const confirmed = outcome === 'confirmed';
    return {
        id: `EVT-${timestamp}-${crypto.randomBytes(2).toString('hex')}`,
        helmetId,
        source,
        severity: confirmed ? 'high' : 'low',
        status: confirmed ? 'Confirmed' : 'Cancelled',
        isCancelled: !confirmed,
        gForce: num(gForce),
        tilt: num(tilt),
        acceleration: acceleration && typeof acceleration === 'object'
            ? { x: num(acceleration.x), y: num(acceleration.y), z: num(acceleration.z) }
            : null,
        confidence: num(confidence),
        location: cleanLocation(location),
        timestamp,
        emailStatus,
    };
}

async function logAccident(record) {
    const stored = { ...record, loggedAt: new Date().toISOString() };
    if (isMongoDBConnected()) {
        await saveAccident(stored);  // returns null on failure; the file is the backup
    }
    const records = readLog();
    records.push(stored);
    writeLog(records);
    return stored;
}

/** All records, newest first. */
async function getAccidentLogs() {
    if (isMongoDBConnected()) {
        try {
            return await getAccidents({ limit: 1000 });
        } catch (error) {
            console.error('MongoDB query failed, reading the file log:', error.message);
        }
    }
    return readLog().sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

module.exports = { buildRecord, logAccident, getAccidentLogs };
