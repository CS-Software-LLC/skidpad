#!/usr/bin/env python3
"""Turns the 2023 laser scan into the scanned track's data file (Hollowmere Park, a made-up name).

Usage: build_track.py CACHE_DIR   (about 700 MB of downloads the first time)
Writes apps/sandbox/src/scanned/track-data.json.
See docs/adr/0048-scanned-track.md and docs/validation/scanned-track.md.

What is measured: layout, width, height, camber, crown, verge heights, and the kerbs'
place, width and height. What is judged by eye: which bright strips are kerbs (KERBS).
"""
import json
import os
import sys

import numpy as np
from scipy.interpolate import CubicSpline
from scipy.ndimage import distance_transform_edt, gaussian_filter, gaussian_filter1d, map_coordinates, median_filter, uniform_filter
from scipy.spatial import cKDTree

import splines
import survey

OUT = os.path.join(os.path.dirname(__file__), "../../apps/sandbox/src/scanned/track-data.json")

# Rough centreline, clockwise from the start line, picked by eye on the scan's brightness
# picture; m from survey.ORIGIN. The classic layout, without the chicanes.
ROUGH = np.array([
    (965, 693), (1050, 660), (1130, 627), (1180, 606), (1205, 580), (1215, 540), (1205, 500), (1180, 465), (1145, 451),
    (1110, 458), (1060, 487), (1020, 510), (990, 518), (960, 510), (935, 490), (923, 460), (924, 420), (924, 385), (905, 350),
    (870, 325), (820, 308), (770, 305), (700, 310), (650, 312), (600, 306), (550, 302), (500, 302), (475, 314), (452, 345),
    (438, 373), (424, 401), (409, 430), (392, 460), (374, 490), (340, 560), (335, 600), (338, 640), (360, 680), (400, 715),
    (430, 745), (480, 800), (520, 832), (560, 848), (600, 845), (650, 825), (700, 802), (780, 770), (860, 737)], float)

ASPHALT_MAX = 33000  # brightness: asphalt reads about 25000, grass 55000, the pale strips 45000
KNOT = 3.0           # m between spline knots along the lap
# The two flight passes agree on undulations longer than about 12 m and not on shorter
# ones, which are under 1 mm RMS: noise, so they are smoothed away.
ROAD_CUTOFF = 12.0   # m
VERGE_CUTOFF = 10.0  # m
START_BEFORE_LINE = 40.0  # m, where the car waits
CAR_HEIGHT = 0.6     # m, the actor's origin above the road 

# Verge columns: distance outside the road edge and half-width of the band averaged, m.
VERGE = [(0.15, 0.12), (0.5, 0.15), (1.0, 0.25), (1.5, 0.25), (2.2, 0.35), (3.5, 0.6), (5.5, 1.0), (8.0, 1.2), (11.0, 1.5), (15.0, 2.0)]
KERB_COLUMNS = 4  # kerbs cover the first four columns, 1.5 m

# Pale strips with clean ends along the road edge, m from the start line. [ESTIMATE that
# these are kerbs: the scan shows a strip, not what it is made of.]
KERBS = {"left": [(322, 376), (448, 528), (656, 702), (802, 840), (1144, 1204), (1622, 1664), (1678, 1735), (1900, 2010)],
         "right": [(228, 322), (392, 448), (778, 802), (940, 984), (1214, 1326), (1560, 1604), (1622, 1658), (1680, 1750), (1908, 1968)]}
# Where the verge is dark because of trees, not asphalt.
SHADE = {"left": [(900, 1240), (1300, 1400), (1740, 1880)], "right": []}

GRID = 5.0       # m, surrounding terrain
MARGIN = 60.0    # m of terrain beyond the track on every side


def pictures(points, cell=0.5):
    """Brightness and height grids of the ground, gaps filled from the nearest cell."""
    shape = (survey.SIZE[::-1] / cell).astype(int) + 1
    k = (points[:, 1] / cell).astype(int) * shape[1] + (points[:, 0] / cell).astype(int)
    count = np.bincount(k, minlength=shape.prod()).reshape(shape).astype(float)
    grids = []
    for v in (points[:, 3], points[:, 2]):
        with np.errstate(all="ignore"):
            grids.append(np.bincount(k, v, minlength=shape.prod()).reshape(shape) / count)
    fill = tuple(distance_transform_edt(count == 0, return_distances=False, return_indices=True))
    return [g[fill] for g in grids], cell


def sample(grid, cell, x, y):
    return map_coordinates(grid, [y / cell - 0.5, x / cell - 0.5], order=1, mode="nearest")


