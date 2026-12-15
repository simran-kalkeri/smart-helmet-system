#ifndef MQTT_MANAGER_H
#define MQTT_MANAGER_H
#include <Arduino.h>

// What the helmet measured when it detected the crash
struct CrashReport {
  float peakG;       // peak |acceleration| in the 2 s before detection, in g
  float tiltDeg;     // larger of |pitch| and |roll| at detection
  float ax, ay, az;  // acceleration at detection, in g
  float confidence;  // model probability (or threshold confidence), 0 for external triggers
};

void initMQTT();
void handleMQTT();
void publishAccidentPending(const CrashReport& report);
void publishCrashConfirmed(const CrashReport& report);
void publishCrashCancelled(const CrashReport& report);

#endif
