#pragma once
#include <stdint.h>

enum class Zone { Outside, A, B, Uncertain };
enum class Crossing { None, Entry, Exit };

// Una observación corresponde a una única trayectoria. Se confirma al salir
// de ambas zonas por el lado opuesto. Una trayectoria perdida se invalida.
class DirectionTracker {
 public:
  Crossing observe(Zone zone, uint32_t now) {
    if (zone == Zone::Uncertain || (first_ != Zone::Outside && now - started_ > 2500)) {
      first_ = Zone::Outside;
      blocked_ = true;
    }
    if (zone == Zone::Outside) {
      Crossing result = Crossing::None;
      if (!blocked_ && first_ != Zone::Outside && last_ != first_) {
        result = first_ == Zone::A ? Crossing::Entry : Crossing::Exit;
      }
      first_ = Zone::Outside;
      blocked_ = false;
      return result;
    }
    if (blocked_) return Crossing::None;
    if (first_ == Zone::Outside) {
      first_ = zone;
      started_ = now;
    }
    last_ = zone;
    return Crossing::None;
  }

 private:
  Zone first_ = Zone::Outside;
  Zone last_ = Zone::Outside;
  uint32_t started_ = 0;
  bool blocked_ = true;
};
