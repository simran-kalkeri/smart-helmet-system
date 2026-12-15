#include <Arduino.h>
#include <Wire.h>
#include "mpu6050.h"
#include "config.h"

static float ax, ay, az;
static float gx, gy, gz;
static bool mpuReady = false;

// MPU6050 registers
#define PWR_MGMT_1   0x6B
#define GYRO_CONFIG  0x1B
#define ACCEL_CONFIG 0x1C
#define ACCEL_XOUT_H 0x3B

static bool writeRegister(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(MPU6050_ADDR);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

void initMPU() {
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  // The MPU6050 powers up asleep: clear PWR_MGMT_1 to wake it, then set the ranges
  // that ACCEL_SCALE and GYRO_SCALE in config.h assume.
  mpuReady = writeRegister(PWR_MGMT_1, 0x00) &&
             writeRegister(ACCEL_CONFIG, 0x08) &&  // +-4 g
             writeRegister(GYRO_CONFIG, 0x00);     // +-250 deg/s
  Serial.println(mpuReady ? "MPU6050 initialized" : "MPU6050 NOT responding");
}

bool isMPUReady() {
  return mpuReady;
}

// Two reads in separate statements: the order of operands in `(read() << 8) | read()`
// is unspecified in C++.
static int16_t read16() {
  uint8_t hi = Wire.read();
  uint8_t lo = Wire.read();
  return (int16_t)((hi << 8) | lo);
}

void updateIMU() {
  if (!mpuReady) return;

  Wire.beginTransmission(MPU6050_ADDR);
  Wire.write(ACCEL_XOUT_H);
  if (Wire.endTransmission(false) != 0) return;
  if (Wire.requestFrom(MPU6050_ADDR, 14, true) != 14) return;

  int16_t rawAx = read16();
  int16_t rawAy = read16();
  int16_t rawAz = read16();
  read16();  // temperature (unused)
  int16_t rawGx = read16();
  int16_t rawGy = read16();
  int16_t rawGz = read16();

  ax = rawAx / ACCEL_SCALE;
  ay = rawAy / ACCEL_SCALE;
  az = rawAz / ACCEL_SCALE;
  gx = rawGx / GYRO_SCALE;
  gy = rawGy / GYRO_SCALE;
  gz = rawGz / GYRO_SCALE;
}

// Acceleration in g, rotation rate in deg/s
float getAx() { return ax; }
float getAy() { return ay; }
float getAz() { return az; }
float getGx() { return gx; }
float getGy() { return gy; }
float getGz() { return gz; }
