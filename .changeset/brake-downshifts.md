---
"@skidpad/core": minor
---

The automatic can shift down earlier on the brakes (ADR-0061), off by default. With `transmission.brakeDownAt` set and the brake on, it shifts down as soon as the next lower gear stays below this fraction of redline, whatever the step between the two gears. A racing car has the right gear before it turns in.

physics: none unless `brakeDownAt` is set; every preset and validation figure is unchanged.
