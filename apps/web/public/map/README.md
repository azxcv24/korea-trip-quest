# Bundled map data

| File | What | Source · licence |
|---|---|---|
| `korea.pmtiles` | Korea base map used when the online map server can't be reached: coastline, rivers/lakes, motorway→secondary roads, railways, admin boundaries, place names (zoom 5–10) | Overture Maps release 2026-10-21.0, derived from © OpenStreetMap contributors · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| `korea-base.geojson` | Coarse coastline and 시도 outline drawn under the tiles | [Natural Earth](https://www.naturalearthdata.com/) 1:10m · public domain |
| `fonts/Noto Sans Regular/0-255.pbf` | Latin glyphs for map labels (Hangul uses the device font) | [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets) · SIL OFL 1.1 (`fonts/OFL.txt`) |

`korea.pmtiles` is a database derived from OpenStreetMap and is available under the ODbL.

Rebuild, then bump `KOREA_TILES_VERSION` in both `src/components/map/style.ts` and `public/sw.js` so installed apps fetch the new file:

```bash
uv run --no-project --with pyarrow --with fsspec --with aiohttp --with shapely --with requests \
  python scripts/extract-overture-korea.py /tmp/ovt \
  transportation segment base land base water divisions division divisions division_boundary
uv run --no-project --with shapely --with numpy --with mapbox-vector-tile --with pmtiles \
  python scripts/build-korea-tiles.py /tmp/ovt public/map/korea.pmtiles
```
