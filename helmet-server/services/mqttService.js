/**
 * MQTT bridge: receives helmet events on helmet/+/event, logs the outcome of each
 * crash, sends the emergency email for confirmed crashes and forwards every event
 * to Socket.IO clients (the dashboard) as `helmet_event`.
 */
const mqtt = require('mqtt');
const alertService = require('./alertService');
const emailService = require('./emailService');

const DEFAULT_BROKER = 'mqtt://broker.hivemq.com:1883';

let client = null;
let io = null;

// Latest ACCIDENT_PENDING details per helmet. The helmet does not know its location,
// the phone does, so a pending event from either fills in what the other lacks.
const pendingCache = new Map();

const pick = (...values) => values.find((v) => v !== undefined && v !== null);

/**
 * Handle one event. `deps` is injectable for tests.
 * Returns the logged record for CRASH_CONFIRMED / CRASH_CANCELLED, otherwise null.
 */
async function handleHelmetEvent(event, deps = {}) {
    const { alerts = alertService, email = emailService, emit = (name, data) => io && io.emit(name, data) } = deps;
    if (!event || typeof event.type !== 'string') return null;

    emit('helmet_event', event);
    const helmetId = event.helmetId || 'H001';

    if (event.type === 'ACCIDENT_PENDING') {
        const cached = pendingCache.get(helmetId) || {};
        pendingCache.set(helmetId, {
            gForce: pick(event.gForce, cached.gForce),
            tilt: pick(event.tilt, cached.tilt),
            acceleration: pick(event.acceleration, cached.acceleration),
            confidence: pick(event.confidence, cached.confidence),
            location: pick(event.location, cached.location),
        });
        return null;
    }

    if (event.type !== 'CRASH_CONFIRMED' && event.type !== 'CRASH_CANCELLED') return null;

    const cached = pendingCache.get(helmetId) || {};
    pendingCache.delete(helmetId);
    const confirmed = event.type === 'CRASH_CONFIRMED';

    const record = alerts.buildRecord({
        outcome: confirmed ? 'confirmed' : 'cancelled',
        helmetId,
        source: event.source || 'UNKNOWN',
        gForce: pick(event.gForce, cached.gForce),
        tilt: pick(event.tilt, cached.tilt),
        acceleration: pick(event.acceleration, cached.acceleration),
        confidence: pick(event.confidence, cached.confidence),
        location: pick(event.location, cached.location),
    });
    if (confirmed) {
        record.emailStatus = await email.sendAccidentEmail(record);
    }
    const stored = await alerts.logAccident(record);
    emit('accident_logged', stored);
    return stored;
}

function publishEvent(event) {
    if (!client || !client.connected) {
        console.warn('MQTT not connected; event not published:', event.type);
        return false;
    }
    const helmetId = event.helmetId || 'H001';
    client.publish(`helmet/${helmetId}/event`, JSON.stringify(event), { qos: 1, retain: false });
    return true;
}

function initializeMQTT(socketIO, brokerUrl = process.env.MQTT_BROKER_URL || DEFAULT_BROKER) {
    io = socketIO;
    client = mqtt.connect(brokerUrl, {
        clientId: `helmet_server_${Date.now()}`,
        clean: true,
        reconnectPeriod: 1000,
    });

    client.on('connect', () => {
        console.log(`MQTT connected to ${brokerUrl}`);
        client.subscribe('helmet/+/event', { qos: 1 });
    });

    client.on('message', (topic, message, packet) => {
        // Older firmware published crash events with retain=true; a retained message is
        // an old event replayed on subscribe, not a new crash.
        if (packet && packet.retain) return;
        let event;
        try {
            event = JSON.parse(message.toString());
        } catch (error) {
            console.error('Ignoring non-JSON MQTT message on', topic);
            return;
        }
        handleHelmetEvent(event).catch((error) => console.error('Event handling failed:', error));
    });

    client.on('error', (error) => console.error('MQTT error:', error.message));
    return client;
}

module.exports = { initializeMQTT, publishEvent, handleHelmetEvent, _pendingCache: pendingCache };
