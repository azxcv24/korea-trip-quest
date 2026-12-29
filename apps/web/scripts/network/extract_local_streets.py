"""Extract walkable streets around the network's stations/terminals from Overture Maps (OSM-derived).

Feeds scripts/network/build_network_shapes.py (walking transfers between nearby stations, e.g. 목포역 → 목포항).
Only row groups whose bounding boxes touch one of the small boxes are downloaded.

    uv run --no-project --with pyarrow --with fsspec --with aiohttp --with shapely --with requests \\
        python scripts/network/extract_local_streets.py network.json <outdir>

network.json comes from `pnpm network:dump`. Writes <outdir>/local.geojsonl.
Data © OpenStreetMap contributors, Overture Maps Foundation (ODbL).
"""

import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import fsspec
import numpy as np
import pyarrow.compute as pc
import pyarrow.parquet as pq
import requests
from shapely import wkb
from shapely.geometry import mapping

BASE = "https://overturemaps-us-west-2.s3.amazonaws.com"
RELEASE = "release/2026-10-21.0"
PREFIX = f"{RELEASE}/theme=transportation/type=segment/"
RADIUS_DEG = 0.03  # 약 3km
WALKABLE = {
    "residential", "living_street", "unclassified", "service", "pedestrian", "footway", "steps",
    "path", "track", "cycleway", "unknown",
}  # fmt: skip
fs = fsspec.filesystem("http", client_kwargs={"trust_env": True}, block_size=2**20)


def main() -> None:
    nodes, outdir = json.load(open(sys.argv[1]))["nodes"], sys.argv[2]
    boxes = np.array(
        [
            (
                n["lng"] - RADIUS_DEG * 1.25,
                n["lat"] - RADIUS_DEG,
                n["lng"] + RADIUS_DEG * 1.25,
                n["lat"] + RADIUS_DEG,
            )
            for n in nodes
        ]
    )
    x0, y0, x1, y1 = boxes[:, 0].min(), boxes[:, 1].min(), boxes[:, 2].max(), boxes[:, 3].max()
    keys = re.findall(
        r"<Key>([^<]+)</Key>", requests.get(f"{BASE}/?list-type=2&prefix={PREFIX}", timeout=60).text
    )
    urls = [f"{BASE}/{k}" for k in keys if k.endswith(".parquet")]

    def touches(xmin, ymin, xmax, ymax) -> bool:
        return bool(
            (
                (boxes[:, 2] >= xmin)
                & (boxes[:, 0] <= xmax)
                & (boxes[:, 3] >= ymin)
                & (boxes[:, 1] <= ymax)
            ).any()
        )

    def groups(url: str) -> list[int]:
        with fs.open(url) as f:
            md = pq.ParquetFile(f).metadata
        ix = {md.schema.column(i).path: i for i in range(md.num_columns)}
        hit = []
        for g in range(md.num_row_groups):
            rg = md.row_group(g)
            s = [rg.column(ix[f"bbox.{c}"]).statistics for c in ("xmin", "ymin", "xmax", "ymax")]
            if not s[2].max >= x0 or not s[0].min <= x1 or not s[3].max >= y0 or not s[1].min <= y1:
                continue
            if touches(s[0].min, s[1].min, s[2].max, s[3].max):
                hit.append(g)
        return hit

    t0 = time.time()
    with ThreadPoolExecutor(8) as pool:
        hits = list(pool.map(groups, urls))
    n = 0
    with open(f"{outdir}/local.geojsonl", "w") as out:
        for url, hit in zip(urls, hits, strict=True):
            if not hit:
                continue
            with fs.open(url) as f:
                pf = pq.ParquetFile(f)
                for g in hit:
                    t = pf.read_row_group(g, columns=["subtype", "class", "geometry", "bbox"])
                    t = t.filter(
                        pc.and_(
                            pc.equal(t.column("subtype"), "road"),
                            pc.is_in(
                                t.column("class"),
                                value_set=__import__("pyarrow").array(sorted(WALKABLE)),
                            ),
                        )
                    )
                    bb = t.column("bbox")
                    xs = np.column_stack(
                        [
                            pc.struct_field(bb, c).to_numpy()
                            for c in ("xmin", "ymin", "xmax", "ymax")
                        ]
                    )
                    keep = np.zeros(len(xs), dtype=bool)
                    for b in boxes:
                        keep |= (
                            (xs[:, 2] >= b[0])
                            & (xs[:, 0] <= b[2])
                            & (xs[:, 3] >= b[1])
                            & (xs[:, 1] <= b[3])
                        )
                    for row in t.filter(keep).drop(["bbox"]).to_pylist():
                        geom = wkb.loads(row["geometry"])
                        out.write(
                            json.dumps(
                                {
                                    "type": "Feature",
                                    "properties": {"kind": "road", "class": row["class"]},
                                    "geometry": mapping(geom),
                                }
                            )
                            + "\n"
                        )
                        n += 1
    print(
        f"local streets: {n} segments from {sum(1 for h in hits if h)} files in {time.time() - t0:.0f}s"
    )


if __name__ == "__main__":
    main()
