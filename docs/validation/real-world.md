# Road presets against road tests

2026-12-24. The four road presets against Car and Driver's instrumented
road tests, with the understeer of measured road cars and the FMVSS 126
sine with dwell. Run by `crates/skidpad-core/tests/real_world_tests.rs`
(`cargo test -p skidpad-core --test real_world_tests -- --nocapture`
prints the figures). Headless only; not yet driven on a wheel.

The procedures and limits come from the C++ port of this core (Contact
Patch), where the owner approved the limits on 2026-12-21 before any run
against them. The port matched Skidpad to the printed digits, and the
"before" column here reproduces its "before" column. ADR-0042 records the
preset changes.

## Limits

| Check                                                             | Limit                                                                                                      |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 0–60 mph from rest                                                | ±15 % of the class's tested times, each scaled by its power-to-mass over the preset's, plus 0.25 s rollout |
| 70–0 mph, ABS as shipped                                          | the class's tested range ±5 %                                                                              |
| Skidpad, peak steady lateral acceleration at a held 21 m/s        | the class's tested range ±0.03 g                                                                           |
| Understeer gradient, 40 m circle, 4–12 m/s                        | 2.5–3.5 deg/g (Malibu 3.3, two SUVs 2.6 and 2.8)                                                           |
| ABS and stability control                                         | on as shipped                                                                                              |
| Stability control in a slow steer to 0.5 g at 50, 80 and 108 km/h | no brake torque at all                                                                                     |
| FMVSS 126 sine with dwell                                         | the regulation's own limits                                                                                |

The tested cars, their power, mass and sources are listed at the top of the
test file. The kart and the open-wheeler have no published instrumented
data and are not checked.

## Results

|                                   | Hatchback                 | Sports car                | Crossover EV              | Pickup 4x4                |
| --------------------------------- | ------------------------- | ------------------------- | ------------------------- | ------------------------- |
| Understeer, deg/g (2.5–3.5)       | 1.07 → **2.99**           | 0.72 → **2.98**           | 0.28 → **3.00**           | 0.91 → **2.97**           |
| 70–0 mph as shipped, m            | 53.2 (ABS off) → **55.6** | 42.8 → **48.5**           | 52.3 (ABS off) → **54.7** | 62.1 (ABS off) → **55.9** |
| 70–0 limit, m                     | 53.0–58.6                 | 44.0–53.1                 | 51.8–57.3                 | 48.4–57.6                 |
| Skidpad at 21 m/s, g              | 0.851 → **0.845**         | 0.995 → **0.994**         | 0.926 → **0.853**         | 0.814 → **0.815**         |
| Skidpad limit, g                  | 0.78–0.93                 | 0.90–1.05                 | 0.82–0.88                 | 0.73–0.83                 |
| 0–60 mph from rest, s             | 9.28 → **9.34**           | 4.72 → **4.98**           | 4.82 → **4.83**           | 6.96 → **6.97**           |
| 0–60 limit, s                     | 7.59–10.77                | 3.03–5.59                 | 3.19–4.98                 | 5.53–8.45                 |
| ABS / stability control           | off → **on**              | on                        | off → **on**              | off → **on**              |
| FMVSS 126 as shipped              | fail → **pass**           | pass                      | fail → **pass**           | fail → **pass**           |
| Stability control torque to 0.5 g | 0                         | 32 N·m at 80 km/h → **0** | 0                         | 0                         |

Before: `main` at 5ce7e30. Bold: this change. Every check passes.

## What else moved

From `pnpm validate` (goldens regenerated in the same change):

- **Step steer at 80 km/h**: overshoot 0–4 % → 5–11 %, response time 0.19 s
  for all four. The cars answer the wheel like road cars, with more hand
  wheel for the same lateral acceleration: steering sensitivity in the
  on-centre weave 1.8–3.1 → 1.2–1.5 g per 100° of hand wheel.
- **Double lane change** (ISO 3888-1) passing speed: hatchback 100 km/h
  (unchanged), sports car 110 → 90, crossover 90 → 100, pickup 90 → 80.
- **Braking on other surfaces** is longer with the lower braking grip: the
  hatchback's locked stop on wet asphalt 63 → 72 m. The surface grips are
  shares of the dry grip and were not refitted here.
- **On-centre feel**: compliance steer softens the centre (hand-wheel torque
  per degree in the weave: hatchback 0.29 → 0.17 N·m/deg). The hatchback's
  on-centre power assist goes from 0.75 to 0.5, giving 0.21, so a released
  rim at 100 km/h comes back within 1.5° (the hands-off harness's limit).
  The others keep theirs at 0.19 N·m/deg; every preset still settles in the
  harness, in the 60 Hz G PRO loop and in the fast loop.
