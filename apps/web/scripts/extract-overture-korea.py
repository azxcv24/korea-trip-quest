"""Pull the Korea area out of Overture Maps GeoParquet (OpenStreetMap-derived) with HTTP range reads.

Only the row groups whose bounding boxes touch Korea are downloaded (a few hundred MB, not the
whole 50GB+ release). Output feeds scripts/build-korea-tiles.py.

    uv run --no-project --with pyarrow --with fsspec --with aiohttp --with shapely --with requests \
        python scripts/extract-overture-korea.py <outdir> \
        transportation segment base land base water divisions division divisions division_boundary

Update RELEASE to the latest folder under s3://overturemaps-us-west-2/release/.
Data: © OpenStreetMap contributors, Overture Maps Foundation (ODbL).
"""

import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import fsspec
import pyarrow.compute as pc
import pyarrow.parquet as pq
import requests
from shapely import wkb
from shapely.geometry import box, mapping

BASE = "https://overturemaps-us-west-2.s3.amazonaws.com"
RELEASE = "release/2026-10-21.0"
XMIN, YMIN, XMAX, YMAX = 124.5, 32.9, 131.0, 38.75
CLIP = box(XMIN, YMIN, XMAX, YMAX)
fs = fsspec.filesystem("http", client_kwargs={"trust_env": True}, block_size=2**20)

ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary"}
RAILS = {"standard_gauge", "narrow_gauge", "subway", "light_rail", "monorail", "unknown"}


def keys(prefix: str) -> list[str]:
    xml = requests.get(f"{BASE}/?list-type=2&prefix={prefix}", timeout=60).text
    return [k for k in re.findall(r"<Key>([^<]+)</Key>", xml) if k.endswith(".parquet")]


def groups(url: str) -> list[int]:
    with fs.open(url) as f:
        md = pq.ParquetFile(f).metadata
    names = {md.schema.column(i).path: i for i in range(md.num_columns)}
    hit = []
    for g in range(md.num_row_groups):
        rg = md.row_group(g)
        s = {k: rg.column(names[f"bbox.{k}"]).statistics for k in ("xmin", "ymin", "xmax", "ymax")}
        if not all(v is not None and v.has_min_max for v in s.values()):
            hit.append(g)
            continue
        if s["xmax"].max >= XMIN and s["xmin"].min <= XMAX and s["ymax"].max >= YMIN and s["ymin"].min <= YMAX:
            hit.append(g)
    return hit


def props(kind: str, row: dict) -> dict | None:
    names = row.get("names") or {}
    common = dict(names.get("common") or [])
    name = common.get("ko") or names.get("primary")
    cls, sub = row.get("class"), row.get("subtype")
    if kind == "segment":
        if sub == "road" and cls in ROADS:
            return {"kind": "road", "class": cls, "name": name}
        if sub == "rail" and cls in RAILS:
            return {"kind": "rail", "class": cls, "name": name}
        return None
    if kind == "land":
        return {"kind": "land", "class": cls}
    if kind == "water":
        if cls in {"ocean", "sea"} or sub in {"ocean"}:
            return {"kind": "ocean", "class": cls}
        if sub in {"lake", "reservoir", "river", "canal", "water"} or cls in {"lake", "reservoir", "river", "canal", "basin"}:
            return {"kind": "water", "class": cls or sub, "name": name}
        return None
    if kind == "division":
        if row.get("country") not in (None, "KR"):
            return None
        if sub in {"locality", "county", "region", "localadmin"}:
            return {"kind": "place", "subtype": sub, "class": cls, "name": name, "population": row.get("population")}
        return None
    if kind == "division_boundary":
        if row.get("country") in (None, "KR") and sub in {"region", "country"}:
            return {"kind": "boundary", "subtype": sub}
        return None
    return None


COLUMNS = {
    "segment": ["names", "subtype", "class", "geometry", "bbox"],
    "land": ["subtype", "class", "geometry", "bbox"],
    "water": ["names", "subtype", "class", "geometry", "bbox"],
    "division": ["names", "subtype", "class", "country", "population", "geometry", "bbox"],
    "division_boundary": ["subtype", "class", "country", "geometry", "bbox"],
}


def read(url: str, kind: str, out) -> int:
    hit = groups(url)
    if not hit:
        return 0
    n = 0
    with fs.open(url) as f:
        pf = pq.ParquetFile(f)
        cols = [c for c in COLUMNS[kind] if c in pf.schema_arrow.names]
        for g in hit:
            t = pf.read_row_group(g, columns=cols)
            bb = t.column("bbox")
            mask = pc.and_(
                pc.and_(pc.greater_equal(pc.struct_field(bb, "xmax"), XMIN), pc.less_equal(pc.struct_field(bb, "xmin"), XMAX)),
                pc.and_(pc.greater_equal(pc.struct_field(bb, "ymax"), YMIN), pc.less_equal(pc.struct_field(bb, "ymin"), YMAX)),
            )
            t = t.filter(mask)
            for row in t.drop(["bbox"]).to_pylist():
                p = props(kind, row)
                if p is None:
                    continue
                geom = wkb.loads(row["geometry"])
                if kind in {"land", "water"} and geom.geom_type in {"Polygon", "MultiPolygon"}:
                    geom = geom.intersection(CLIP)
                    if geom.is_empty:
                        continue
                out.write(json.dumps({"type": "Feature", "properties": p, "geometry": mapping(geom)}, ensure_ascii=False) + "\n")
                n += 1
    return n


def main() -> None:
    outdir, rest = sys.argv[1], sys.argv[2:]
    for theme, kind in zip(rest[::2], rest[1::2]):
        t0 = time.time()
        urls = [f"{BASE}/{k}" for k in keys(f"{RELEASE}/theme={theme}/type={kind}/")]
        with open(f"{outdir}/{kind}.geojsonl", "w") as out, ThreadPoolExecutor(8) as pool:
            hits = list(pool.map(groups, urls))
            todo = [u for u, h in zip(urls, hits, strict=True) if h]
            total = sum(read(u, kind, out) for u in todo)
        print(f"{kind}: {len(urls)} files, {len(todo)} with Korea data, {total} features, {time.time() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
