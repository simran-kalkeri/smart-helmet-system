/**
 * Optional MongoDB storage. Set USE_MONGODB=true and MONGODB_URI in .env; otherwise
 * (or if MongoDB fails) records go only to logs/accidents.json.
 */
const mongoose = require('mongoose');

let isConnected = false;

const xyz = { x: Number, y: Number, z: Number };
const accidentSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    helmetId: { type: String, required: true },
    source: String,                                   // ESP32, MOBILE, SIMULATION
    severity: { type: String, enum: ['high', 'low'] },
    status: { type: String, enum: ['Confirmed', 'Cancelled'] },
    isCancelled: Boolean,
    gForce: Number,
    tilt: Number,
    acceleration: xyz,
    confidence: Number,
    location: { latitude: Number, longitude: Number },
    timestamp: { type: Number, required: true },      // ms since epoch
    emailStatus: String,                              // sent, not_sent, not_configured, failed
    loggedAt: Date,
});
accidentSchema.index({ timestamp: -1 });

const Accident = mongoose.model('Accident', accidentSchema);

async function connectDB() {
    if (isConnected) return true;
    if ((process.env.USE_MONGODB || '').toLowerCase() !== 'true') {
        console.log('MongoDB off (USE_MONGODB is not true); using logs/accidents.json');
        return false;
    }
    if (!process.env.MONGODB_URI) {
        console.warn('USE_MONGODB is true but MONGODB_URI is not set; using logs/accidents.json');
        return false;
    }
    try {
        await mongoose.connect(process.env.MONGODB_URI, {
            dbName: process.env.MONGODB_DATABASE || 'smart_helmet_db',
        });
        isConnected = true;
        console.log('MongoDB connected');
        return true;
    } catch (error) {
        console.error('MongoDB connection failed:', error.message);
        return false;
    }
}

async function saveAccident(record) {
    if (!isConnected) return null;
    try {
        return await new Accident(record).save();
    } catch (error) {
        console.error('MongoDB save failed:', error.message);
        return null;
    }
}

async function getAccidents({ limit = 100 } = {}) {
    if (!isConnected) throw new Error('MongoDB not connected');
    return Accident.find({}, { _id: 0, __v: 0 }).sort({ timestamp: -1 }).limit(limit).lean();
}

function isMongoDBConnected() {
    return isConnected;
}

mongoose.connection.on('disconnected', () => { isConnected = false; });
mongoose.connection.on('reconnected', () => { isConnected = true; });

module.exports = { connectDB, saveAccident, getAccidents, isMongoDBConnected };
