---
"@skidpad/core": minor
"@skidpad/worker": minor
"@skidpad/rapier": minor
"@skidpad/jolt": minor
---

Change a car while it drives, and follow another one (ADR-0057, ADR-0058). `World.setTire` changes one tire's wear or temperatures without resetting the car, `World.setExtraMass` adds fuel or ballast, and `World.setSlipstream` gives a car close behind another less drag and less downforce, as much as `aero.slipstreamDragLoss` and `aero.slipstreamLiftLoss` allow. New channels: `TireGrip_*` (grip left with wear and heat), `ExtraMass`, `SlipstreamDrag` and `SlipstreamLift`. `RapierVehicle.setExtraMass` and `JoltVehicle.setExtraMass` change the host's body as well.

physics: none unless one of these is called; every preset and validation figure is unchanged.