def even(p, spacing=1.0):
    """The closed curve through p, resampled at even arc length. Returns points and length."""
    for _ in range(3):
        q = np.r_[p, p[:1]]
        c = CubicSpline(np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))], q, bc_type="periodic")
        u = np.linspace(0, c.x[-1], 20001)
        arc = np.r_[0, np.cumsum(np.hypot(*np.diff(c(u), axis=0).T))]
        n = int(round(arc[-1] / spacing))
        p = c(np.interp(np.arange(n) * arc[-1] / n, arc, u))
    return p, arc[-1]


def normals(p):
    t = np.roll(p, -1, 0) - np.roll(p, 1, 0)
    t /= np.hypot(*t.T)[:, None]
    return t, np.c_[-t[:, 1], t[:, 0]]  # forward, left


def wrap_median(d, half=41):
    ring = np.r_[d[-half:], d, d[:half]]
    out = np.full(len(d), np.nan)
    for i in range(len(d)):
        w = ring[i:i + 2 * half + 1]
        if np.isfinite(w).sum() > 8:
            out[i] = np.nanmedian(w)
    return out


def bridge(d, sigma):
    n = len(d)
    i = np.where(np.isfinite(d))[0]
    x = np.interp(np.arange(-n, 2 * n), np.r_[i - n, i, i + n], np.tile(d[i], 3))
    return gaussian_filter1d(x, sigma)[n:2 * n]


def find_road(bright, cell):
    """Centreline at 1 m steps and the distance to each edge, from where the brightness jumps."""
    soft = gaussian_filter(bright, 0.7)
    p, length = even(ROUGH)
    reach = np.arange(0, 16, 0.1)
    for turn in range(10):
        _, left = normals(p)
        edges = []
        for sign in (1, -1):
            q = p[:, None] + sign * left[:, None] * reach[None, :, None]
            pale = sample(soft, cell, q[..., 0], q[..., 1])[:, 10:] > ASPHALT_MAX
            d = np.where(pale.any(1), reach[pale.argmax(1) + 10], np.nan)
            d[(d < 2.5) | (d > 11)] = np.nan
            # Drop stations where the paving runs on past the road (pit lane, chicanes).
            limit = [6, 5, 4, 3, 2.5, 2, 1.5, 1.2, 1.2, 1.2][turn]
            d[np.abs(d - wrap_median(d)) > limit] = np.nan
            edges.append(bridge(d, 6))
        if turn == 9:
            return p, length, edges[0], edges[1]
        p = p + left * ((edges[0] - edges[1]) / 2)[:, None]
        p, length = even(gaussian_filter1d(p, 7, axis=0, mode="wrap"))


class Lap:
    """Distance along the lap and sideways (left positive) for points near the road."""

    def __init__(self, p, length, left_edge, right_edge):
        self.p, self.length = p, length
        self.t, self.left = normals(p)
        self.bend = np.sum((np.roll(self.t, -1, 0) - np.roll(self.t, 1, 0)) * self.left, 1) / 2 / (length / len(p))
        self.edges = np.c_[left_edge, right_edge]

    def locate(self, xy):
        _, i = cKDTree(self.p).query(xy, workers=-1)
        v = xy - self.p[i]
        n = (v * self.left[i]).sum(1)
        along = (v * self.t[i]).sum(1) / np.clip(1 - self.bend[i] * n, 0.3, 3)
        return (i * self.length / len(self.p) + along) % self.length, n

    def edge(self, s):
        x = (s / self.length * len(self.p)) % len(self.p)
        i = x.astype(int)
        f = (x - i)[:, None]
        return (self.edges[i] * (1 - f) + self.edges[(i + 1) % len(self.p)] * f).T

    def across(self, s, n):
        a, b = self.edge(s)
        return (2 * n - (a - b)) / (a + b)


def road_points(lap, s, n, z, inset=0.25):
    """Which points are road surface: inside the edges and not a car, bridge or person."""
    a, b = lap.edge(s)
    on = np.where((n < a - inset) & (n > -b + inset))[0]
    cross = splines.crown(lap.across(s[on], n[on]))
    _, r, _ = splines.fit(s[on], z[on], lap.length, int(round(lap.length / 4)), 25.0, cross, passes=10)
    return on[np.abs(r) < 0.12], r[np.abs(r) < 0.12]


def fit_road(lap, s, n, z, cutoff=ROAD_CUTOFF):
    knots = int(round(lap.length / KNOT))
    return splines.fit(s, z, lap.length, knots, cutoff, splines.crown(lap.across(s, n)))


