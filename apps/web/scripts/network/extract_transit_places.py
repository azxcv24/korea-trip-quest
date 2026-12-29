"""Extract named transit places (railway stations, bus/ferry terminals) in Korea from Overture Maps.

Input for scripts/network/match_station_coords.py. Data © OpenStreetMap contributors, Overture Maps (ODbL).

    uv run --no-project --with pyarrow --with fsspec --with aiohttp --with shapely --with requests \
        python scripts/network/extract_transit_places.py <out>/transit.geojsonl
"""

import json
import re
import sys
import time

import fsspec
import pyarrow.compute as pc
import pyarrow.parquet as pq
import requests
from shapely import wkb

BASE = "https://overturemaps-us-west-2.s3.amazonaws.com"
PREFIX = "release/2026-10-21.0/theme=base/type=infrastructure/"
X0, Y0, X1, Y1 = 124.5, 32.9, 131.0, 38.75
fs = fsspec.filesystem("http", client_kwargs={"trust_env": True}, block_size=2**20)
keys = [
    k
    for k in re.findall(
        r"<Key>([^<]+)</Key>", requests.get(f"{BASE}/?list-type=2&prefix={PREFIX}", timeout=60).text
    )
    if k.endswith(".parquet")
]
out = open(sys.argv[1], "w")
n = 0
classes = {}
t0 = time.time()
for k in keys:
    with fs.open(f"{BASE}/{k}") as f:
        pf = pq.ParquetFile(f)
        md = pf.metadata
        ix = {md.schema.column(i).path: i for i in range(md.num_columns)}
        hit = []
        for g in range(md.num_row_groups):
            rg = md.row_group(g)
            s = {c: rg.column(ix[f"bbox.{c}"]).statistics for c in ("xmin", "ymin", "xmax", "ymax")}
            if (
                s["xmax"].max >= X0
                and s["xmin"].min <= X1
                and s["ymax"].max >= Y0
                and s["ymin"].min <= Y1
            ):
                hit.append(g)
        for g in hit:
            t = pf.read_row_group(g, columns=["names", "subtype", "class", "geometry", "bbox"])
            t = t.filter(pc.equal(t.column("subtype"), "transit"))
            bb = t.column("bbox")
            m = pc.and_(
                pc.and_(
                    pc.greater_equal(pc.struct_field(bb, "xmax"), X0),
                    pc.less_equal(pc.struct_field(bb, "xmin"), X1),
                ),
                pc.and_(
                    pc.greater_equal(pc.struct_field(bb, "ymax"), Y0),
                    pc.less_equal(pc.struct_field(bb, "ymin"), Y1),
                ),
            )
            for r in t.filter(m).drop(["bbox"]).to_pylist():
                classes[r["class"]] = classes.get(r["class"], 0) + 1
                if r["class"] in ("bus_stop", "platform", "stop_position"):
                    continue
                names = r["names"] or {}
                common = dict(names.get("common") or [])
                g2 = wkb.loads(r["geometry"]).centroid
                out.write(
                    json.dumps(
                        {
                            "name": common.get("ko") or names.get("primary"),
                            "class": r["class"],
                            "lat": round(g2.y, 6),
                            "lng": round(g2.x, 6),
                        },
                        ensure_ascii=False,
                    )
                    + "\n"
                )
                n += 1
print(n, "kept", sorted(classes.items(), key=lambda kv: -kv[1])[:20], f"{time.time() - t0:.0f}s")
