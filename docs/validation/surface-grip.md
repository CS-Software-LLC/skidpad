# Grip by surface: results

2026-12-24. Headless, on the Rust core, with the sports car preset. Tests:
`crates/skidpad-core/tests/surface_grip_tests.rs`; run with
`cargo test -p skidpad-core --release --test surface_grip_tests -- --nocapture`
to print the numbers. The limits are the ones the owner approved for the
C++ port (Contact Patch ADR-0023) on 2026-12-21, before any code. ADR-0043
records the design. Not yet driven on a wheel in Skidpad.

| Check                                          | Limit                                                    | Result                             |
| ---------------------------------------------- | -------------------------------------------------------- | ---------------------------------- |
| Unlabelled ground and ids past the table       | Bit for bit the same                                     | Pass, all six presets              |
| Wet asphalt from 100 km/h, ABS, against dry    | 5 to 15 % longer                                         | Pass, 11.5 %                       |
| Wet asphalt from 100 km/h, locked, against dry | 17 to 27 % longer                                        | Pass, 21.6 %                       |
| Wet asphalt, ABS against locked                | 8 to 20 % shorter                                        | Pass, 15.8 %                       |
| Dry grass from 40 km/h, locked                 | 0.34 to 0.40 g                                           | Pass, 0.373 g                      |
| Wet grass from 40 km/h, locked                 | 0.19 to 0.26 g                                           | Pass, 0.225 g                      |
| Grass, ABS against locked                      | Within 10 %                                              | Pass, 2.2 % shorter dry, 0.5 % wet |
| Loose gravel from 40 km/h, ABS against locked  | 17 to 37 % longer                                        | Pass, 26.9 %                       |
| Steady cornering at 40 km/h, snow              | 0.25 to 0.40 g                                           | Pass, 0.332 g                      |
| Steady cornering at 40 km/h, ice               | 0.10 to 0.20 g                                           | Pass, 0.187 g                      |
| Left wheels on ice, ABS from 50 km/h           | Held with at most 120° of hand wheel in 2 s, 240° in all | Pass, 10.9° of yaw, 7 cm of drift  |
| Parked across a 10 % gravel slope, 60 s        | Under 1 cm                                               | Pass, under 0.1 mm                 |

These match the port's results to the printed digit, as expected: the port
was a bit-for-bit copy of this core, and the presets now match it
(ADR-0042).

The stops on wet asphalt, grass and gravel were fitted, in the port, to the
same tests their limits come from, so they show the table works, not that
it predicts. Cornering on snow and ice and the half-ice stop were not
fitted.

Not checked here: the port's crossing onto grass strip by strip (Skidpad
has one road check per tire), and its hands-off steering release on every
surface, which had four accepted misses on ice and wet grass where the car
itself slides.

## Braking on the reference table

From `pnpm validate` (100–0 km/h, locked / ABS, m):

| Vehicle    | Wet asphalt               | Gravel                    | Snow                          | Ice                           |
| ---------- | ------------------------- | ------------------------- | ----------------------------- | ----------------------------- |
| Hatchback  | 72.0 / 66.4 → 59.3 / 49.5 | 74.7 / 69.3 → 58.6 / 80.8 | 128.7 / 123.0 → 124.6 / 122.4 | 340.6 / 339.6 → 252.2 / 251.7 |
| Sports car | 62.5 / 57.8 → 50.9 / 42.8 | 65.2 / 60.6 → 54.3 / 72.3 | 114.6 / 109.3 → 110.9 / 108.7 | 305.0 / 304.0 → 223.8 / 223.6 |
| Pickup     | 73.3 / 67.2 → 60.4 / 49.3 | 76.0 / 70.1 → 58.9 / 82.4 | 130.8 / 124.2 → 126.9 / 124.1 | 346.6 / 345.8 → 257.6 / 257.3 |
| Crossover  | 71.7 / 66.0 → 58.6 / 48.5 | 74.5 / 68.9 → 58.3 / 81.4 | 130.0 / 125.6 → 125.8 / 123.9 | 353.7 / 353.2 → 259.2 / 259.0 |
