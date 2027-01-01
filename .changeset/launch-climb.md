---
"@skidpad/core": minor
---

Climbing revs in a start (ADR-0066), off by default. The automatic clutch holds the engine at one speed until the car has caught up, which feels like lag. With `transmission.launchClimb` set, 0.3 for example, the revs rise with the car's speed instead until the clutch locks. Revving freely with the brakes held still works.

physics: none unless `launchClimb` is set; every preset and validation figure is unchanged.
