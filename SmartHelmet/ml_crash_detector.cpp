#include "ml_crash_detector.h"
#include "mpu6050.h"
#include "crash_detector.h"
#include "config.h"
#include "accident_model.h"
#include <math.h>

#include "tensorflow/lite/micro/micro_interpreter.h"
#include "tensorflow/lite/micro/micro_mutable_op_resolver.h"
// The flatbuffer schema moved in newer TFLite Micro releases; use whichever this core ships.
#if __has_include("tensorflow/lite/schema/schema_generated.h")
#include "tensorflow/lite/schema/schema_generated.h"
#elif __has_include("tensorflow/compiler/mlir/lite/schema/schema_generated.h")
#include "tensorflow/compiler/mlir/lite/schema/schema_generated.h"
#endif

// On-device crash detection with the 1D-CNN from ml-data/Smart_Helmet_ML_Training.ipynb,
// run through TensorFlow Lite Micro (bundled with the ESP32 Arduino core 3.x; core 4.0 removed it).
//
// Pipeline: 50 Hz IMU samples -> 100-sample (2 s) ring buffer -> StandardScaler
// normalisation -> CNN -> crash probability. A crash is reported only when the
// probability stays above ML_CRASH_THRESHOLD for ML_CONSECUTIVE_HITS inferences
// in a row AND the window contains a real impact, which keeps a helmet that is
// simply lying still from triggering an alert.

// Scaler parameters from training (ml-data/scaler_params.json)
static const float MEAN[]  = {-0.34170, 0.08284, 0.32142, 7.12351, -11.35888, 7.33811};
static const float SCALE[] = {0.62090, 0.73600, 0.75600, 157.84258, 141.33477, 136.48935};

// Window configuration (must match training)
#define WINDOW_SIZE 100        // 2 seconds at 50 Hz (IMU_SAMPLE_INTERVAL_MS)
#define FEATURES 6             // ax, ay, az, gx, gy, gz

static float sensorBuffer[WINDOW_SIZE][FEATURES];
static int bufferIndex = 0;          // next slot to write (= oldest sample once full)
static bool bufferFull = false;
static unsigned long lastSampleTime = 0;
static int samplesSinceInference = 0;
static int consecutiveHits = 0;
static float lastConfidence = 0.0f;
static unsigned long lastInferenceMicros = 0;

// TensorFlow Lite Micro state
static const int kOpCount = 7;
static tflite::MicroMutableOpResolver<kOpCount> resolver;
static const tflite::Model* model = nullptr;
static tflite::MicroInterpreter* interpreter = nullptr;
static TfLiteTensor* input = nullptr;
static TfLiteTensor* output = nullptr;
static bool modelReady = false;

constexpr int kArenaSize = 24 * 1024;
alignas(16) static uint8_t tensorArena[kArenaSize];

static bool setupModel() {
    model = tflite::GetModel(accident_model);
#ifdef TFLITE_SCHEMA_VERSION
    if (model->version() != TFLITE_SCHEMA_VERSION) {
        Serial.printf("ML: model schema %lu != supported %d\n",
                      (unsigned long)model->version(), TFLITE_SCHEMA_VERSION);
        return false;
    }
#endif

    // Exactly the ops used by the converted Keras model
    resolver.AddExpandDims();
    resolver.AddConv2D();
    resolver.AddReshape();
    resolver.AddMaxPool2D();
    resolver.AddMean();
    resolver.AddFullyConnected();
    resolver.AddLogistic();

    static tflite::MicroInterpreter staticInterpreter(model, resolver, tensorArena, kArenaSize);
    interpreter = &staticInterpreter;
    if (interpreter->AllocateTensors() != kTfLiteOk) {
        Serial.println("ML: AllocateTensors failed");
        return false;
    }

    input = interpreter->input(0);
    output = interpreter->output(0);
    if (input->type != kTfLiteFloat32 || input->dims->size != 3 ||
        input->dims->data[1] != WINDOW_SIZE || input->dims->data[2] != FEATURES) {
        Serial.println("ML: unexpected input tensor shape/type");
        return false;
    }

    Serial.printf("ML: TFLite model loaded (%u bytes, arena used %u of %d bytes)\n",
                  accident_model_len, (unsigned)interpreter->arena_used_bytes(), kArenaSize);
    return true;
}

void initMLCrashDetector() {
    resetMLCrashDetector();
    modelReady = setupModel();
    if (!modelReady) {
        Serial.println("ML: falling back to threshold-based crash detector");
    }
}

