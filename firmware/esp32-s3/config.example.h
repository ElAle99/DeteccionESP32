#pragma once

// Copia a config.h. Los valores reales permanecen en ese archivo local.
constexpr char WIFI_SSID[] = "";
constexpr char WIFI_PASSWORD[] = "";
constexpr char SERVER_URL[] = "";       // ej. http://192.168.1.25:3001
constexpr char DEVICE_ID[] = "";
constexpr char SENSOR_ID[] = "";
constexpr char ACCESS_ID[] = "";
constexpr char DEVICE_TOKEN[] = "";
constexpr char NTP_PRIMARY[] = "pool.ntp.org";
constexpr char NTP_SECONDARY[] = "time.nist.gov";
constexpr char SERVER_CA[] = "";        // PEM de la CA para HTTPS
constexpr bool ALLOW_LAB_HTTP = false;  // Solo para una LAN privada de pruebas
constexpr bool ALLOW_SERIAL_TEST = true;
constexpr uint32_t HEARTBEAT_MS = 5000; // coincide con Frecuencia (ms) en Android
#define SMARTACCESS_CAMERA 0
