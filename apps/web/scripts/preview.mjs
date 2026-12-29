// Serves the static export (out/) the way GitHub Pages does: under NEXT_PUBLIC_BASE_PATH, folder
// index.html, trailing-slash redirects and HTTP range requests (the offline map tiles need them).
//
//   NEXT_PUBLIC_BASE_PATH=/korea-trip-quest pnpm build && NEXT_PUBLIC_BASE_PATH=/korea-trip-quest pnpm preview
//   PORT=4173 by default.

import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";

const root = join(import.meta.dirname, "..", "out");
const base = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
const port = Number(process.env.PORT ?? 4173);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".geojson": "application/geo+json",
  ".pbf": "application/x-protobuf",
  ".gz": "application/gzip",
};

if (!existsSync(root)) {
  console.error("out/ is missing — run `pnpm build` first");
  process.exit(1);
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (base && url.pathname === "/") {
    res.writeHead(302, { Location: `${base}/` });
    return res.end();
  }
  if (!url.pathname.startsWith(`${base}/`)) return notFound(res);
  const rel = normalize(decodeURIComponent(url.pathname.slice(base.length)));
  let file = join(root, rel);
  if (!file.startsWith(root + sep) && file !== root) return notFound(res);
  if (existsSync(file) && statSync(file).isDirectory()) {
    if (!url.pathname.endsWith("/")) {
      res.writeHead(301, { Location: `${url.pathname}/${url.search}` });
      return res.end();
    }
    file = join(file, "index.html");
  }
  if (!existsSync(file)) return notFound(res);

  const size = statSync(file).size;
  const headers = { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Accept-Ranges": "bytes" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, "Content-Length": size });
  createReadStream(file).pipe(res);
}).listen(port, () => console.log(`http://localhost:${port}${base}/`));

function notFound(res) {
  const page = join(root, "404.html");
  res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
  if (existsSync(page)) createReadStream(page).pipe(res);
  else res.end("404");
}
