# ADR-0048: A scanned track in the sandbox, under a made-up name

- Status: Proposed
- Date: 2026-12-25
- Ported from Contact Patch ADR-0025 (Colin's own C++ port of this
  engine). Checked headless and in a headless browser; not yet driven on
  the wheel.

## Context

The sandbox's circuit is made up. Comparing the cars with real laps needs a
real track, measured, with nothing taken from another game. Contact Patch
built one from a public laser scan and Colin drove it on the wheel there.
The circuit's name is a trademark.

## Decision

- **The same data.** Contact Patch's track came from the State of
  Connecticut's 2023 statewide laser scan (NOAA Digital Coast dataset
  10296; no access constraints and no named license, the data credits its
  source). Its generated splines (centreline, edges, road height across the
  width, verge heights, kerb and grass labels, surrounding terrain) are
  carried over number for number as `apps/sandbox/src/scanned/track-data.json`.
  Contact Patch's ADR-0025 says what was measured and what estimated; bumps
  shorter than about 12 m are smoothed away as scan noise.
- **A made-up name: Dunning Hill Park.** The real name, its corner names and
  its logo appear nowhere. The data credit names the survey, as NOAA asks.
- **Sandbox only.** It is a map in `apps/sandbox`, like Contact Patch kept it
  in its demo project and out of the plugin, so no published package
  carries it. The data loads only when the map is picked (87 KB gzipped).
- **The sandbox's circuit machinery.** `buildScannedCircuit` evaluates the
  splines as Contact Patch does (1 m rows, 32 strips across the road, a 5 m
  terrain grid) and returns the same `CircuitGeometry` the made-up circuit
  does, so the Rapier colliders, lap timer, sectors, ghost and reset work
  unchanged. Paint is drawn, not collided with. No barriers, as in Contact
  Patch: a car that leaves keeps going.
- **The tools come too.** `tools/scanned-track` is Contact Patch's Python,
  writing JSON instead of C++. Since 2026-12-29 a small file per circuit
  says where it is and what was judged by eye, so they build other circuits
  too. Parts of a circuit that run close to each other squeeze the outer
  verge between them (`vergeReach`); Dunning Hill Park has none.

## Consequences

- Contact Patch's checks pass here with its limits and the same numbers
  (docs/validation/scanned-track.md): mesh within 1.96 mm of the fitted
  road, terrain at least 0.41 m under the strip, only asphalt within reach
  of the road, and the sports car round a lap under Rapier with five road
  checks, no resets and never off the asphalt.
- Not ported: Contact Patch's own lap timer with slowest speed per corner,
  its fine bumps (Skidpad has road texture, ADR-0036), and its Unreal
  collision fingerprint.
- Lap times here are not comparable with Contact Patch's or a game's until
  Colin drives it on the wheel.