// Store one IMU sample every IMU_SAMPLE_INTERVAL_MS. Returns true when a new sample was added.
static bool addSensorSample() {
    unsigned long now = millis();
    if (now - lastSampleTime < IMU_SAMPLE_INTERVAL_MS) {
        return false;
    }
    lastSampleTime = now;

    // Acceleration goes in in the model's training units (see MODEL_ACCEL_UNITS in config.h)
    sensorBuffer[bufferIndex][0] = getAx() * MODEL_ACCEL_UNITS;
    sensorBuffer[bufferIndex][1] = getAy() * MODEL_ACCEL_UNITS;
    sensorBuffer[bufferIndex][2] = getAz() * MODEL_ACCEL_UNITS;
    sensorBuffer[bufferIndex][3] = getGx();
    sensorBuffer[bufferIndex][4] = getGy();
    sensorBuffer[bufferIndex][5] = getGz();

    bufferIndex = (bufferIndex + 1) % WINDOW_SIZE;
    if (bufferIndex == 0) {
        bufferFull = true;
    }
    return true;
}

// Acceleration magnitude of buffer slot i, in g
static float magnitudeG(int i) {
    return sqrtf(sensorBuffer[i][0] * sensorBuffer[i][0] +
                 sensorBuffer[i][1] * sensorBuffer[i][1] +
                 sensorBuffer[i][2] * sensorBuffer[i][2]) / MODEL_ACCEL_UNITS;
}

// Largest jump in acceleration magnitude inside the window relative to its mean, in g.
static float windowImpactG() {
    float mags[WINDOW_SIZE];
    float mean = 0.0f;
    for (int i = 0; i < WINDOW_SIZE; i++) {
        mags[i] = magnitudeG(i);
        mean += mags[i];
    }
    mean /= WINDOW_SIZE;
    float peak = 0.0f;
    for (int i = 0; i < WINDOW_SIZE; i++) {
        peak = fmaxf(peak, fabsf(mags[i] - mean));
    }
    return peak;
}

// Copy the ring buffer into the input tensor in time order (oldest first), normalised.
static float runInference() {
    float* in = input->data.f;
    for (int t = 0; t < WINDOW_SIZE; t++) {
        const float* sample = sensorBuffer[(bufferIndex + t) % WINDOW_SIZE];
        for (int f = 0; f < FEATURES; f++) {
            in[t * FEATURES + f] = (sample[f] - MEAN[f]) / SCALE[f];
        }
    }

    unsigned long start = micros();
    if (interpreter->Invoke() != kTfLiteOk) {
        Serial.println("ML: Invoke failed");
        return 0.0f;
    }
    lastInferenceMicros = micros() - start;
    return output->data.f[0];
}

bool mlCrashDetected() {
    if (!modelReady) {
        bool crash = crashCandidateDetected();
        lastConfidence = getCrashConfidence();
        return crash;
    }

    if (!addSensorSample() || !bufferFull) {
        return false;
    }
    if (++samplesSinceInference < ML_INFERENCE_STRIDE) {
        return false;
    }
    samplesSinceInference = 0;

    lastConfidence = runInference();
    bool impact = windowImpactG() >= ML_IMPACT_GATE_G;
    consecutiveHits = (lastConfidence >= ML_CRASH_THRESHOLD && impact) ? consecutiveHits + 1 : 0;

#if ML_DEBUG
    Serial.printf("ML: p=%.3f impact=%d hits=%d (%lu us)\n",
                  lastConfidence, impact, consecutiveHits, lastInferenceMicros);
#endif

    return consecutiveHits >= ML_CONSECUTIVE_HITS;
}

float getMLWindowPeakG() {
    if (!modelReady) {
        return sqrtf(getAx() * getAx() + getAy() * getAy() + getAz() * getAz());
    }
    int filled = bufferFull ? WINDOW_SIZE : bufferIndex;
    float peak = 0.0f;
    for (int i = 0; i < filled; i++) {
        peak = fmaxf(peak, magnitudeG(i));
    }
    return peak;
}

float getMLConfidence() {
    return lastConfidence;
}

unsigned long getMLInferenceMicros() {
    return lastInferenceMicros;
}

bool isMLModelActive() {
    return modelReady;
}

void resetMLCrashDetector() {
    bufferIndex = 0;
    bufferFull = false;
    samplesSinceInference = 0;
    consecutiveHits = 0;
    lastConfidence = 0.0f;
    if (!modelReady) {
        resetCrashDetector();
    }
}
