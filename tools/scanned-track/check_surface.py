#!/usr/bin/env python3
"""Checks 1 to 3 of docs/validation/scanned-track.md on the fitted road surface.

Usage: check_surface.py TRACK.json CACHE_DIR [PICTURE.png]   (after build_track.py)

Check 1 needs a second scan of the place: without one in the track file it is reported as not made.
"""
import sys

import numpy as np
from scipy.ndimage import binary_erosion, gaussian_filter1d
from scipy.spatial import cKDTree

import build_track as bt
import splines
import survey
from track import Track


def bumps(height):
    """What is shorter than about 20 m in a profile sampled every metre (half amplitude at 20 m)."""
    return height - gaussian_filter1d(height, 20 * 0.1874, mode="wrap")


def main():
    track, cache = Track(sys.argv[1]), sys.argv[2]
    d = bt.load(track, cache)
    lap, on = d["lap"], d["on"]
    s, n, z, flight = d["s"][on], d["n"][on], d["z"][on], d["flight"][on]
    road, _, _ = bt.fit_road(lap, s, n, z, track.road_cutoff)
    ok = True

    def report(number, text, passed):
        nonlocal ok
        ok &= bool(passed)
        print(f"check {number}: {text}: {'pass' if passed else 'FAIL'}")

    # 1. The older scan, averaged over cells 5 m long and half the road wide.
    if track.check:
        old = survey.ground_check(track, cache)
        old = old[cKDTree(lap.p[::4]).query(old[:, :2], distance_upper_bound=12, workers=-1)[0] < 12]
        so, no = lap.locate(old[:, :2])
        a, b = lap.edge(so)
        m = (no < a - 0.5) & (no > -b + 0.5)
        so, no, zo = so[m], no[m], old[m, 2]
        gap = zo - splines.evaluate(road, so, lap.length, splines.crown(lap.across(so, no)))
        m = np.abs(gap - np.median(gap)) < 0.5  # cars, bridge
        cell = ((so / 5).astype(int) * 2 + (lap.across(so, no) > 0))[m]
        count = np.bincount(cell)
        mean = np.bincount(cell, gap[m])[count >= 5] / count[count >= 5]
        where = np.where(count >= 5)[0] // 2 * 5
        offset = np.median(mean)
        rest = np.abs(mean - offset)
        rms = np.sqrt((rest**2).mean())
        report(1, f"older scan, {len(mean)} cells: offset {100 * offset:+.1f} cm, RMS {100 * rms:.1f} cm, 99 % within "
                  f"{100 * np.percentile(rest, 99):.1f} cm", abs(offset) <= 0.10 and rms <= 0.03 and np.percentile(rest, 99) <= 0.08)
        print("  worst cells at", sorted(set(where[np.argsort(rest)[-12:]].tolist())), "m")
    else:
        print("check 1: not made, the track file names no older scan")

    # 2 and 3. The two passes, where both cover the road.
    passes = sorted(np.unique(flight), key=lambda f: -(flight == f).sum())[:2]
    grid = np.arange(int(lap.length))
    both = np.ones(len(grid), bool)
    for f in passes:
        both &= np.bincount(s[flight == f].astype(int), minlength=len(grid) + 1)[:len(grid)] >= 40
    both = binary_erosion(both, iterations=15)
    cs = [bt.fit_road(lap, s[flight == f], n[flight == f], z[flight == f], track.road_cutoff)[0] for f in passes]
    paths = [-0.8, 0.8]  # m either side of the middle: a car's wheel paths
    gaps = []
    for w in np.linspace(-0.8, 0.8, 9):
        cross = splines.crown(np.full(both.sum(), w))
        gaps.append(splines.evaluate(cs[0], grid[both], lap.length, cross) - splines.evaluate(cs[1], grid[both], lap.length, cross))
    gaps = np.array(gaps)
    rms = (gaps - gaps.mean()).std()
    report(2, f"two passes over {both.sum()} m of road: offset {100 * gaps.mean():+.1f} cm, RMS {1000 * rms:.1f} mm", rms <= 0.01)
    # A smooth road with the scan's noise: one pass minus the other's surface. The road
    # itself cancels; the noise of both passes stays, so this overstates the noise.
    m = flight == passes[0]
    noise = z[m] - splines.evaluate(cs[1], s[m], lap.length, splines.crown(lap.across(s[m], n[m])))
    m2 = np.append(both, False)[s[m].astype(int)]
    fake, _, _ = bt.fit_road(lap, s[m][m2], n[m][m2], noise[m2], track.road_cutoff)
    for p in paths:
        x = grid.astype(float)
        c = lambda table: splines.evaluate(table, x, lap.length, splines.crown(lap.across(x, np.full(len(x), p))))
        core = binary_erosion(both, iterations=10)
        f, real = bumps(c(fake))[core], bumps(c(road))[core]
        report(3, f"fake bumps, path {p:+.1f} m: {1000 * f.std():.2f} mm RMS, {1000 * np.abs(f).max():.1f} mm peak "
                  f"(the track's own there: {1000 * real.std():.1f} mm RMS)", f.std() <= 0.001 and np.abs(f).max() <= 0.004)

    if len(sys.argv) > 3:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        mid = splines.evaluate(road, grid, lap.length, splines.crown(np.zeros(len(grid))))
        tilt = splines.evaluate(road, grid, lap.length, splines.crown(np.ones(len(grid))) - splines.crown(-np.ones(len(grid)))) / lap.edge(grid.astype(float)).sum(0)
        _, ax = plt.subplots(4, 1, figsize=(20, 14), sharex=True)
        ax[0].plot(grid, mid)
        ax[0].set_ylabel("height, m")
        ax[1].plot(grid, 100 * np.gradient(mid))
        ax[1].set_ylabel("grade, %")
        ax[2].plot(grid, 100 * tilt)
        ax[2].set_ylabel("camber, % (+ right side low)")
        if track.check:
            ax[3].plot(where, 100 * (mean - offset), ".")
        ax[3].set_ylabel("older scan minus track, cm")
        for x in ax:
            x.grid()
        plt.tight_layout()
        plt.savefig(sys.argv[3], dpi=55)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
