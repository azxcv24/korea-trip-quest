# Third-party data and assets

The source code in this repository is under the [MIT License](LICENSE). The data files below are
**not** covered by the MIT License; they keep their own licences.

| Path | Contents | Source | Licence |
|---|---|---|---|
| `apps/web/public/map/korea.pmtiles` | Bundled Korea base map (coastline, water, roads, railways, boundaries, place names) | [Overture Maps Foundation](https://overturemaps.org) release 2026-10-21.0, derived from © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| `apps/web/public/network/shapes.json.gz` | Track, road and footpath geometry and lengths between network stops | Same as above | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| Station/terminal coordinates in `apps/web/src/engine/network/data.ts` | Positions checked against OpenStreetMap transit features | © OpenStreetMap contributors (via Overture Maps) | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| `apps/web/public/map/korea-base.geojson` | Coarse coastline and province outline | [Natural Earth](https://www.naturalearthdata.com/) 1:10m | Public domain |
| `apps/web/public/map/fonts/Noto Sans Regular/0-255.pbf` | Latin map-label glyphs | [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets) (Noto Sans) | [SIL OFL 1.1](apps/web/public/map/fonts/OFL.txt) |

`korea.pmtiles` and `shapes.json.gz` are databases derived from OpenStreetMap and are made available
under the ODbL. The scripts that produce them are in `apps/web/scripts/`.
Maps built from them show "© OpenStreetMap" attribution.

Runtime services (not bundled): the default map style and tiles come from
[OpenFreeMap](https://openfreemap.org) (© OpenMapTiles, © OpenStreetMap contributors), and street
geometry for legs outside the network from FOSSGIS's public [OSRM](https://routing.openstreetmap.de)
servers. Both are free for fair use; a busy public deployment should host its own (see README).
Kakao, TAGO (data.go.kr), ODsay and TMAP are used only with each user's own API keys, entered in
the app and called directly from their browser, under those services' terms; Kakao and ODsay do not
allow storing their results, so the app never caches them.
