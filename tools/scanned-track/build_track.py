#!/usr/bin/env python3
"""Turns a laser scan into a scanned track's data file.

Usage: build_track.py TRACK.json CACHE_DIR OUT.json   (about 700 MB of downloads the first time)
TRACK.json says where the track is and what was judged by eye: see track.py.
See docs/adr/0048-scanned-track.md and docs/validation/scanned-track.md.

What is measured: layout, width, height, camber, crown, verge heights, and the kerbs'
place, width and height. What is judged by eye: which bright strips are kerbs.
"""
import json
import os
import sys

import numpy as np
from scipy.interpolate import CubicSpline
from scipy.ndimage import distance_transform_edt, gaussian_filter, gaussian_filter1d, map_coordinates, median_filter, minimum_filter1d, uniform_filter
from scipy.spatial import cKDTree

import splines
import survey
from track import Track

KNOT = 3.0           # m between spline knots along the lap
VERGE_CUTOFF = 10.0  # m
START_BEFORE_LINE = 40.0  # m, where the car waits
CAR_HEIGHT = 0.6     # m, the actor's origin above the road 

# Verge columns: distance outside the road edge and half-width of the band averaged, m.
VERGE = [(0.15, 0.12), (0.5, 0.15), (1.0, 0.25), (1.5, 0.25), (2.2, 0.35), (3.5, 0.6), (5.5, 1.0), (8.0, 1.2), (11.0, 1.5), (15.0, 2.0)]
KERB_COLUMNS = 4  # kerbs cover the first four columns, 1.5 m
FIXED = 4         # columns up to this one, 2.2 m, never move; the ones outside it squeeze in where the verge is narrow

GRID = 5.0       # m, surrounding terrain
MARGIN = 60.0    # m of terrain beyond the track on every side


def pictures(track, points, cell=0.5):
    """Brightness and height grids of the ground, gaps filled from the nearest cell."""
    shape = (track.size[::-1] / cell).astype(int) + 1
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


def crossing(p, out, lines, far=16.0):
    """How far from each p along its unit vector `out` the nearest of some lines lies, m; NaN where none does."""
    d = np.full(len(p), np.nan)
    for line in lines:
        a = np.array(line, float)
        for a, b in zip(a[:-1], a[1:]):
            along = b - a
            det = out[:, 1] * along[0] - out[:, 0] * along[1]
            with np.errstate(all="ignore"):
                t = ((a[1] - p[:, 1]) * along[0] - (a[0] - p[:, 0]) * along[1]) / det
                u = ((a[1] - p[:, 1]) * out[:, 0] - (a[0] - p[:, 0]) * out[:, 1]) / det
            d = np.fmin(d, np.where((t > 0) & (t < far) & (u >= 0) & (u <= 1), t, np.nan))
    return d


def find_road(track, bright, cell):
    """Centreline at 1 m steps and the distance to each edge, from where the brightness jumps.

    Where the track file traces an edge by hand, that is the edge."""
    soft = gaussian_filter(bright, 0.7)
    p, length = even(track.line)
    reach = np.arange(0, 16, 0.1)
    for turn in range(10):
        _, left = normals(p)
        edges = []
        for sign in (1, -1):
            q = p[:, None] + sign * left[:, None] * reach[None, :, None]
            pale = sample(soft, cell, q[..., 0], q[..., 1])[:, 10:] > track.asphalt_max
            d = np.where(pale.any(1), reach[pale.argmax(1) + 10], np.nan)
            d[(d < 2.5) | (d > 11)] = np.nan
            # Drop stations where the paving runs on past the road (pit lane, chicanes).
            limit = [6, 5, 4, 3, 2.5, 2, 1.5, 1.2, 1.2, 1.2][turn]
            d[np.abs(d - wrap_median(d)) > limit] = np.nan
            drawn = crossing(p, sign * left, track.edges["left" if sign == 1 else "right"])
            traced = np.isfinite(drawn)
            edge = bridge(np.where(traced, drawn, d), 6)
            if traced.any():
                # A traced edge needs no smoothing against noise, and in a tight corner it would cut the corner.
                share = gaussian_filter1d(traced.astype(float), 3, mode="wrap")
                edge = share * bridge(np.where(traced, drawn, d), 1.5) + (1 - share) * edge
            edges.append(edge)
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


def fit_road(lap, s, n, z, cutoff):
    knots = int(round(lap.length / KNOT))
    return splines.fit(s, z, lap.length, knots, cutoff, splines.crown(lap.across(s, n)))


