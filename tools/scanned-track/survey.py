"""Downloads the laser scans over a track and keeps what the track needs.

The track itself: tiles on NOAA Digital Coast's public bucket, or full addresses of cloud
optimized (COPC) tiles anywhere, of which only the part over the track is downloaded. An older
USGS 3DEP survey, where there is one, is used only to check the result. Everything is in metres
in the scan's own map projection, relative to the track file's origin.
"""
import concurrent.futures as cf
import json
import os
import time
import urllib.request

import laspy
import numpy as np
import pyproj
from laspy.copc import Bounds

NOAA = "https://noaa-nos-coastal-lidar-pds.s3.amazonaws.com/"
USGS = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/"


def download(url, path=None):
    for attempt in range(5):
        try:
            data = urllib.request.urlopen(url, timeout=120).read()
            break
        except OSError:
            if attempt == 4:
                raise
            time.sleep(2**attempt)
    if path:
        with open(path, "wb") as f:
            f.write(data)
    return data


def ground(track, cache):
    """x, y, z, intensity, class, flight pass of bare-ground returns, m."""
    kept = os.path.join(cache, "ground.npy")
    if os.path.exists(kept):
        return np.load(kept)

    def part(url):
        with laspy.CopcReader.open(url) as f:
            low = np.maximum(track.origin, f.header.mins[:2])
            high = np.minimum(track.origin + track.size, f.header.maxs[:2])
            return f.query(bounds=Bounds(mins=low, maxs=high)) if (high > low).all() else None

    def whole(name):
        path = os.path.join(cache, name.split("/")[-1])
        if not os.path.exists(path):
            download(NOAA + name, path)
        return laspy.read(path)

    def tile(name):
        las = part(name) if name.startswith("https://") else whole(name)
        if las is None:
            return np.empty((0, 6))
        k = np.asarray(las.classification)
        x, y = np.asarray(las.x) - track.origin[0], np.asarray(las.y) - track.origin[1]
        m = (k == 2) & (x > 0) & (x < track.size[0]) & (y > 0) & (y < track.size[1])
        return np.c_[x[m], y[m], np.asarray(las.z)[m], np.asarray(las.intensity)[m], k[m], np.asarray(las.point_source_id)[m]]

    with cf.ThreadPoolExecutor(2) as pool:
        points = np.concatenate(list(pool.map(tile, track.tiles)))
    np.save(kept, points)
    return points


def ground_check(track, cache):
    """x, y, z of bare-ground returns, m."""
    kept = os.path.join(cache, "ground-check.npy")
    if os.path.exists(kept):
        return np.load(kept)
    usgs = f"{USGS}{track.check}/"
    head = json.loads(download(usgs + "ept.json"))
    b = head["bounds"]
    to_web = pyproj.Transformer.from_crs(track.crs, 3857, always_xy=True)
    to_utm = pyproj.Transformer.from_crs(3857, track.crs, always_xy=True)
    x0, y0 = to_web.transform(*track.origin)
    x1, y1 = to_web.transform(*(track.origin + track.size))

    def inside(key):
        d, i, j, _ = map(int, key.split("-"))
        w = (b[3] - b[0]) / 2**d
        return b[0] + i * w < x1 and b[0] + (i + 1) * w > x0 and b[1] + j * w < y1 and b[1] + (j + 1) * w > y0

    keys, pending = [], ["0-0-0-0"]
    while pending:
        for key, count in json.loads(download(usgs + "ept-hierarchy/" + pending.pop() + ".json")).items():
            if inside(key):
                (pending if count == -1 else keys).append(key)

    def node(key):
        path = os.path.join(cache, "check-" + key + ".laz")
        if not os.path.exists(path):
            download(usgs + "ept-data/" + key + ".laz", path)
        las = laspy.read(path)
        x, y = to_utm.transform(np.asarray(las.x), np.asarray(las.y))
        m = np.asarray(las.classification) == 2
        return np.c_[x[m] - track.origin[0], y[m] - track.origin[1], np.asarray(las.z)[m]]

    with cf.ThreadPoolExecutor(8) as pool:
        points = np.concatenate(list(pool.map(node, keys)))
    points = points[(points[:, 0] > 0) & (points[:, 0] < track.size[0]) & (points[:, 1] > 0) & (points[:, 1] < track.size[1])]
    np.save(kept, points)
    return points