def load(cache):
    """The scan along the lap, passes levelled to each other: everything the fits need."""
    points = survey.ground_2023(cache)
    (bright, height), cell = pictures(points)
    lap = Lap(*find_road(bright, cell))
    near = cKDTree(lap.p[::4]).query(points[:, :2], distance_upper_bound=22, workers=-1)[0] < 22
    points = points[near]
    s, n = lap.locate(points[:, :2])
    z = points[:, 2].copy()
    on, r = road_points(lap, s, n, z)
    for flight in np.unique(points[on, 5]):
        z[points[:, 5] == flight] -= r[points[on, 5] == flight].mean()
    return dict(lap=lap, s=s, n=n, z=z, light=points[:, 3], flight=points[:, 5], on=on, bright=bright, height=height, cell=cell)


def inside(s, ranges):
    return np.any([(s >= a) & (s < b) for a, b in ranges], axis=0) if ranges else np.zeros(len(s), bool)


def fit_verge(d, road, side):
    """Heights above the road edge and ground kind, one column per VERGE entry."""
    lap, knots = d["lap"], len(road)
    a, b = lap.edge(d["s"])
    sign, edge = (1, a) if side == "left" else (-1, b)
    out = sign * d["n"] - edge
    z = d["z"] - splines.evaluate(road, d["s"], lap.length, splines.crown(np.full(len(out), float(sign))))
    heights, kinds = [], []
    cells = (np.arange(knots) + 0.5) * lap.length / knots
    inner = 0.0
    for k, (where, half) in enumerate(VERGE):
        m = np.abs(out - where) < half
        first = np.median(z[m])
        c, _, _ = splines.fit(d["s"][m], z[m], lap.length, knots, VERGE_CUTOFF, scale=0.08, reject=1.5, passes=15,
                              weight=np.where(np.abs(z[m] - first) < 6, 1.0, 0.0))
        heights.append(c)
        # Ground between this column and the one inside it.
        m = (out > inner + 0.05) & (out < where)
        at = (d["s"][m] / lap.length * knots).astype(int) % knots
        order = np.argsort(at)
        groups = np.split(d["light"][m][order], np.searchsorted(at[order], np.arange(1, knots)))
        light = np.array([np.median(g) if len(g) > 3 else 60000 for g in groups])
        paved = median_filter(((light < ASPHALT_MAX) & ~inside(cells, SHADE[side])).astype(int), 3, mode="wrap")
        kerb = inside(cells, KERBS[side]) & (k < KERB_COLUMNS)
        kinds.append(np.where(kerb, 2, np.where(paved, 1, 0)))
        inner = where
    kinds = np.array(kinds).T
    # Paving next to the road has no holes in it: the narrow first strips copy the next.
    for k in (1, 0):
        kinds[:, k] = np.where((kinds[:, k] == 0) & (kinds[:, k + 1] == 1), 1, kinds[:, k])
    # Keep every step between columns drivable (45 degrees at most): a barrier's foot or
    # a bush that the survey left in the ground points is not ground.
    heights = np.array(heights).T
    at = 0.0
    for k, (where, _) in enumerate(VERGE):
        before = heights[:, k - 1] if k else np.zeros(knots)
        rise = where - at
        heights[:, k] = np.clip(heights[:, k], before - rise, before + rise)
        at = where
    return heights, kinds


def terrain(d, to_local, from_local, zero):
    """Heights and ground kind on a square grid in the track's own frame."""
    lap = d["lap"]
    q = to_local(lap.p)
    low = np.floor((q.min(0) - MARGIN) / GRID) * GRID
    nx, ny = (np.ceil((q.max(0) + MARGIN - low) / GRID)).astype(int) + 1
    gx, gy = np.meshgrid(low[0] + np.arange(nx) * GRID, low[1] + np.arange(ny) * GRID)
    xy = from_local(np.c_[gx.ravel(), gy.ravel()])
    z = sample(gaussian_filter(d["height"], 3), d["cell"], *xy.T) - zero
    # Duck under the finer strip along the road, which reaches VERGE[-1] past each edge.
    s, n = lap.locate(xy)
    a, b = lap.edge(s)
    out = np.maximum(n - a, -n - b)
    z -= np.where(out < 11.0, 2.5, np.where(out < VERGE[-1][0], 0.4, 0.0))
    soft = uniform_filter(d["bright"], 9)
    rough = np.sqrt(np.maximum(uniform_filter(d["bright"] ** 2, 9) - soft**2, 0))
    paved = (sample(soft, d["cell"], *xy.T) < ASPHALT_MAX) & (sample(rough, d["cell"], *xy.T) < 5000)
    return low, nx, ny, z.reshape(ny, nx), paved.reshape(ny, nx)


