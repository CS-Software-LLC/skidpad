"""Downloads the laser scans over the track and keeps what the track needs.

2023: State of Connecticut statewide lidar, NOAA Digital Coast dataset 10296, on NOAA's
public bucket, in UTM zone 18N metres and NAVD88 height. 2016: USGS 3DEP
CT_Statewide_B7_2016, used only to check the result.
Coordinates are kept relative to ORIGIN.
"""
import concurrent.futures as cf
import json
import os
import time
import urllib.request

import laspy
import numpy as np
import pyproj

ORIGIN = np.array([633270.934, 4642421.197])  # UTM 18N, m
SIZE = np.array([1431.0, 1192.0])
NOAA = "https://noaa-nos-coastal-lidar-pds.s3.amazonaws.com/laz/geoid18/10296/BLOCK1/20230420_%s.copc.laz"
TILES = ["825895_ne", "825895_nw", "825900_se", "825900_sw"]
USGS = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/CT_Statewide_B7_2016/"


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


def ground_2023(cache):
    """x, y, z, intensity, class, flight pass of bare-ground returns, m."""
    kept = os.path.join(cache, "ground-2023.npy")
    if os.path.exists(kept):
        return np.load(kept)

    def tile(name):
        path = os.path.join(cache, name + ".laz")
        if not os.path.exists(path):
            download(NOAA % name, path)
        las = laspy.read(path)
        k = np.asarray(las.classification)
        x, y = np.asarray(las.x) - ORIGIN[0], np.asarray(las.y) - ORIGIN[1]
        m = (k == 2) & (x > 0) & (x < SIZE[0]) & (y > 0) & (y < SIZE[1])
        return np.c_[x[m], y[m], np.asarray(las.z)[m], np.asarray(las.intensity)[m], k[m], np.asarray(las.point_source_id)[m]]

    with cf.ThreadPoolExecutor(2) as pool:
        points = np.concatenate(list(pool.map(tile, TILES)))
    np.save(kept, points)
    return points


def ground_2016(cache):
    """x, y, z of bare-ground returns, m."""
    kept = os.path.join(cache, "ground-2016.npy")
    if os.path.exists(kept):
        return np.load(kept)
    head = json.loads(download(USGS + "ept.json"))
    b = head["bounds"]
    to_web = pyproj.Transformer.from_crs(32618, 3857, always_xy=True)
    to_utm = pyproj.Transformer.from_crs(3857, 32618, always_xy=True)
    x0, y0 = to_web.transform(*ORIGIN)
    x1, y1 = to_web.transform(*(ORIGIN + SIZE))

    def inside(key):
        d, i, j, _ = map(int, key.split("-"))
        w = (b[3] - b[0]) / 2**d
        return b[0] + i * w < x1 and b[0] + (i + 1) * w > x0 and b[1] + j * w < y1 and b[1] + (j + 1) * w > y0

    keys, pending = [], ["0-0-0-0"]
    while pending:
        for key, count in json.loads(download(USGS + "ept-hierarchy/" + pending.pop() + ".json")).items():
            if inside(key):
                (pending if count == -1 else keys).append(key)

    def node(key):
        path = os.path.join(cache, "2016-" + key + ".laz")
        if not os.path.exists(path):
            download(USGS + "ept-data/" + key + ".laz", path)
        las = laspy.read(path)
        x, y = to_utm.transform(np.asarray(las.x), np.asarray(las.y))
        m = np.asarray(las.classification) == 2
        return np.c_[x[m] - ORIGIN[0], y[m] - ORIGIN[1], np.asarray(las.z)[m]]

    with cf.ThreadPoolExecutor(8) as pool:
        points = np.concatenate(list(pool.map(node, keys)))
    points = points[(points[:, 0] > 0) & (points[:, 0] < SIZE[0]) & (points[:, 1] > 0) & (points[:, 1] < SIZE[1])]
    np.save(kept, points)
    return points
