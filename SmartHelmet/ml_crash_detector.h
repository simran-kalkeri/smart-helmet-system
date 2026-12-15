#ifndef ML_CRASH_DETECTOR_H
#define ML_CRASH_DETECTOR_H

#include <Arduino.h>

// Load the TFLite model (falls back to the threshold detector if it can't load)
void initMLCrashDetector();

// Feed the latest IMU sample; returns true when the model confirms a crash
bool mlCrashDetected();

// Peak acceleration magnitude (g) in the current 2 s window; call before resetting
float getMLWindowPeakG();

// Crash probability from the last inference (0.0-1.0)
float getMLConfidence();

// Duration of the last model inference in microseconds
unsigned long getMLInferenceMicros();

// True when the TFLite model loaded and is being used
bool isMLModelActive();

// Clear the sample window and detection state
void resetMLCrashDetector();

#endif
