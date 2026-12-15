#include <Arduino.h>
#include <math.h>
#include "state_machine.h"
#include "ml_crash_detector.h"
#include "mqtt_manager.h"
#include "mpu6050.h"
#include "imu_filters.h"
#include "led.h"
#include "button.h"
#include "config.h"

// MONITOR --crash--> PENDING --button within CANCEL_WINDOW_MS--> MONITOR (cancelled)
//                            --no button-------------------------> MONITOR (confirmed)
enum State { STATE_MONITOR, STATE_PENDING };
static State state = STATE_MONITOR;
static unsigned long crashTime = 0;
static unsigned long lastStateChange = 0;
static CrashReport report;

static CrashReport captureReport(float confidence) {
  CrashReport r;
  r.peakG = getMLWindowPeakG();
  r.tiltDeg = fmaxf(fabsf(getPitch()), fabsf(getRoll()));
  r.ax = getAx();
  r.ay = getAy();
  r.az = getAz();
  r.confidence = confidence;
  return r;
}

static void enterPending() {
  state = STATE_PENDING;
  crashTime = millis();
  lastStateChange = crashTime;
  ledOn();
  // Reset so the detector does not keep accumulating during the cancel window
  resetMLCrashDetector();
}

static void backToMonitor() {
  ledOff();
  resetMLCrashDetector();
  state = STATE_MONITOR;
  lastStateChange = millis();
}

void initStateMachine() {
  state = STATE_MONITOR;
}

void updateStateMachine() {
  if (state == STATE_MONITOR) {
    if (millis() - lastStateChange > 500 && mlCrashDetected()) {
      report = captureReport(getMLConfidence());
      Serial.printf("STATE -> CRASH_PENDING (confidence %.0f%%, peak %.2f g)\n",
                    report.confidence * 100, report.peakG);
      enterPending();
      publishAccidentPending(report);
    }
    return;
  }

  // STATE_PENDING: debounced press (a button already held at the crash does not count)
  if (buttonPressed()) {
    Serial.println("STATE -> CANCELLED (false alarm)");
    publishCrashCancelled(report);
    backToMonitor();
    return;
  }

  if (millis() - crashTime > CANCEL_WINDOW_MS) {
    Serial.println("STATE -> CONFIRMED CRASH");
    publishCrashConfirmed(report);
    backToMonitor();
  }
}

void onExternalAccidentPending() {
  if (state != STATE_MONITOR) return;
  Serial.println("STATE -> CRASH_PENDING (external)");
  report = captureReport(0.0f);
  enterPending();
}
