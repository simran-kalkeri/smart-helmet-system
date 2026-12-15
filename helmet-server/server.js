require('dotenv').config();

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const { getAccidentLogs } = require('./services/alertService');
const { displayQRCode, generateQRCodeDataURL, getLocalIPAddress } = require('./services/qrService');
const { startBroadcasting } = require('./services/discoveryService');
const { initializeMQTT, publishEvent, handleHelmetEvent } = require('./services/mqttService');
const { connectDB } = require('./services/dbService');
const { isEmailConfigured } = require('./services/emailService');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*', methods: ['GET', 'POST'] } });
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Latest values streamed by the phone app
let currentSensorData = null;
let currentLocation = null;

app.get('/', (req, res) => {
    res.json({
        message: 'Helmet Sensor Server',
        status: 'running',
        connectedClients: io.engine.clientsCount,
        serverIP: getLocalIPAddress(),
        endpoints: ['/api/accidents', '/api/sensor-data', '/api/location', '/api/qr-code', 'POST /api/simulate'],
    });
});

// Every logged crash outcome, newest first
app.get('/api/accidents', async (req, res) => {
    try {
        const accidents = await getAccidentLogs();
        res.json({ total: accidents.length, accidents });
    } catch (error) {
        console.error('Error fetching accidents:', error);
        res.status(500).json({ error: 'Failed to fetch accidents', total: 0, accidents: [] });
    }
});

app.get('/api/sensor-data', (req, res) => {
    res.json({ data: currentSensorData, timestamp: Date.now() });
});

app.get('/api/location', (req, res) => {
    res.json({ location: currentLocation, timestamp: Date.now() });
});

app.get('/api/qr-code', async (req, res) => {
    const qrCodeDataURL = await generateQRCodeDataURL(PORT);
    res.json({ qrCode: qrCodeDataURL, serverUrl: `http://${getLocalIPAddress()}:${PORT}` });
});

// Dashboard test of the alert chain. Runs the same handler as a real helmet event,
// marked source SIMULATION, with no invented telemetry.
app.post('/api/simulate', async (req, res) => {
    const { outcome, location, helmetId = 'H001' } = req.body || {};
    if (outcome !== 'confirmed' && outcome !== 'cancelled') {
        return res.status(400).json({ error: "outcome must be 'confirmed' or 'cancelled'" });
    }
    const record = await handleHelmetEvent({
        type: outcome === 'confirmed' ? 'CRASH_CONFIRMED' : 'CRASH_CANCELLED',
        helmetId,
        source: 'SIMULATION',
        location: location || currentLocation || undefined,
    });
    res.json({ record });
});

io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);

    socket.on('sensor_data', (data) => {
        currentSensorData = data;
        socket.broadcast.emit('sensor_data', data);
    });

    socket.on('location_update', (location) => {
        currentLocation = location;
        socket.broadcast.emit('location_update', location);
    });

    // Lets a client start the helmet's cancel window over MQTT
    socket.on('trigger_accident_pending', (data = {}) => {
        publishEvent({
            type: 'ACCIDENT_PENDING',
            helmetId: data.helmetId || 'H001',
            source: data.source || 'MOBILE',
            gForce: data.gForce,
            tilt: data.tilt,
            acceleration: data.acceleration,
            location: data.location,
        });
    });

    socket.on('disconnect', () => console.log('Client disconnected:', socket.id));
});

server.listen(PORT, async () => {
    console.log(`Helmet server on http://${getLocalIPAddress()}:${PORT}`);
    console.log(`Emergency email: ${isEmailConfigured() ? 'configured' : 'not configured (alerts are logged only)'}`);
    await connectDB();
    displayQRCode(PORT);
    startBroadcasting(PORT);
    console.log('Auto-discovery broadcasting on UDP port 45454');
    initializeMQTT(io);
});
