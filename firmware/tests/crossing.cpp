#include "../esp32-s3/Crossing.h"
#include <cassert>

int main() {
  DirectionTracker tracker;
  assert(tracker.observe(Zone::A, 0) == Crossing::None); // arranque dentro de zona
  assert(tracker.observe(Zone::Outside, 1) == Crossing::None);
  assert(tracker.observe(Zone::A, 100) == Crossing::None);
  assert(tracker.observe(Zone::B, 200) == Crossing::None);
  assert(tracker.observe(Zone::Outside, 300) == Crossing::Entry);
  assert(tracker.observe(Zone::Outside, 310) == Crossing::None);
  tracker.observe(Zone::B, 400);
  tracker.observe(Zone::A, 500);
  assert(tracker.observe(Zone::Outside, 600) == Crossing::Exit);
  tracker.observe(Zone::A, 700);
  tracker.observe(Zone::B, 800);
  tracker.observe(Zone::A, 900);
  assert(tracker.observe(Zone::Outside, 1000) == Crossing::None);
  tracker.observe(Zone::A, 1100);
  tracker.observe(Zone::Uncertain, 1200);
  tracker.observe(Zone::B, 1300);
  assert(tracker.observe(Zone::Outside, 1400) == Crossing::None);
  tracker.observe(Zone::A, 1500);
  tracker.observe(Zone::B, 1600);
  assert(tracker.observe(Zone::Outside, 4100) == Crossing::None);
}
