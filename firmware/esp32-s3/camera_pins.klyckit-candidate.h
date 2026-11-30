#pragma once

// Perfil de diagnóstico inferido de la PCB fotografiada y del mapa MB0184.
// Activarlo copiando a camera_pins.h es una selección explícita para la prueba.
// La captura de un fotograma en la placa KLYCKIT está pendiente.
#define SMARTACCESS_PINOUT_VERIFIED 1
constexpr int CAM_PWDN = -1, CAM_RESET = -1;
constexpr int CAM_XCLK = 15, CAM_SIOD = 4, CAM_SIOC = 5;
constexpr int CAM_D0 = 11, CAM_D1 = 9, CAM_D2 = 8, CAM_D3 = 10;
constexpr int CAM_D4 = 12, CAM_D5 = 18, CAM_D6 = 17, CAM_D7 = 16;
constexpr int CAM_VSYNC = 6, CAM_HREF = 7, CAM_PCLK = 13;
