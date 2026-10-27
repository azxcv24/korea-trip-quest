"""Build public/map/korea.pmtiles — the bundled Korea base map — from an Overture Maps extract.

The app normally draws OpenFreeMap vector tiles. When that server cannot be reached (offline,
blocked networks) it falls back to this file: real roads, railways, coastline, rivers/lakes and
Korean place names at national-to-city zoom, served by the app itself.

Input: <dir>/{segment,land,water,division,division_boundary}.geojsonl from
scripts/extract-overture-korea.py. Data © OpenStreetMap contributors, Overture Maps Foundation (ODbL).

    uv run --no-project --with shapely --with numpy --with mapbox-vector-tile --with pmtiles \\
        python scripts/build-korea-tiles.py <dir> public/map/korea.pmtiles
"""

from __future__ import annotations

import gzip
import json
import math
import sys
import time
from dataclasses import dataclass, field

import mapbox_vector_tile
import numpy as np
import shapely
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer

MIN_ZOOM, MAX_ZOOM = 5, 10  # MapLibre overzooms z10 beyond this (backup map: keep it small)
EXTENT = 4096
BUFFER_PX = 64
R = 6378137.0
HALF = math.pi * R
LON0, LAT0, LON1, LAT1 = 124.5, 32.9, 131.0, 38.75
ATTRIBUTION = (
    '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a> · '
    '<a href="https://overturemaps.org">Overture Maps</a>'
)


def to_mercator(geoms: np.ndarray) -> np.ndarray:
    def fn(c: np.ndarray) -> np.ndarray:
        lon, lat = c[:, 0], np.clip(c[:, 1], -85, 85)
        return np.column_stack((R * np.radians(lon), R * np.log(np.tan(np.pi / 4 + np.radians(lat) / 2))))

    return shapely.transform(geoms, fn)


@dataclass
class Layer:
    name: str
    geoms: list = field(default_factory=list)
    props: list = field(default_factory=list)
    minzoom: list = field(default_factory=list)
    maxzoom: list = field(default_factory=list)
    lines: bool = False
    points: bool = False

    def add(self, geom, props: dict, minzoom: int, maxzoom: int = MAX_ZOOM) -> None:
        self.geoms.append(geom)
        self.props.append(props)
        self.minzoom.append(minzoom)
        self.maxzoom.append(maxzoom)


ROAD_MIN = {"motorway": 5, "trunk": 6, "primary": 7, "secondary": 8}  # 제주 간선은 지방도(secondary)
RAIL_MIN = {"standard_gauge": 6, "narrow_gauge": 8, "unknown": 9, "subway": 10, "light_rail": 10, "monorail": 11}
LAND = {"land", "island", "islet"}
WATER_POLY = {"lake", "reservoir", "river", "water", "lagoon", "basin"}
PLACE_MIN = {"region": (5, 8), "city": (6, MAX_ZOOM), "county": (9, MAX_ZOOM), "town": (10, MAX_ZOOM)}


def rows(path: str):
    with open(path) as f:
        for line in f:
            yield json.loads(line)


def load(src: str) -> list[Layer]:
    land, water, river = Layer("land"), Layer("water"), Layer("waterway", lines=True)
    road, rail, boundary = Layer("road", lines=True), Layer("rail", lines=True), Layer("boundary", lines=True)
    place = Layer("place", points=True)

    by_class: dict[tuple[str, str], list] = {}
    for f in rows(f"{src}/segment.geojsonl"):
        p = f["properties"]
        by_class.setdefault((p["kind"], p["class"]), []).append(shapely.geometry.shape(f["geometry"]))
    for (kind, cls), lines in by_class.items():
        table = ROAD_MIN if kind == "road" else RAIL_MIN
        if cls not in table:
            continue
        # Overture splits roads at every junction; merge them back into long lines.
        merged = shapely.line_merge(shapely.multilinestrings(lines))
        for g in getattr(merged, "geoms", [merged]):
            (road if kind == "road" else rail).add(g, {"class": cls}, table[cls])

    for f in rows(f"{src}/land.geojsonl"):
        if f["properties"].get("class") in LAND and f["geometry"]["type"] in ("Polygon", "MultiPolygon"):
            land.add(shapely.geometry.shape(f["geometry"]), {}, MIN_ZOOM)

    for f in rows(f"{src}/water.geojsonl"):
        p, t = f["properties"], f["geometry"]["type"]
        if p["kind"] == "water" and t in ("Polygon", "MultiPolygon") and p.get("class") in WATER_POLY:
            water.add(shapely.geometry.shape(f["geometry"]), {"class": p["class"]}, MIN_ZOOM)
        elif p["kind"] == "water" and t == "LineString" and p.get("class") == "river":
            river.add(shapely.geometry.shape(f["geometry"]), {"class": "river"}, 10)

    for f in rows(f"{src}/division_boundary.geojsonl"):
        boundary.add(shapely.geometry.shape(f["geometry"]), {"admin": f["properties"]["subtype"]}, MIN_ZOOM)

    for f in rows(f"{src}/division.geojsonl"):
        p = f["properties"]
        kind = p.get("subtype") if p.get("subtype") in ("region", "county") else p.get("class")
        if kind not in PLACE_MIN or not p.get("name"):
            continue
        lo, hi = PLACE_MIN[kind]
        rank = int(p.get("population") or 0)
        place.add(shapely.geometry.shape(f["geometry"]), {"name": p["name"], "kind": kind, "rank": rank}, lo, hi)

    layers = [land, water, river, boundary, rail, road, place]
    for layer in layers:
        layer.geoms = list(to_mercator(np.array(layer.geoms, dtype=object)))
        print(f"{layer.name}: {len(layer.geoms)} features", flush=True)
    return layers


