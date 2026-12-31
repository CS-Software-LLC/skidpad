---
"@skidpad/input": minor
---

A force-feedback wheel goes easy when the car stands still (ADR-0060), on by default. The WebHID sinks bring the motor's torque down to a fifth at rest and back to all of it by 18 km/h, so a stopped car no longer pushes the wheel and a race start no longer begins with a kick. `standstillForce` sets the share left at rest; 1 turns it off. Column friction and damping stay as they are. `ffbFrameFromTelemetry` now fills in `FfbFrame.speed`, which this needs.

physics: none.
