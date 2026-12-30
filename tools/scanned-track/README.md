# Scanned track tools

Turn a public laser scan of a circuit into a track's data file, and check it.
`hollowmere.json` describes Dunning Hill Park, the sandbox's scanned track
(ADR-0048): a real circuit measured from the State of Connecticut's 2023
statewide laser scan (NOAA Digital Coast dataset 10296), under a made-up
name. Ported from Contact Patch's track tools.

```sh
pip install numpy scipy "laspy[lazrs]" pyproj requests
./build_track.py hollowmere.json CACHE ../../apps/sandbox/src/scanned/track-data.json
./check_surface.py hollowmere.json CACHE   # checks 1 to 3 of docs/validation/scanned-track.md
```

The first run downloads about 700 MB into `CACHE`. Rebuilding Dunning Hill Park
gives the committed file byte for byte (checked 2026-12-29).

## Another circuit

Write a track file; `track.py` lists its fields. Pick the scan tiles and a
rough centreline by eye from a picture of the scan's brightness, build once,
then add the kerbs, and the stretches where tree shadow passes for asphalt.
Give each circuit a cache folder of its own.

- `narrowVerge` is for a circuit whose parts run close to each other. The
  verge then stops half way to the next piece of road, and the data file gets
  a `vergeReach` table, which `geometry.ts` follows.
- `roadCutoff` smooths the road more than the usual 12 m. It is for a scan
  whose noise fails check 3 at 12 m, and `roadStrips` cuts a wide road finer
  where its mesh fails check 4. The limits of the checks never move.
- `landPaved` is for a circuit in woods, whose ground is as dark as asphalt in
  the scan: only inside these outlines can the land around the track be paved.
- `decks` marks the bridges that carry the road. Scans do not call a bridge
  ground, so without it the road has a hole there.
- `edges` traces the road's edge by hand where the paving runs on past it, such
  as a pit lane or a paved run-off. The brightness cannot tell those apart.
- `bendShare` gives the inside of a very tight hairpin more verge than the usual
  65 % of the way to the bend's centre, where the lap is otherwise too tight.

A circuit outside Connecticut gives its scan's projection as `crs` and its
tiles as full `https://` addresses, with metres for units and ground points
marked as class 2. Of cloud-optimized tiles (`.copc.laz`) only the part over
the track is downloaded. Plain LAZ tiles are downloaded whole, which can be
hundreds of MB each; a broken download goes on where it stopped.

Without `check`, an older second scan, check 1 is left out, so nothing
independent confirms the heights: say so where you publish the track.

Where parts of the lap run close to each other at different heights, the land
is lowered wherever it would show through the lower one.
