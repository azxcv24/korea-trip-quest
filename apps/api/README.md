# Korea Trip Quest API

FastAPI service behind the web app: constraint validation, the transit network and planner, and
adapters for Korean transit/map APIs. Setup, keys and the overall design are in the
[root README](../../README.md); what is real versus simulated is in [docs/status.md](../../docs/status.md).

```bash
uv sync
uv run uvicorn ktq.main:app --reload --port 8000   # http://localhost:8000/docs
uv run pytest && uv run ruff check . && uv run ruff format --check .
uv run python -m ktq.probe                          # check configured API keys against the live APIs
```

| Path | What |
|---|---|
| `src/ktq/api/routes.py` | HTTP API (stateless: the client sends the plan back with every change) |
| `src/ktq/planner/` | Plan building, backup selection, re-planning, visiting order (OR-Tools) |
| `src/ktq/network/` | Curated rail/coach/ferry/Jeju-bus network, real paths (`shapes.json.gz`), timetables |
| `src/ktq/providers/` | Kakao Local, TAGO, ODsay, TMAP adapters; synthetic city transit |
| `src/ktq/shapes.py` | Street geometry via an OSRM-compatible server |
| `scripts/` | Offline data builders (Overture Maps / OpenStreetMap extracts, real paths, station checks) |

Rebuilding the real-path data (needs network access to the public Overture Maps bucket):

```bash
uv run python scripts/dump_network_nodes.py /tmp/ovt/nodes.json
uv run --no-project --with pyarrow --with fsspec --with aiohttp --with shapely --with requests \
  python scripts/extract_local_streets.py /tmp/ovt/nodes.json /tmp/ovt
# plus segment.geojsonl from ../web/scripts/extract-overture-korea.py
uv run --with scipy --with shapely python scripts/build_network_shapes.py /tmp/ovt src/ktq/network/shapes.json.gz
```

The scripts pin an Overture release (`RELEASE`); older releases are removed upstream after a few
months, so update it to the latest folder under `s3://overturemaps-us-west-2/release/` before rerunning.
