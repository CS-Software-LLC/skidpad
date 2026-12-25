# Tire temperature and pressure: checks

2026-12-24. Headless, on the Rust core. Tests:
`crates/skidpad-core/tests/tire_thermal_tests.rs`; run with
`cargo test -p skidpad-core --release --test tire_thermal_tests -- --nocapture`
to print the numbers. ADR-0044 records the design.

The limits were written before the model was built, for the C++ port of
this core (Contact Patch ADR-0021), and the owner approved them on
2026-12-21. They are not to be moved to make a run pass; a miss is recorded
as a miss. The owner drove the port with it on and approved it on by
default for the four road presets. Not yet driven in Skidpad.

## Limits

| Check                                          | Limit                                                                                   |
| ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| Feature off                                    | Bit for bit the same as before                                                          |
| Heat in, heat out and heat stored              | Balance within 0.1 %                                                                    |
| Warm-up curve (fitted)                         | Air and tread within 3 °C at every point                                                |
| 10 other radial tires, settled air temperature | Average within 4 °C, each within 8 °C                                                   |
| The same tires, settled pressure               | Each within 1.5 psi                                                                     |
| Warm car, feature on                           | 0–60, 70–0, skidpad and understeer inside their existing limits (`real_world_tests.rs`) |

## Data

- **Fitted to:** the warm-up average of 12 radials, 50 mph, 100 % of T&RA
  rated load, 24 psi cold, flat roadway. Schuring, Calspan for US DOT
  (PB-251932, <https://rosap.ntl.bts.gov/view/dot/11691>), Figures 20
  (rolling resistance), 21 (contained air) and 22 (tread surface), read by
  eye to about 0.7 °C. Average room temperature 25.5 °C and roadway 22 °C,
  from Figure 17.
- **Held back:** the 10 radials in Table 3 of DOT-TSC-NHTSA-80-13
  (<https://rosap.ntl.bts.gov/view/dot/10389>), settled at 50 mph, 80 % of
  rated load, 24 psi cold, capped. Nothing is fitted to them. Heat in is
  each tire's own measured rolling resistance times speed; rated load is the
  test load over 0.8; the room and roadway are taken as the first report's
  averages, which the second does not state.

## Results

| Check                                                          | Result                                                                                                    |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Feature off                                                    | Pass, all six presets: every thermal setting changed with the feature off changes nothing                 |
| Heat balance                                                   | Pass at 100 and 1000 Hz substeps                                                                          |
| A locked stop turns the car's kinetic energy into sliding heat | Pass, 426.9 kJ against 431.2 kJ (limit 2 %)                                                               |
| Warm-up curve (fitted)                                         | Pass. Largest error 1.0 °C air, 1.4 °C tread                                                              |
| Other tires, air temperature                                   | **Miss**, as in the port: average +7.3 °C against 4 °C; four of ten tires over 8 °C, the worst by 10.7 °C |
| Other tires, pressure                                          | Pass. Largest error 0.9 psi                                                                               |
| Warm car, feature on                                           | Pass, all four road presets                                                                               |
| A snapshot restores the temperatures                           | Pass, bit for bit after 7 s more driving                                                                  |

These match the port's results to the printed digit.

### The held-back tires

| Tire       | Air, model | Air, measured | Pressure, model | Pressure, measured |
| ---------- | ---------- | ------------- | --------------- | ------------------ |
| 4 BR78-13  | 55.5 °C \* | 45.4 °C       | 27.9 psi        | 27.7 psi           |
| 9 BR78-13  | 52.4 \*    | 42.9          | 27.5            | 26.6               |
| 2 CR78-14  | 55.5 \*    | 45.9          | 27.9            | 27.8               |
| 3 CR78-14  | 50.0 \*    | 39.3          | 27.2            | 26.8               |
| 5 FR78-14  | 49.6       | 43.3          | 27.1            | 27.1               |
| 8 FR78-14  | 50.3       | 44.9          | 27.2            | 27.0               |
| 11 FR78-15 | 47.5       | 40.8          | 26.8            | 27.0               |
| 12 FR78-15 | 48.5       | 42.6          | 27.0            | 27.0               |
| 6 HR78-15  | 46.9       | 42.3          | 26.8            | 27.1               |
| 7 HR78-15  | 44.4       | 40.2          | 26.5            | 26.7               |

`*` misses the limit. Every tire reads too hot. The test lists these misses
as known and fails if any of them changes, so an improvement has to be
recorded too.

**Likely cause, found afterwards in the port and not proven: a cooler room
than assumed.** By the gas law, the measured pressures and air temperatures
mean the tires were filled at about 19.5 °C on average. With a 20 °C room
and a 16.5 °C roadway the average error would be 1.8 °C and every tire
inside its limit. That was worked out from the held-back data, so it does
not count as a pass. The smallest tires would still read 4 to 5 °C hot, so
heat loss probably does not grow quite in proportion to rated load.

## What isn't checked

No measured data stands behind the shape of grip against temperature, the
split of cooling between road, tread air and sidewall air, or how cooling
changes with speed. The warm-up test ran at one speed, and it fits about
equally well with very different splits. The fitted carcass heat capacity is
more than the rubber alone would give, so it stands in for the wheel too.
