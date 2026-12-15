#include "config.h"
#include "mpu6050.h"
#include "imu_filters.h"
#include "ml_crash_detector.h"  // falls back to crash_detector.cpp if the model fails to load
#include "state_machine.h"
#include "mqtt_manager.h"
#include "led.h"
#include "button.h"
#include "data_logger.h"

void setup() {
  Serial.begin(115200);
  Serial.println("System booted");
  initMPU();
  initMQTT();
  initLED();
  initButton();
  initDataLogger();
  initMLCrashDetector();

  initStateMachine();
  Serial.println(isMLModelActive() ? "System ready - ML crash detection active"
                                   : "System ready - threshold crash detection active");
  Serial.println("Send START:label or STOP for data collection");
}

void loop() {
  updateIMU();
  
  // Handle Serial commands for data collection
  if (Serial.available() > 0) {
    String command = Serial.readStringUntil('\n');
    command.trim();
    
    if (command.startsWith("START:")) {
      String label = command.substring(6);
      startDataCollection(label);
    } 
    else if (command == "STOP") {
      stopDataCollection();
    }
    else if (command == "STATUS") {
      if (isCollecting()) {
        Serial.println("STATUS:COLLECTING:" + getCurrentLabel() + ":Samples=" + String(getSampleCount()));
      } else {
        Serial.println("STATUS:IDLE");
      }
    }
  }
  
  // Log sensor data if collecting
  if (isCollecting()) {
    logSensorSample();
  } else {
    // Normal operation mode
    updateStateMachine();
    handleMQTT();
  }
}
