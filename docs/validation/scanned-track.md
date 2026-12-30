# Scanned track (Dunning Hill Park): checks

The sandbox's scanned track is a real circuit, measured from the State of
Connecticut's 2023 laser scan, under a made-up name (ADR-0048). Its data is
Contact Patch's, and so are these limits, written there on 2026-12-22
before the surface or its mesh existed. They do not move to make a run pass.

## Limits

| #   | Check                                                                                                                  | Limit                                                                                |
| --- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1   | Road height against the separate 2016 scan, after removing one constant offset                                         | RMS at most 3 cm, 99 % of points within 8 cm; the offset itself at most 10 cm        |
| 2   | Surfaces fitted separately to each of the two 2023 flight passes, where both cover the road, after one constant offset | RMS difference at most 1 cm                                                          |
| 3   | Fake bumps: a perfectly smooth road given the scan's own noise, through the same steps                                 | bumps shorter than 20 m at most 1 mm RMS and 4 mm peak in both wheel paths           |
| 4   | Drivable mesh against the fitted surface, on the road                                                                  | within 2 mm                                                                          |
| 5   | Surrounding terrain never pokes through the road, kerbs or first 8 m of verge                                          | no point                                                                             |
| 6   | Sports car driven round headless, cornering at 0.6 g                                                                   | a lap, no solver resets, never off the asphalt, every wheel on the ground throughout |

## Results

Checks 1 to 3 are on the scan, run in Contact Patch on 2026-12-22 with the
same tools (`tools/scanned-track`): offset 3.7 cm, RMS 1.6 cm, 99 % within
4.8 cm; 7.1 mm between passes; fake bumps 0.84 and 0.72 mm RMS, 2.7 and
2.3 mm peak. All pass. The data has not changed since: on 2026-12-29 the
tools here rebuilt it from the scan byte for byte.

Checks 4 to 6, here, 2026-12-25 (headless, `apps/sandbox/src/scanned/geometry.test.ts`):

| #   | Result                                                                                                                                                                                                                             |      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 4   | worst gap 1.96 mm (Contact Patch: 1.96 mm)                                                                                                                                                                                         | pass |
| 5   | terrain at least 0.41 m below the road, kerbs and first 8 m of verge (0.41 m); no holes, folds or steep faces in the strip                                                                                                         | pass |
| 6   | sports car under the Rapier host at 240 Hz, five road checks: 100.4 s from a standing start 40 m before the line, peak 0.87 g, no resets, no wheel off the ground or the asphalt, the car's middle at least 2.0 m inside the edges | pass |

Also checked: every mesh is manifold and faces up, nothing but asphalt is
within 1 m of the road surface, and the kerbs (1,025 m of road edge) and
grass are where Contact Patch found them. The map loads and draws in the
sandbox in headless Chromium; it has not been driven on the wheel here.

Check 6's driver is cautious and follows the centreline, planned at 0.6 g;
its time says nothing about the car's pace.
