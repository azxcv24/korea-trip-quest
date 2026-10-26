// MapLibre GL v6 loads its web worker from a separate file next to the main bundle. Bundlers do not
// emit that file, so copy it into public/ and point setWorkerUrl() at it (see components/map).
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const pkg = require.resolve("maplibre-gl/package.json");
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "maplibre");
mkdirSync(out, { recursive: true });
copyFileSync(join(dirname(pkg), "dist", "maplibre-gl-worker.mjs"), join(out, "maplibre-gl-worker.mjs"));
