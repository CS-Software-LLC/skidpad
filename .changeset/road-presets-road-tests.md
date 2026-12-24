---
"@skidpad/core": minor
"@skidpad/presets": minor
---

- core: `assists.stabilityControl.understeerGradientDeg` (deg/g, 0–10, default 0). The controller's target yaw rate follows `v·tan δ / (L + K·v²)`, so it no longer brakes an understeering car in an ordinary corner. 0 keeps the neutral-steer reference. ADR-0042.
- core: the validation runner's linear understeer theory includes compliance steer, so the weave and step steer size their inputs correctly on compliant cars.
- physics: the four road presets understeer at 3.0 deg/g with compliance steer, ship ABS and stability control on, and match Car and Driver's 0–60 mph, 70–0 mph and skidpad figures (docs/validation/real-world.md). Braking grip is refitted with ABS on (hatchback 0.97, sports 0.92, crossover 1.02), the crossover's grip is 0.91, and the hatchback's on-centre power assist is 0.5. The kart's inside rear lifts in corners (jacking 0.02, kingpin 10°). ADR-0042.
