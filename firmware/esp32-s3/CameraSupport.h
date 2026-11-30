#pragma once

#if SMARTACCESS_CAMERA
#include "esp_camera.h"
#if !__has_include("camera_pins.h")
#error "Crea camera_pins.h tras comprobar el esquema de tu revisión de placa."
#endif
#include "camera_pins.h"
static_assert(SMARTACCESS_PINOUT_VERIFIED == 1, "Confirma el pinout en camera_pins.h.");
static_assert(CAM_XCLK >= 0 && CAM_SIOD >= 0 && CAM_SIOC >= 0 &&
              CAM_D0 >= 0 && CAM_D1 >= 0 && CAM_D2 >= 0 && CAM_D3 >= 0 &&
              CAM_D4 >= 0 && CAM_D5 >= 0 && CAM_D6 >= 0 && CAM_D7 >= 0 &&
              CAM_VSYNC >= 0 && CAM_HREF >= 0 && CAM_PCLK >= 0, "Completa los GPIO obligatorios.");

inline bool initializeCamera() {
  camera_config_t c = {};
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer = LEDC_TIMER_0;
  c.pin_pwdn = CAM_PWDN;
  c.pin_reset = CAM_RESET;
  c.pin_xclk = CAM_XCLK;
  c.pin_sccb_sda = CAM_SIOD;
  c.pin_sccb_scl = CAM_SIOC;
  c.pin_d0 = CAM_D0; c.pin_d1 = CAM_D1; c.pin_d2 = CAM_D2; c.pin_d3 = CAM_D3;
  c.pin_d4 = CAM_D4; c.pin_d5 = CAM_D5; c.pin_d6 = CAM_D6; c.pin_d7 = CAM_D7;
  c.pin_vsync = CAM_VSYNC;
  c.pin_href = CAM_HREF;
  c.pin_pclk = CAM_PCLK;
  c.xclk_freq_hz = 20000000;
  c.pixel_format = PIXFORMAT_GRAYSCALE;
  c.frame_size = FRAMESIZE_QQVGA;
  c.fb_count = 1;
  c.fb_location = psramFound() ? CAMERA_FB_IN_PSRAM : CAMERA_FB_IN_DRAM;
  c.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  const esp_err_t error = esp_camera_init(&c);
  if (error != ESP_OK) {
    Serial.printf("Error al iniciar cámara: 0x%x\n", unsigned(error));
    return false;
  }
  const sensor_t* sensor = esp_camera_sensor_get();
  if (!sensor || sensor->id.PID != OV3660_PID) {
    Serial.println("La cámara detectada no corresponde a OV3660.");
    esp_camera_deinit();
    return false;
  }
  Serial.println("Sensor OV3660 identificado.");
  return true;
}
#endif
