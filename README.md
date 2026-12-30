# Travel recap

## Technology and why
Plain JavaScript in Chrome/Edge: MapLibre GL (WebGL map, 3D camera), WebCodecs (H.264, usually hardware accelerated), mp4-muxer (MP4), and a small Python server. Compared with Python or Blender this needs no FFmpeg, GIS libraries or build step, and preview and export share one drawing path. Frames are rendered one at a time, so a slow computer takes longer but does not drop frames.

## Architecture and files
Timeline files -> parse.js (read, clean, journeys) -> app.js (year filter, camera plan, frames) -> WebCodecs -> serve.py -> output/

    index.html  app.js  parse.js  serve.py  config.json (default settings)
    vendor/  (MapLibre GL 4.7.1, mp4-muxer 5.2.1)
    input/   (keep your exports here)    output/ (videos, processed data)

## Install and run
Needs Python 3, a current Chrome or Edge, and internet for map tiles. No pip or npm install.
- Windows (install Python from python.org): `py serve.py`
- macOS / Linux: `python3 serve.py`

Open http://localhost:8000 (port 8000 must be free).

## Get your Timeline
- Android: Settings > Location > Location services > Timeline > Export Timeline data.
- iPhone: Google Maps > your photo > Settings > Personal content > Export Timeline data.
- Older Google Takeout: Semantic Location History monthly JSON (select them all), Records.json, or KML.
Menu names change between versions.

## Use
1. Choose your files. Years, journeys and km appear.
2. Period: "2026 only", "All years", or "Custom" (same year twice for one year).
3. Set duration (raise it for many years), resolution, fps, map and terrain. Preview.
4. Render MP4. Keep the tab visible. The file appears in output/.
"Save processed data" writes output/processed-trips.json; import it next time to skip parsing.

## How data is treated
Originals are never changed. Points with accuracy worse than 200 m, moves under 25 m and out-and-back spikes are dropped. Distance is Google's reported value when present, otherwise the path length. A journey with only two distant endpoints gets no line: the hollow dot moves across and its reported distance still counts. Moves between journeys are not counted. Lines follow recorded points and are not snapped to roads. Undated KML lines are ignored.

## Imagery, licences, limits
- Satellite: EOX Sentinel-2 cloudless 2016, CC BY 4.0, attribution drawn on the video. About 10 m detail, so city close-ups are soft. https://s2maps.eu
- Labels and night map: OpenFreeMap (OpenMapTiles schema, OpenStreetMap data, ODbL).
- Terrain: AWS Open Data terrain tiles (Mapzen); see their attribution page before publishing.
These are free shared services with no availability guarantee: check their current terms and avoid bulk rendering. Offline tiles are not included. Tile requests reveal the areas viewed to these providers; your files are not uploaded.

## ZIP
Windows: right-click the folder > Compress. macOS/Linux: `zip -r recap.zip travel-recap`
The output folder is included, so remove private files before sharing.

## Troubleshooting
- Blank map: check internet, firewall, ad blocker.
- No H.264 encoder: use Google Chrome, or 720p at 30 fps.
- Slow: 720p, 30 fps, terrain off, shorter duration.
- No journeys: check the export is one of the formats above.
- Very large Records.json may exceed browser memory: use the semantic files.
