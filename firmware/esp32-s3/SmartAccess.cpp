#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <esp_random.h>
#include <time.h>
#include <math.h>

#if !defined(CONFIG_IDF_TARGET_ESP32S3)
#error "Selecciona una tarjeta con ESP32-S3 en Arduino IDE."
#endif

#if !__has_include("config.h")
#error "Copia config.example.h a config.h y configura Wi-Fi, servidor e identidad."
#endif
#include "config.h"
#include "CameraSupport.h"
#include "Crossing.h"

static_assert(HEARTBEAT_MS >= 500 && HEARTBEAT_MS <= 3600000, "Frecuencia fuera del rango de SmartAccess.");

struct Reading {
  char id[37];
  char timestamp[21];
  const char* variable;
  const char* unit;
  int value;
};

constexpr unsigned QUEUE_SIZE = 32;
Reading queue[QUEUE_SIZE];
unsigned head = 0, pending = 0;
uint32_t lastHeartbeat = 0, retryAt = 0, wifiAt = 0, timeMessageAt = 0;
uint32_t retryDelay = 1000;
bool configured = false, secure = false, connected = false, clockReady = false;
String command;
bool commandTooLong = false;
DirectionTracker directionTracker;
#if SMARTACCESS_CAMERA
bool cameraReady = false;
#endif

bool due(uint32_t now, uint32_t target) {
  return int32_t(now - target) >= 0;
}

