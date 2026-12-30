"""Downloads the laser scans over a track and keeps what the track needs.

The track itself: tiles on NOAA Digital Coast's public bucket, or full addresses of tiles
anywhere. Of cloud optimized ones (.copc.laz) only the part over the track is downloaded. An older
USGS 3DEP survey, where there is one, is used only to check the result. Everything is in metres
in the scan's own map projection, relative to the track file's origin.
"""
import concurrent.futures as cf
import json
import os
import shutil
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


def download_large(url, path):
    """Into a file, going on where the connection broke: some servers do not last for a whole tile."""
    part, stuck = path + ".part", 0
    while True:
        have = os.path.getsize(part) if os.path.exists(part) else 0
        try:
            ask = urllib.request.Request(url, headers={"Range": f"bytes={have}-"})
            with urllib.request.urlopen(ask, timeout=120) as r, open(part, "ab" if r.status == 206 else "wb") as f:
                size = int(r.headers["Content-Range"].split("/")[1]) if r.status == 206 else int(r.headers["Content-Length"])
                shutil.copyfileobj(r, f, 1 << 20)
        except OSError:
            size = None
        now = os.path.getsize(part) if os.path.exists(part) else 0
        if size is not None and now == size:
            os.replace(part, path)
            return
        stuck = 0 if now > have else stuck + 1
        if stuck == 5:
            raise OSError(f"no more of {url} after {now} bytes")
        time.sleep(2**stuck)


def within(p, outline):
    """Which points lie inside a closed outline."""
    odd = np.zeros(len(p), bool)
    for a, b in zip(outline, np.roll(outline, -1, axis=0)):
        if a[1] != b[1]:
            crosses = (a[1] > p[:, 1]) != (b[1] > p[:, 1])
            odd ^= crosses & (p[:, 0] < a[0] + (p[:, 1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]))
    return odd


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
            download_large(name if name.startswith("https://") else NOAA + name, path)
        return laspy.read(path)

    def tile(name):
        las = part(name) if name.startswith("https://") and name.endswith(".copc.laz") else whole(name)
        if las is None:
            return np.empty((0, 6))
        k = np.asarray(las.classification)
        x, y = np.asarray(las.x) - track.origin[0], np.asarray(las.y) - track.origin[1]
        m = k == 2
        for deck in track.decks:
            z, (low, high) = np.asarray(las.z), deck["heights"]
            m |= (z > low) & (z < high) & within(np.c_[x, y], np.array(deck["outline"], float))
        m &= (x > 0) & (x < track.size[0]) & (y > 0) & (y < track.size[1])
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