def write(path, d, road, verge):
    lap, knots = d["lap"], len(road)
    s = np.arange(len(lap.p)) * lap.length / len(lap.p)
    line = np.array([splines.fit(s, v, lap.length, knots, 2 * KNOT, reject=1e9, scale=1e9)[0] for v in (*lap.p.T, *lap.edges.T)]).T
    # The track's frame: origin where the car waits, x along the road, y left, z up.
    start = np.array([(lap.length - START_BEFORE_LINE)])
    here = splines.evaluate(line[:, :2], start, lap.length)[0]
    ahead = splines.evaluate(line[:, :2], start + 0.5, lap.length)[0] - here
    heading = ahead / np.hypot(*ahead)
    turn = np.array([[heading[0], heading[1]], [-heading[1], heading[0]]])
    a, b = lap.edge(start)
    zero = splines.evaluate(road, start, lap.length, splines.crown((b - a) / (a + b)))[0] + CAR_HEIGHT
    to_local = lambda p: (p - here) @ turn.T
    from_local = lambda p: p @ turn + here
    line[:, :2] = to_local(line[:, :2])
    road = road.copy()
    road[:, 0] -= zero
    low, nx, ny, z, paved = terrain(d, to_local, from_local, zero)

    def ints(table, scale):
        return np.round(np.asarray(table) * scale).astype(int).ravel().tolist()

    kinds = np.hstack([verge["left"][1], verge["right"][1]])
    # Same numbers and scaling as Contact Patch's generated C++ track data, as JSON. Lengths in m;
    # splines have `knots` periodic knots along the lap.
    out = {
        "source": "State of Connecticut 2023 statewide lidar survey, distributed by NOAA Digital Coast "
                  "(dataset 10296), smoothed and resampled for this project. Not endorsed by the State or by NOAA.",
        "length": round(float(lap.length), 4),
        "knots": int(knots),
        "start": round(float(start[0]), 4),  # where the car waits, along the lap
        "vergeOut": [w for w, _ in VERGE],
        "grid": {"spacing": GRID, "x": round(float(low[0]), 1), "y": round(float(low[1]), 1), "nx": int(nx), "ny": int(ny)},
        "line": ints(line, 1000),  # centreline x, y; distance to the left and right edge; mm
        "road": ints(road, 10000),  # road height: Legendre polynomials 0 to 4 across the width; 0.1 mm
        "verge": ints(np.hstack([verge["left"][0], verge["right"][0]]), 1000),  # above the road edge, left then right, outwards; mm
        "vergeKind": ints(kinds, 1),  # each verge column between two knots: 0 grass, 1 asphalt, 2 kerb
        "terrain": ints(z, 100),  # surrounding terrain height, cm, rows along x
        "terrainPaved": ints(paved, 1),  # 1 where the terrain is asphalt
    }
    with open(path, "w", newline="\n") as f:
        json.dump(out, f, separators=(",", ":"))
        f.write("\n")


def main():
    d = load(sys.argv[1])
    lap = d["lap"]
    on = d["on"]
    road, r, _ = fit_road(lap, d["s"][on], d["n"][on], d["z"][on])
    print(f"lap {lap.length:.1f} m, width {np.percentile(lap.edges.sum(1), [0, 50, 100]).round(1)} m, "
          f"{len(on)} road points, scatter {100 * np.median(np.abs(r)) * 1.48:.1f} cm")
    s = np.arange(0, lap.length)
    mid = splines.evaluate(road, s, lap.length, splines.crown(np.zeros(len(s))))
    camber = splines.evaluate(road, s, lap.length, splines.crown(np.ones(len(s))) - splines.crown(-np.ones(len(s)))) / lap.edge(s).sum(0)
    print(f"height range {np.ptp(mid):.1f} m, grade {100 * np.gradient(mid).min():.1f} to {100 * np.gradient(mid).max():.1f} %, "
          f"camber {100 * camber.min():.1f} to {100 * camber.max():.1f} %")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    write(OUT, d, road, {side: fit_verge(d, road, side) for side in ("left", "right")})
    print("wrote", os.path.normpath(OUT), os.path.getsize(OUT) // 1024, "KB")


if __name__ == "__main__":
    main()
