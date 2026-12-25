# Five road checks per tire: results

ADR-0045, ported from Contact Patch ADR-0022. The numbers are headless, on
the Rust core (`crates/skidpad-core/tests/tire_contact_tests.rs`) and, for
the hands-off check, on Rapier ground in the sandbox's force-feedback
harness (`apps/sandbox/src/ffbLoop.test.ts`). Not driven in Skidpad yet.

The limits are the ones Colin approved for the port on 2026-12-21, before
it was written. Every result matches the port's to the printed digit.

| Check                                                      | Limit                          | Result                                                         |
| ---------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------- |
| Feature off                                                | Bit for bit the same           | Pass, all six presets                                          |
| Flat and evenly sloped ground, five against one: tire load | 0.1 %                          | Pass, no difference                                            |
| First contact, 5 cm kerb at 5 m/s                          | 3 cm of `√(2Rh − h²)`          | Pass, worst 2.3 cm late                                        |
| First contact, 10 cm kerb at 5 m/s                         | 3 cm                           | Pass, worst 2.2 cm late                                        |
| Peak rate of load change, 5 cm kerb                        | Half of one check's            | Pass, worst 0.16 per substep and 0.32 per physics step         |
| Hands-off, released wheel, left wheels over a 5 cm block   | Swing over the last s under 2° | Pass, 0.00° in every run; no force limit or safety check moved |

Kerb checks run at 240 physics steps a second with four substeps, with the
kerb at ten places between two steps. The kart is left out of the kerb
limits: these kerbs are 0.4 and 0.8 of its tire radius, beyond what the
rays are placed for.

## First contact, cm ahead of the hub

| Preset       | 5 cm kerb    | Geometry | 10 cm kerb   | Geometry |
| ------------ | ------------ | -------- | ------------ | -------- |
| Sports car   | 15.7 to 17.3 | 17.5     | 21.7 to 23.3 | 23.7     |
| Hatchback    | 14.8 to 16.4 | 16.6     | 20.2 to 21.9 | 22.4     |
| Crossover EV | 16.2 to 17.6 | 18.3     | 22.8 to 24.2 | 24.9     |
| Open-wheeler | 13.9 to 15.6 | 16.0     | 19.3 to 21.0 | 21.4     |
| Pickup       | 17.1 to 18.7 | 19.4     | 24.5 to 26.1 | 26.5     |

With one check the same kerbs are met 0.2 to 1.6 cm ahead of the hub.

## Hands-off over a kerb

All six presets with five checks, at 30, 60 and 90 km/h, in the G PRO fast
loop, released from straight ahead with the left wheels hitting a 5 cm,
1 m block one second later. The swing over the last second is 0.00° in
every run. The kerb moves the released wheel by up to 18.5° (sports car,
30 km/h; 14.1° with one check) and at most about twice as far as one check
does (kart, 15.1° against 7.6° at 90 km/h). Print the table with
`FFB_REPORT=1`.

## The port's own checks

- Reversing meets the kerb with the rear tires the same way: 15.5 cm
  against 17.7 by geometry.
- The edge's horizontal force equals the rate of the lift to 1e-6, so an
  edge makes no energy.
- A coasting sports car crossing a 5 cm block leaves at 2.22 m/s from
  3 m/s (one check 2.51, flat road 2.51); never faster than on flat road.
- Standing with the left tires' outer edge on a 1 cm ledge, the load acts
  22.4 mm further out and the moments about the car's middle balance
  within 1 %.
- A kerb on the left mirrors the same kerb on the right to 1e-6 in
  steering torque and yaw rate.
- Rough ground (3 cm steps and holes) at 1 to 35 m/s and 30 to 240 physics
  steps a second stays finite and bounded. _Departure:_ the port counted
  the divergence guard's recoveries; the guard lives in the world here, so
  the test checks the state it would catch.

## Tire widths

Each is a real tire of the class, looked up for the port on 2026-12-22.

| Preset       | Front, rear (mm) | Taken from                                                                                                                                                                                                                                                                         |
| ------------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sports car   | 255, 275         | [Nissan Z Performance](https://tiresize.com/tires/Nissan/Z/2023/Performance/), 255/40R19 and 275/35R19                                                                                                                                                                             |
| Hatchback    | 205, 205         | [Corolla Hatchback SE](https://www.iseecars.com/car/2019-toyota-corolla_hatchback-tire-size), 205/55R16                                                                                                                                                                            |
| Crossover EV | 235, 235         | [Ioniq 5](https://www.iseecars.com/car/2026-hyundai-ioniq_5-tire-size), 235/55R19                                                                                                                                                                                                  |
| Open-wheeler | 200, 240         | [Pirelli's Formula 4 slicks](https://www.f4-cez.com/wp-content/uploads/2026/01/Pirelli-Data-Package-F4-CEZ-2026_20054013-DM-WSA-2020_26.pdf) ([rear](https://www.f4-cez.com/wp-content/uploads/2026/01/Pirelli-Data-Package-F4-CEZ-2026_25057513-DM-WSA-2020_26.pdf)), tread width |
| Kart         | 132, 210         | [Mitas kart tires](https://mitas-moto.com/-/media/mitas-moto/leaflets/mitas-go-kart-leaflet-en-2025-1.pdf?rev=-1), 10x4.50-5 and 11x7.10-5                                                                                                                                         |
| Pickup       | 275, 275         | [F-150 XLT 4x4](https://www.iseecars.com/car/2025-ford-f__150-tire-size), 275/65R18                                                                                                                                                                                                |

All but the open-wheeler's are the tire's overall width; the tread is a
little narrower, by an amount these sources do not give.