def load(track, cache):
    """The scan along the lap, passes levelled to each other: everything the fits need."""
    points = survey.ground(track, cache)
    (bright, height), cell = pictures(track, points)
    lap = Lap(*find_road(track, bright, cell))
    near = cKDTree(lap.p[::4]).query(points[:, :2], distance_upper_bound=22, workers=-1)[0] < 22
    points = points[near]
    s, n = lap.locate(points[:, :2])
    z = points[:, 2].copy()
    on, r = road_points(lap, s, n, z)
    for flight in np.unique(points[on, 5]):
        z[points[:, 5] == flight] -= r[points[on, 5] == flight].mean()
    return dict(track=track, reach=verge_reach(track, lap), lap=lap, s=s, n=n, z=z, light=points[:, 3], flight=points[:, 5], on=on, bright=bright, height=height, cell=cell)


def inside(s, ranges):
    return np.any([(s >= a) & (s < b) for a, b in ranges], axis=0) if ranges else np.zeros(len(s), bool)


def verge_reach(track, lap):
    """How far past each road edge the verge may go, m, per knot: left, right.

    All the way, unless the track file has `narrowVerge`: then it stops half way to another part of
    the lap, and before it folds over itself inside a tight bend."""
    knots, full = int(round(lap.length / KNOT)), VERGE[-1][0]
    if not track.narrow_verge:
        return np.full((knots, 2), full)
    count, spacing = len(lap.p), lap.length / len(lap.p)
    index = np.arange(count)
    tries = np.arange(0, full + 0.5, 0.25)
    reach = np.empty((count, 2))
    for side, sign in enumerate((1, -1)):
        edge = lap.edges[:, side]
        reach[:, side] = np.minimum(full, track.bend_share / np.clip(sign * lap.bend, 1e-9, None) - edge)
        for i in index:
            # Distance past the edges of the parts of the lap more than 40 m from here.
            other = np.abs((index - i + count / 2) % count - count / 2) * spacing > 40
            v = (lap.p[i] + sign * lap.left[i] * (edge[i] + tries)[:, None])[:, None] - lap.p[other]
            on_left = (v * lap.left[other]).sum(2) > 0
            out = np.hypot(v[..., 0], v[..., 1]) - np.where(on_left, lap.edges[other, 0], lap.edges[other, 1])
            shared = np.where(out.min(1) < tries + 0.25)[0]
            if len(shared):
                reach[i, side] = min(reach[i, side], tries[shared[0]] - 0.25)
    # The smooth curve through the knots stays under the limit: it only sees minima from nearby.
    low = minimum_filter1d(reach, 2 * int(21 / spacing) + 1, axis=0, mode="wrap")
    soft = gaussian_filter1d(low, 5 / spacing, axis=0, mode="wrap", truncate=3)
    if soft.min() < VERGE[FIXED][0] + 1:
        raise SystemExit(f"two parts of the lap are too close for a verge: {soft.min():.1f} m")
    return soft[(np.arange(knots) * count / knots).round().astype(int) % count]


def squeeze(where, reach):
    """Where a verge column is when the verge reaches only so far."""
    fixed, full = VERGE[FIXED][0], VERGE[-1][0]
    return where if where <= fixed else fixed + (where - fixed) * (reach - fixed) / (full - fixed)


def fit_verge(d, road, side):
    """Heights above the road edge and ground kind, one column per VERGE entry."""
    lap, knots, track = d["lap"], len(road), d["track"]
    a, b = lap.edge(d["s"])
    sign, edge = (1, a) if side == "left" else (-1, b)
    out = sign * d["n"] - edge
    # Beyond the fixed columns, distances as they would be on a verge that is not squeezed.
    fixed, full = VERGE[FIXED][0], VERGE[-1][0]
    reach = splines.evaluate(d["reach"][:, 0 if side == "left" else 1], d["s"], lap.length)
    out = np.where(out <= fixed, out, fixed + (out - fixed) * (full - fixed) / (reach - fixed))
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
        paved = median_filter(((light < track.asphalt_max) & ~inside(cells, track.shade[side])).astype(int), 3, mode="wrap")
        kerb = inside(cells, track.kerbs[side]) & (k < KERB_COLUMNS)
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
        rise = squeeze(where, d["reach"][:, 0 if side == "left" else 1]) - squeeze(at, d["reach"][:, 0 if side == "left" else 1])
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
    # Duck under the finer strip along the road, which goes on past each edge.
    s, n = lap.locate(xy)
    a, b = lap.edge(s)
    out = np.maximum(n - a, -n - b)
    side = np.where(n - a > -n - b, 0, 1)
    reach = splines.evaluate(d["reach"], s, lap.length)[np.arange(len(s)), side]
    z -= np.where(out < reach - 4, 2.5, np.where(out < reach, 0.4, 0.0))
    soft = uniform_filter(d["bright"], 9)
    rough = np.sqrt(np.maximum(uniform_filter(d["bright"] ** 2, 9) - soft**2, 0))
    paved = (sample(soft, d["cell"], *xy.T) < d["track"].asphalt_max) & (sample(rough, d["cell"], *xy.T) < 5000)
    if d["track"].land_paved is not None:
        paved &= np.any([survey.within(xy, np.array(o, float)) for o in d["track"].land_paved], axis=0)
    return low, nx, ny, z.reshape(ny, nx), paved.reshape(ny, nx)


