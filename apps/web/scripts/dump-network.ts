// Writes the transit network as JSON for the Python data scripts in scripts/network/
// (OpenStreetMap paths between stops, station coordinate checks).
//
//   pnpm network:dump network.json
//
// The network is built without precomputed paths, so the output does not depend on the file
// those scripts produce.

import { writeFileSync } from "node:fs";

import { buildNetwork } from "../src/engine/network/graph";

const out = process.argv[2];
if (!out) {
  console.error("usage: pnpm network:dump <out.json>");
  process.exit(2);
}

const net = buildNetwork();
const nodes = [...net.nodes.values()].map((n) => ({
  id: n.id,
  name: n.name,
  kind: n.kind,
  lat: n.lat,
  lng: n.lng,
  cities: n.cities,
  tago_names: n.tago_names,
  hub: n.hub,
}));
const services = net.services.map((s) => ({ id: s.id, mode: s.mode, stops: s.stops }));
const neighbours: [string, string, number][] = [];
for (const [a, list] of net.neighbours) for (const [b, km] of list) neighbours.push([a, b.id, km]);

writeFileSync(out, JSON.stringify({ nodes, services, neighbours }));
console.log(`${nodes.length} nodes, ${services.length} services, ${neighbours.length} neighbour pairs → ${out}`);