def tile_bounds(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    size = 2 * HALF / 2**z
    return -HALF + x * size, HALF - (y + 1) * size, -HALF + (x + 1) * size, HALF - y * size


def tile_range(z: int) -> tuple[range, range]:
    def xy(lon: float, lat: float) -> tuple[int, int]:
        n = 2**z
        x = int((lon + 180) / 360 * n)
        y = int((1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n)
        return x, y

    x0, y0 = xy(LON0, LAT1)
    x1, y1 = xy(LON1, LAT0)
    return range(x0, x1 + 1), range(y0, y1 + 1)


def prepare(layer: Layer, z: int):
    """Geometries visible at z, simplified to ~1 px and with sub-pixel features dropped."""
    px = 2 * HALF / 2**z / EXTENT
    tolerance = px * 1.5
    min_area = (6 * px) ** 2 if layer.name == "water" else (3 * px) ** 2
    keep = [i for i in range(len(layer.geoms)) if layer.minzoom[i] <= z <= layer.maxzoom[i]]
    if not keep:
        return None
    geoms = np.array([layer.geoms[i] for i in keep], dtype=object)
    props = [layer.props[i] for i in keep]
    if not layer.points:
        geoms = shapely.simplify(geoms, tolerance, preserve_topology=not layer.lines)
        size = shapely.length(geoms) if layer.lines else shapely.area(geoms)
        ok = ~shapely.is_empty(geoms) & (size > ((4 * px) if layer.lines else min_area))
        geoms, props = geoms[ok], [p for p, o in zip(props, ok, strict=True) if o]
    if not len(geoms):
        return None
    return geoms, props, shapely.STRtree(geoms)


def encode_tile(prepared: dict, z: int, x: int, y: int) -> bytes | None:
    minx, miny, maxx, maxy = tile_bounds(z, x, y)
    size = maxx - minx
    pad = size * BUFFER_PX / EXTENT
    clip = (minx - pad, miny - pad, maxx + pad, maxy + pad)
    out = []
    for name, data in prepared.items():
        if data is None:
            continue
        geoms, props, tree = data
        idx = tree.query(shapely.box(*clip))
        if not len(idx):
            continue
        parts = shapely.clip_by_rect(geoms[idx], *clip)
        parts = shapely.transform(parts, lambda c: np.column_stack(((c[:, 0] - minx) / size * EXTENT, (maxy - c[:, 1]) / size * EXTENT)))
        feats = [
            {"geometry": g, "properties": props[i]}
            for g, i in zip(parts, idx, strict=True)
            if not shapely.is_empty(g)
        ]
        if feats:
            out.append({"name": name, "features": feats})
    if not out:
        return None
    return mapbox_vector_tile.encode(out, default_options={"extents": EXTENT, "y_coord_down": True})


def main() -> None:
    src, dst = sys.argv[1], sys.argv[2]
    t0 = time.time()
    layers = load(src)
    with open(dst, "wb") as f:
        writer = Writer(f)
        tiles = []
        for z in range(MIN_ZOOM, MAX_ZOOM + 1):
            prepared = {layer.name: prepare(layer, z) for layer in layers}
            xs, ys = tile_range(z)
            count = 0
            for x in xs:
                for y in ys:
                    data = encode_tile(prepared, z, x, y)
                    if data:
                        tiles.append((zxy_to_tileid(z, x, y), gzip.compress(data, mtime=0)))
                        count += 1
            print(f"z{z}: {count} tiles ({time.time() - t0:.0f}s)", flush=True)
        for tile_id, data in sorted(tiles):
            writer.write_tile(tile_id, data)
        writer.finalize(
            {
                "tile_type": TileType.MVT,
                "tile_compression": Compression.GZIP,
                "min_lon_e7": int(LON0 * 1e7),
                "min_lat_e7": int(LAT0 * 1e7),
                "max_lon_e7": int(LON1 * 1e7),
                "max_lat_e7": int(LAT1 * 1e7),
                "center_zoom": 7,
                "center_lon_e7": int(127.8 * 1e7),
                "center_lat_e7": int(36.3 * 1e7),
            },
            {
                "name": "Korea base map",
                "attribution": ATTRIBUTION,
                "vector_layers": [{"id": layer.name, "fields": {}} for layer in layers],
            },
        )
    print(f"done in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
