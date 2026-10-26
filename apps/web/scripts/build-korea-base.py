"""Build public/map/korea-base.geojson (offline base map) from Natural Earth 1:10m (public domain).

Download ne_10m_land.geojson and ne_10m_admin_1_states_provinces.geojson from
https://github.com/nvkelso/natural-earth-vector/tree/master/geojson into a folder, then:

    uv run --no-project --with shapely python scripts/build-korea-base.py <folder> public/map/korea-base.geojson
"""
import json, sys
from shapely.geometry import box, mapping, shape
from shapely.ops import unary_union

src, out = sys.argv[1], sys.argv[2]
BBOX = box(123.5, 32.5, 132.0, 39.3)  # lng/lat: 남한 전체 + 주변 해안
TOL = 0.004

def rounded(geom, nd=3):
    def r(coords):
        if isinstance(coords[0], (float, int)):
            return [round(coords[0], nd), round(coords[1], nd)]
        return [r(c) for c in coords]
    g = mapping(geom)
    return {"type": g["type"], "coordinates": r(g["coordinates"])}

features = []
land = json.load(open(f"{src}/ne_10m_land.geojson"))
parts = [shape(f["geometry"]).intersection(BBOX) for f in land["features"]]
land_geom = unary_union([p for p in parts if not p.is_empty]).simplify(TOL, preserve_topology=True)
features.append({"type": "Feature", "properties": {"kind": "land"}, "geometry": rounded(land_geom)})

adm = json.load(open(f"{src}/ne_10m_admin_1_states_provinces.geojson"))
kr = [f for f in adm["features"] if f["properties"].get("iso_a2") == "KR"]
for f in kr:
    p = f["properties"]
    g = shape(f["geometry"]).simplify(TOL, preserve_topology=True)
    features.append({
        "type": "Feature",
        "properties": {"kind": "province", "name": p.get("name_ko") or p.get("name")},
        "geometry": rounded(g),
    })
json.dump({"type": "FeatureCollection", "features": features}, open(out, "w"), ensure_ascii=False, separators=(",", ":"))
print(len(kr), "provinces:", sorted(f["properties"]["name"] for f in features[1:]))
