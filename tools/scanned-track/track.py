"""Reads a track file: which scan the track is in, and what was judged by eye on its picture.

source      credit line the data asks for
tiles       scan tiles, paths in NOAA Digital Coast's public bucket
check       name of an older USGS 3DEP survey of the same place, only to check the result
origin      m, UTM zone 18N: the corner that every coordinate below counts from
size        m east and north of it to keep
asphaltMax  brightness under which ground is asphalt
line        rough centreline in driving direction, from the start line
kerbs       left, right: stretches with a kerb, m from the start line
shade       left, right: stretches whose verge is dark because of trees, not asphalt
narrowVerge true where parts of the lap run close to each other or bends are tight: the verge
            then stops short of the next piece of road
roadCutoff  m, optional: bumps in the road shorter than this are smoothed away as noise. More than
            the default only where a noisier scan fails check 3 with it
roadStrips  optional: mesh strips across the road, where a wide road fails check 4 with 32
"""
import json

import numpy as np

# The two flight passes over Hollowmere Park agree on undulations longer than about 12 m and
# not on shorter ones, which are under 1 mm RMS: noise.
ROAD_CUTOFF = 12.0


class Track:
    def __init__(self, path):
        with open(path) as f:
            t = json.load(f)
        self.source, self.tiles, self.check = t["source"], t["tiles"], t["check"]
        self.origin, self.size = np.array(t["origin"], float), np.array(t["size"], float)
        self.asphalt_max = t["asphaltMax"]
        self.line = np.array(t["line"], float)
        self.kerbs, self.shade = t["kerbs"], t["shade"]
        self.narrow_verge = t.get("narrowVerge", False)
        self.road_strips = t.get("roadStrips")
        self.road_cutoff = float(t.get("roadCutoff", ROAD_CUTOFF))
