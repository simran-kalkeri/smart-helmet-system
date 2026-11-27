#ifndef CONFIG_H
#define CONFIG_H

// IMU
#define IMU_SAMPLE_RATE 100   // Hz

// Crash thresholds
#define ACCEL_WARN_G     3.0
#define ACCEL_CRASH_G    4.5
#define HARD_IMPACT_G    3.5

#define TILT_THRESHOLD_DEG 60
#define TILT_TIME_MS     2000

// ML crash detector (ml_crash_detector.cpp)
#define ML_CRASH_THRESHOLD   0.80f  // model probability needed for a "hit"
#define ML_CONSECUTIVE_HITS  2      // hits in a row before reporting a crash
#define ML_INFERENCE_STRIDE  5      // run the model every 5 new samples (100 ms)
#define ML_IMPACT_GATE       0.75f  // min jump in |accel| within the window (sensor units)
#define ML_DEBUG             0      // 1 = print probability and inference time on every run

// Cancel window
#define CANCEL_WINDOW_MS 10000

// BLE
#define BLE_DEVICE_NAME "SmartHelmet"

// Pins
#define LED_PIN 2   // or LED_BUILTIN if defined
#define BUTTON_PIN 26

// MPU6050 I2C
#define MPU6050_ADDR 0x68

// Sensitivity (default ranges)
#define ACCEL_SCALE 16384.0   // ±2g
#define GYRO_SCALE  131.0     // ±250 deg/s

#endif
