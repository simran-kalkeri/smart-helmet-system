#include "mqtt_manager.h"
#include <WiFi.h>
#include <PubSubClient.h>
#include "config.h"
#include "secrets.h"     // WIFI_SSID / WIFI_PASSWORD, copied from secrets.example.h
#include "state_machine.h"

static const char* EVENT_TOPIC = "helmet/" HELMET_ID "/event";

static WiFiClient espClient;
static PubSubClient client(espClient);
static unsigned long lastReconnectAttempt = 0;

// One-slot outbox: an event that could not be sent (no WiFi/MQTT) is retried after
// reconnecting. A newer event replaces an older unsent one.
static char outbox[384];
static bool outboxFull = false;

static void mqttCallback(char* topic, uint8_t* payload, unsigned int length) {
  String msg;
  msg.reserve(length);
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];

  // The helmet subscribes to its own topic, so it also receives what it publishes.
  if (msg.indexOf("\"source\":\"ESP32\"") >= 0) return;

  if (msg.indexOf("\"type\":\"ACCIDENT_PENDING\"") >= 0) {
    Serial.println("MQTT: ACCIDENT_PENDING from phone/server");
    onExternalAccidentPending();
  }
}

static bool tryConnectMQTT() {
  String clientId = "ESP32_HELMET_" HELMET_ID "_" + WiFi.macAddress();
  if (!client.connect(clientId.c_str())) {
    Serial.printf("MQTT connect failed, rc=%d\n", client.state());
    return false;
  }
  client.subscribe(EVENT_TOPIC);
  Serial.println("MQTT connected");
  return true;
}

void initMQTT() {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting WiFi");
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < WIFI_CONNECT_TIMEOUT_MS) {
    delay(500);
    Serial.print(".");
  }
  // Crash detection must work without a network, so never block boot on WiFi.
  Serial.println(WiFi.status() == WL_CONNECTED ? "\nWiFi connected" : "\nWiFi not connected, will keep retrying");

  client.setServer(MQTT_BROKER, MQTT_PORT);
  client.setBufferSize(512);
  client.setCallback(mqttCallback);
  if (WiFi.status() == WL_CONNECTED) tryConnectMQTT();
}

// Non-blocking: called every loop, so the cancel window keeps running while offline.
void handleMQTT() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (!client.connected()) {
    if (millis() - lastReconnectAttempt < 2000) return;
    lastReconnectAttempt = millis();
    if (!tryConnectMQTT()) return;
  }
  if (outboxFull && client.publish(EVENT_TOPIC, outbox, false)) {
    outboxFull = false;
    Serial.println("MQTT: sent queued event");
  }
  client.loop();
}

// Events are never retained: a retained crash would be delivered again to every
// subscriber that connects later and be logged (and emailed) as a new crash.
static void publishEvent(const char* payload) {
  if (client.connected() && client.publish(EVENT_TOPIC, payload, false)) return;
  strncpy(outbox, payload, sizeof(outbox) - 1);
  outbox[sizeof(outbox) - 1] = '\0';
  outboxFull = true;
  Serial.println("MQTT: offline, event queued");
}

void publishAccidentPending(const CrashReport& r) {
  char payload[384];
  snprintf(payload, sizeof(payload),
    "{\"type\":\"ACCIDENT_PENDING\",\"helmetId\":\"" HELMET_ID "\",\"source\":\"ESP32\","
    "\"gForce\":%.2f,\"tilt\":%.1f,\"confidence\":%.2f,\"uptimeMs\":%lu}",
    r.peakG, r.tiltDeg, r.confidence, millis());
  publishEvent(payload);
  Serial.println("MQTT: crash pending");
}

void publishCrashConfirmed(const CrashReport& r) {
  char payload[384];
  snprintf(payload, sizeof(payload),
    "{\"type\":\"CRASH_CONFIRMED\",\"helmetId\":\"" HELMET_ID "\",\"source\":\"ESP32\","
    "\"gForce\":%.2f,\"tilt\":%.1f,\"confidence\":%.2f,"
    "\"acceleration\":{\"x\":%.2f,\"y\":%.2f,\"z\":%.2f},"
    "\"cancelWindow\":\"EXPIRED\",\"uptimeMs\":%lu}",
    r.peakG, r.tiltDeg, r.confidence, r.ax, r.ay, r.az, millis());
  publishEvent(payload);
  Serial.println("MQTT: crash confirmed");
}

void publishCrashCancelled(const CrashReport& r) {
  char payload[384];
  snprintf(payload, sizeof(payload),
    "{\"type\":\"CRASH_CANCELLED\",\"helmetId\":\"" HELMET_ID "\",\"source\":\"ESP32\","
    "\"reason\":\"USER_OVERRIDE\",\"gForce\":%.2f,\"tilt\":%.1f,\"uptimeMs\":%lu}",
    r.peakG, r.tiltDeg, millis());
  publishEvent(payload);
  Serial.println("MQTT: crash cancelled");
}
