---
"@skidpad/core": minor
---

A race launch for cars with an engine (ADR-0064), off by default. With `transmission.launchRpm` set, flooring the pedal from a stop holds the engine at that speed by slipping the clutch until the car has caught up, instead of letting it hang at low revs. With the brakes held as well, the revs wait there for the start. It works in manual and automatic.

physics: none unless `launchRpm` is set; every preset and validation figure is unchanged.
