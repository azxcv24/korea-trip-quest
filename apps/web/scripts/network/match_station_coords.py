"""Match network stations/terminals/ports to OpenStreetMap transit places by name.

Prints nodes whose coordinates are more than 300 m off and writes the proposals as JSON. Review the
list (name matches can pick the wrong terminal, e.g. a cruise terminal) and copy the good ones into
src/engine/network/data.ts (RAIL coordinates, TERMINAL_COORDS, PORT_NODES). Run from apps/web:

    pnpm network:dump network.json
    python3 scripts/network/match_station_coords.py network.json transit.geojsonl proposals.json
"""

import json
import math
import re
import sys

from network import load_network


def km(a, b, c, d):
    p1, p2 = math.radians(a), math.radians(c)
    dp, dl = p2 - p1, math.radians(d - b)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def norm(s):
    s = re.sub(r"\s+", "", s or "")
    s = re.sub(r"[()·]", "", s)
    return s.removesuffix("역")


def terminal_rank(f: dict) -> int:
    """Prefer the combined/intercity terminal over the express-only one."""
    for i, word in enumerate(("종합", "시외", "고속")):
        if word in f["name"]:
            return i
    return 3


net = load_network(sys.argv[1])
feats = [json.loads(line) for line in open(sys.argv[2])]
rail = [f for f in feats if f["class"] in ("railway_station", "railway_halt") and f["name"]]
bus = [f for f in feats if f["class"] == "bus_station" and f["name"]]
ferry = [f for f in feats if f["class"] == "ferry_terminal" and f["name"]]
out = {}
for n in net.nodes.values():
    if n.kind == "rail":
        keys = {norm(n.name)} | {norm(t) for t in n.tago_names}
        cands = [
            f
            for f in rail
            if norm(f["name"]) in keys
            or any(
                norm(f["name"]).startswith(k) and len(norm(f["name"])) - len(k) <= 4 for k in keys
            )
        ]
        cands = [f for f in cands if km(n.lat, n.lng, f["lat"], f["lng"]) < 40]
    elif n.kind == "bus":
        city = n.cities[0]
        cands = [
            f
            for f in bus
            if city in f["name"]
            and "터미널" in f["name"]
            and km(n.lat, n.lng, f["lat"], f["lng"]) < 15
        ]
        if n.id.startswith("bus:") and n.hub:
            key = norm(n.name).replace("버스", "").replace("터미널", "")[:3]
            cands = [
                f
                for f in bus
                if key in norm(f["name"]) and km(n.lat, n.lng, f["lat"], f["lng"]) < 10
            ] or cands
        cands.sort(key=lambda f: (terminal_rank(f), km(n.lat, n.lng, f["lat"], f["lng"])))
        cands = cands[:1]
    elif n.kind == "port":
        city = n.name.split("항")[0]
        cands = [
            f
            for f in ferry
            if city in f["name"]
            and ("여객" in f["name"] or "터미널" in f["name"])
            and km(n.lat, n.lng, f["lat"], f["lng"]) < 15
        ]
    else:
        continue
    if not cands:
        print(f"?? {n.id:24} no match")
        continue
    best = min(cands, key=lambda f: km(n.lat, n.lng, f["lat"], f["lng"]))
    d = km(n.lat, n.lng, best["lat"], best["lng"])
    out[n.id] = {
        "name": best["name"],
        "lat": best["lat"],
        "lng": best["lng"],
        "moved_km": round(d, 2),
    }
    if d > 0.3:
        print(f"{n.id:24} {d:6.2f} km → {best['name']} ({best['lat']:.4f}, {best['lng']:.4f})")
json.dump(out, open(sys.argv[3], "w"), ensure_ascii=False, indent=1)
print(len(out), "matched")
