#ifndef CONFIG_H
#define CONFIG_H

// Helmet identity. Events go to the MQTT topic helmet/<HELMET_ID>/event.
#define HELMET_ID   "H001"
#define MQTT_BROKER "broker.hivemq.com"
#define MQTT_PORT   1883
#define WIFI_CONNECT_TIMEOUT_MS 15000  // boot carries on offline after this

// MPU6050 over I2C
#define MPU6050_ADDR 0x68
#define I2C_SDA_PIN  21
#define I2C_SCL_PIN  22
// The accelerometer is configured for +-4 g (ACCEL_CONFIG = 0x08) and the gyro for
// +-250 deg/s, so these are the matching LSB-per-unit factors.
#define ACCEL_SCALE 8192.0   // LSB per g at +-4 g
#define GYRO_SCALE  131.0    // LSB per deg/s at +-250 deg/s

// Sampling for the ML detector and the data logger: 50 Hz
#define IMU_SAMPLE_INTERVAL_MS 20

// Units the model was trained in. The recordings in ml-data/ were made while the
// firmware divided +-4 g readings by 16384 (the +-2 g factor), so every acceleration
// in the training data is half the true g (a helmet at rest reads about 0.5).
// The ML detector and the data logger multiply by this so new data and live
// inference stay in the units the model and scaler_params.json expect.
#define MODEL_ACCEL_UNITS 0.5f

// Threshold detector: used when the model fails to load. The same numbers are in
// helmet-server/services/detectionService.js and helmet-sensor-app/services/sensorService.ts;
// helmet-server/test/thresholds.test.js fails if they drift apart.
#define ACCEL_CRASH_G      2.5   // impact: adds 0.4 confidence
#define HARD_IMPACT_G      3.5   // instant detection (must stay under the 4 g sensor limit)
#define TILT_THRESHOLD_DEG 60    // tilt: adds 0.4 confidence
#define CRASH_CONFIDENCE   0.7   // so an impact alone is not enough, impact + tilt is

// ML crash detector (ml_crash_detector.cpp)
#define ML_CRASH_THRESHOLD   0.80f  // model probability needed for a "hit"
#define ML_CONSECUTIVE_HITS  2      // hits in a row before reporting a crash
#define ML_INFERENCE_STRIDE  5      // run the model every 5 new samples (100 ms)
#define ML_IMPACT_GATE_G     1.5f   // min jump in |accel| inside the 2 s window, in g
#define ML_DEBUG             0      // 1 = print probability and inference time on every run

// Cancel window after a detected crash
#define CANCEL_WINDOW_MS 10000

// Pins
#define LED_PIN    2
#define BUTTON_PIN 26   // to GND, uses the internal pull-up

#endif