def under_strip(z, low, nx, line, road, verge, reach, length):
    """The land again, with its corners lowered wherever it would still show through the road or the first 8 m beside it.

    That happens where two parts of the lap run close together at different heights: a grid square
    can then span both, and a corner that is low enough for the upper part stands too high for the lower one.
    """
    z = z.copy().ravel()
    s = np.arange(0, length, 0.9)
    here, ahead = (splines.evaluate(line, s + ds, length) for ds in (0, 0.01))
    along = ahead[:, :2] - here[:, :2]
    along /= np.hypot(*along.T)[:, None]
    left = np.c_[-along[:, 1], along[:, 0]]
    span = splines.evaluate(reach, s, length)
    columns = np.array([w for w, _ in VERGE])
    fixed = columns[FIXED]
    for hand, sign in ((0, 1), (1, -1)):
        edge = here[:, 2 + hand]
        middle, half = (here[:, 2] - here[:, 3]) / 2, (here[:, 2] + here[:, 3]) / 2
        rim = splines.evaluate(road, s, length, splines.crown(np.full(len(s), float(sign))))
        rise = np.c_[np.zeros(len(s)), splines.evaluate(verge["left" if hand == 0 else "right"][0], s, length)]
        for out in np.arange(-4, 8, 0.31):
            side = sign * (edge + out)
            if out < 0:
                top = splines.evaluate(road, s, length, splines.crown((side - middle) / half))
            else:
                outs = np.where(columns > fixed, fixed + (columns - fixed) * (span[:, hand, None] - fixed) / (columns[-1] - fixed), columns)
                top = rim + np.array([np.interp(out, np.r_[0, o], r, right=np.inf) for o, r in zip(outs, rise)])
            at = (here[:, :2] + left * side[:, None] - low) / GRID
            i, j = np.floor(at).astype(int).T
            u, v = (at - np.floor(at)).T
            a = j * nx + i
            corners = np.array([a, np.where(u > v, a + 1, a + nx), a + nx + 1])  # the two triangles of a square
            weights = np.array([1 - np.maximum(u, v), np.abs(u - v), np.minimum(u, v)])
            shows = (weights * z[corners]).sum(0) >= top
            for c in corners:
                np.minimum.at(z, c[shows], top[shows] - 0.4)
    return z.reshape(-1, nx)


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
    z = under_strip(z, low, nx, line, road, verge, d["reach"], lap.length)

    def ints(table, scale):
        return np.round(np.asarray(table) * scale).astype(int).ravel().tolist()

    kinds = np.hstack([verge["left"][1], verge["right"][1]])
    # Same numbers and scaling as Contact Patch's generated C++ track data, as JSON. Lengths in m;
    # splines have `knots` periodic knots along the lap.
    out = {
        "source": d["track"].source,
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
    if d["track"].narrow_verge:
        out["vergeReach"] = ints(d["reach"], 1000)  # how far the verge goes past the left and right edge; mm
    if d["track"].road_strips:
        out["roadStrips"] = d["track"].road_strips
    with open(path, "w", newline="\n") as f:
        json.dump(out, f, separators=(",", ":"))
        f.write("\n")


def main():
    track, out = Track(sys.argv[1]), sys.argv[3]
    d = load(track, sys.argv[2])
    lap = d["lap"]
    on = d["on"]
    road, r, _ = fit_road(lap, d["s"][on], d["n"][on], d["z"][on], track.road_cutoff)
    print(f"lap {lap.length:.1f} m, width {np.percentile(lap.edges.sum(1), [0, 50, 100]).round(1)} m, "
          f"{len(on)} road points, scatter {100 * np.median(np.abs(r)) * 1.48:.1f} cm")
    s = np.arange(0, lap.length)
    mid = splines.evaluate(road, s, lap.length, splines.crown(np.zeros(len(s))))
    camber = splines.evaluate(road, s, lap.length, splines.crown(np.ones(len(s))) - splines.crown(-np.ones(len(s)))) / lap.edge(s).sum(0)
    print(f"height range {np.ptp(mid):.1f} m, grade {100 * np.gradient(mid).min():.1f} to {100 * np.gradient(mid).max():.1f} %, "
          f"camber {100 * camber.min():.1f} to {100 * camber.max():.1f} %")
    write(out, d, road, {side: fit_verge(d, road, side) for side in ("left", "right")})
    print("wrote", out, os.path.getsize(out) // 1024, "KB")


if __name__ == "__main__":
    main()