bool validId(const char* id) {
  const size_t length = strlen(id);
  if (!length || length > 64) return false;
  for (const char* p = id; *p; ++p) {
    if (!((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') ||
          (*p >= '0' && *p <= '9') || *p == '-' || *p == '_')) return false;
  }
  return true;
}

void createId(char (&out)[37]) {
  uint8_t bytes[16];
  esp_fill_random(bytes, sizeof bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  unsigned index = 0;
  constexpr char digits[] = "0123456789abcdef";
  for (unsigned i = 0; i < sizeof bytes; ++i) {
    if (i == 4 || i == 6 || i == 8 || i == 10) out[index++] = '-';
    out[index++] = digits[bytes[i] >> 4];
    out[index++] = digits[bytes[i] & 0xf];
  }
  out[index] = '\0';
}

bool utc(char (&out)[21]) {
  const time_t now = time(nullptr);
  if (now < 1704067200) return false;
  tm timestamp;
  return gmtime_r(&now, &timestamp) &&
      strftime(out, sizeof out, "%Y-%m-%dT%H:%M:%SZ", &timestamp) == 20;
}

bool makeReading(Reading& row, const char* variable, const char* unit, int value) {
  if (!utc(row.timestamp)) return false;
  createId(row.id);
  row.variable = variable;
  row.unit = unit;
  row.value = value;
  return true;
}

bool enqueueMovement(bool entry, unsigned count) {
  if (count < 1 || count > 3) return false;
  if (pending == QUEUE_SIZE) {
    Serial.println("Cola llena. No se agregó el movimiento.");
    return false;
  }
  Reading& row = queue[(head + pending) % QUEUE_SIZE];
  if (!makeReading(row, entry ? "entradas" : "salidas", "personas", count)) {
    Serial.println("Espera a que el reloj se sincronice por NTP.");
    return false;
  }
  ++pending;
  Serial.printf("En cola: %s %d · %s\n", row.variable, row.value, row.id);
  return true;
}

// Invocar desde un futuro rastreador de personas, una vez por observación.
void observeCameraZone(Zone zone) {
  const Crossing change = directionTracker.observe(zone, millis());
  if (change != Crossing::None) enqueueMovement(change == Crossing::Entry, 1);
}

int deliver(const Reading* rows, unsigned count) {
  String body = "[";
  for (unsigned index = 0; index < count; ++index) {
    char item[512];
    const Reading& row = rows[index];
    const int length = snprintf(item, sizeof item,
      "{\"sensor_id\":\"%s\",\"device_id\":\"%s\",\"access_id\":\"%s\",\"event_id\":\"%s\","
      "\"variable\":\"%s\",\"value\":%d,\"unit\":\"%s\",\"timestamp\":\"%s\",\"source\":\"fisico\"}",
      SENSOR_ID, DEVICE_ID, ACCESS_ID, row.id, row.variable, row.value, row.unit, row.timestamp);
    if (length < 0 || size_t(length) >= sizeof item) return -1;
    if (index) body += ',';
    body += item;
  }
  body += ']';
  String url = SERVER_URL;
  if (url.endsWith("/")) url.remove(url.length() - 1);
  url += "/api/sensores/lecturas";
  WiFiClient plain;
  WiFiClientSecure tls;
  if (secure) tls.setCACert(SERVER_CA);
  HTTPClient http;
  if (!(secure ? http.begin(tls, url) : http.begin(plain, url))) return -1;
  http.setConnectTimeout(2500);
  http.setTimeout(3500);
  http.addHeader("Authorization", String("Bearer ") + DEVICE_TOKEN);
  http.addHeader("Content-Type", "application/json");
  const int status = http.POST(body);
  if (status >= 200 && status < 300) {
    const String reply = http.getString();
    Serial.printf("HTTP %d %s · %s\n", status, rows[0].id, reply.c_str());
  } else {
    Serial.printf("HTTP %d · %s\n", status, rows[0].id);
  }
  http.end();
  return status;
}

void showStatus() {
  Serial.printf("Wi-Fi: %s · IP: %s · reloj: %s · pendientes: %u\n",
      WiFi.status() == WL_CONNECTED ? "conectado" : "sin conexión", WiFi.localIP().toString().c_str(),
      clockReady ? "UTC disponible" : "esperando NTP", pending);
}

void handleCommand() {
  command.trim();
  if (command == "estado") showStatus();
#if SMARTACCESS_CAMERA
  else if (command == "camara") {
    camera_fb_t* frame = cameraReady ? esp_camera_fb_get() : nullptr;
    if (frame) {
      Serial.printf("OV3660: %ux%u, %u bytes\n", unsigned(frame->width), unsigned(frame->height), unsigned(frame->len));
      esp_camera_fb_return(frame);
    } else Serial.println("Captura no disponible.");
  }
#endif
  else if (command == "ayuda") {
    Serial.println("estado | entrada 1..3 | salida 1..3 | descartar (primer pendiente)");
#if SMARTACCESS_CAMERA
    Serial.println("camara (captura de diagnóstico)");
#endif
  } else if (ALLOW_SERIAL_TEST && command == "descartar") {
    if (pending) {
      Serial.printf("Retirado de la cola local: %s. Si el servidor ya lo aceptó, no se revierte.\n", queue[head].id);
      head = (head + 1) % QUEUE_SIZE;
      --pending;
      retryAt = millis();
      retryDelay = 1000;
    }
  } else if (ALLOW_SERIAL_TEST && configured &&
      ((command.startsWith("entrada ") && command.length() == 9) ||
       (command.startsWith("salida ") && command.length() == 8)) &&
      command[command.length() - 1] >= '1' && command[command.length() - 1] <= '3') {
    enqueueMovement(command.startsWith("entrada"), command[command.length() - 1] - '0');
  } else if (!command.isEmpty()) Serial.println("Comando no válido o modo de prueba deshabilitado. Escribe ayuda.");
}

void readSerial() {
  while (Serial.available()) {
    const char c = char(Serial.read());
    if (c == '\r' || c == '\n') {
      if (!commandTooLong && !command.isEmpty()) handleCommand();
      command = "";
      commandTooLong = false;
    } else if (command.length() < 48) command += c;
    else commandTooLong = true;
  }
}

void setup() {
  Serial.begin(115200);
  Serial.printf("Flash: %u bytes; PSRAM: %u bytes\n",
                unsigned(ESP.getFlashChipSize()), unsigned(ESP.getPsramSize()));
#if SMARTACCESS_CAMERA
  cameraReady = initializeCamera();
#endif
  secure = String(SERVER_URL).startsWith("https://");
  const bool transport = secure ? SERVER_CA[0] != '\0' :
      ALLOW_LAB_HTTP && String(SERVER_URL).startsWith("http://");
  configured = transport && WIFI_SSID[0] && validId(DEVICE_ID) && validId(SENSOR_ID) && validId(ACCESS_ID) &&
      strlen(DEVICE_TOKEN) >= 24 && strlen(DEVICE_TOKEN) <= 200 &&
      strpbrk(DEVICE_TOKEN, "\r\n") == nullptr;
  if (!configured) {
    Serial.println("Configuración incompleta. Revisa config.h.");
    return;
  }
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  wifiAt = millis() + 15000;
  Serial.println("SmartAccess ESP32-S3 listo. Escribe ayuda.");
}

void loop() {
  readSerial();
  delay(5);
  if (!configured) return;
  const uint32_t now = millis();
  if (WiFi.status() != WL_CONNECTED) {
    if (connected) Serial.println("Wi-Fi desconectado; se conservan los movimientos en RAM.");
    connected = false;
    if (due(now, wifiAt)) {
      WiFi.reconnect();
      wifiAt = now + 15000;
    }
    return;
  }
  if (!connected) {
    connected = true;
    Serial.printf("Wi-Fi conectado · %s\n", WiFi.localIP().toString().c_str());
    configTime(0, 0, NTP_PRIMARY, NTP_SECONDARY);
    retryAt = now;
    retryDelay = 1000;
  }
  char timestamp[21];
  clockReady = utc(timestamp);
  if (!clockReady) {
    if (due(now, timeMessageAt)) {
      Serial.println("Esperando hora UTC del servidor NTP.");
      timeMessageAt = now + 10000;
    }
    return;
  }
  if (!due(now, retryAt)) return;
  const bool movement = pending != 0;
  Reading heartbeat[4];
  unsigned count = 0;
  if (!movement) {
    if (now - lastHeartbeat < HEARTBEAT_MS ||
        !makeReading(heartbeat[count], "presencia", "booleano", 0)) return;
    ++count;
    const int rssi = WiFi.RSSI();
    if (rssi >= -127 && rssi < 0 && makeReading(heartbeat[count], "wifi_rssi", "dBm", rssi)) ++count;
    const float temperature = temperatureRead();
    if (isfinite(temperature) && temperature >= -40 && temperature <= 150 &&
        makeReading(heartbeat[count], "temperatura", "°C", lroundf(temperature))) ++count;
    if (ESP.getPsramSize() && makeReading(heartbeat[count], "psram_libre", "bytes", ESP.getFreePsram())) ++count;
  }
  const int status = movement ? deliver(&queue[head], 1) : deliver(heartbeat, count);
  if (status >= 200 && status < 300) {
    lastHeartbeat = millis();
    retryDelay = 1000;
    if (movement) {
      head = (head + 1) % QUEUE_SIZE;
      --pending;
    }
  } else {
    if (status >= 400 && status < 500 && status != 408 && status != 429)
      Serial.println("Revisa token, dispositivo activo, acceso, origen y reloj. El movimiento sigue en cola.");
    retryAt = millis() + retryDelay;
    retryDelay = retryDelay < 16000 ? retryDelay * 2 : 30000;
  }
}
