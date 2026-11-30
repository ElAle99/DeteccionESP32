#pragma once

// Tras confirmar fabricante, modelo y revisión de PCB, copia a camera_pins.h.
// Define SMARTACCESS_PINOUT_VERIFIED como 1 y sustituye cada GPIO con el esquema.
// Solo PWDN y RESET admiten -1 cuando el esquema indica que no están conectados.
#define SMARTACCESS_PINOUT_VERIFIED 0
constexpr int CAM_PWDN = -1, CAM_RESET = -1;
constexpr int CAM_XCLK = -1, CAM_SIOD = -1, CAM_SIOC = -1;
constexpr int CAM_D0 = -1, CAM_D1 = -1, CAM_D2 = -1, CAM_D3 = -1;
constexpr int CAM_D4 = -1, CAM_D5 = -1, CAM_D6 = -1, CAM_D7 = -1;
constexpr int CAM_VSYNC = -1, CAM_HREF = -1, CAM_PCLK = -1;
