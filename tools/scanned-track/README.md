# Scanned track tools

Build and check the data of Hollowmere Park, the sandbox's scanned track
(ADR-0048): a real circuit measured from the State of Connecticut's 2023
statewide laser scan (NOAA Digital Coast dataset 10296), under a made-up
name. Ported from Contact Patch's `tools/lime-rock`; only the writer
changed, from a C++ include to JSON.

```sh
pip install numpy scipy "laspy[lazrs]" pyproj
./build_track.py CACHE      # about 700 MB of downloads the first time
./check_surface.py CACHE    # checks 1 to 3 of docs/validation/scanned-track.md
```

`build_track.py` writes `apps/sandbox/src/scanned/track-data.json`. The
committed file was converted number for number from Contact Patch's
generated `LimeRockData.inl` (2026-12-22); the JSON writer has not been
run against the scan yet.
