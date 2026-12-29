import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

import { type Network, buildNetwork } from "../network/graph";
import { RealPaths, type RealPathData } from "../network/paths";
import { SyntheticTimetable, TimetableRouter } from "../network/timetable";
import { Planner } from "../planner";
import { MockProvider } from "../providers/mock";
import { NetworkProvider } from "../providers/network";

const SHAPES = fileURLToPath(new URL("../../../public/network/shapes.json.gz", import.meta.url));

let paths: RealPaths | null = null;
export function realPaths(): RealPaths {
  if (!paths) paths = new RealPaths(JSON.parse(gunzipSync(readFileSync(SHAPES)).toString("utf8")) as RealPathData);
  return paths;
}

let network: Network | null = null;
export function testNetwork(): Network {
  if (!network) network = buildNetwork(realPaths());
  return network;
}

/** The keyless setup: curated network on synthetic timetables plus mock city transit. */
export function offlinePlanner(): Planner {
  const net = testNetwork();
  return new Planner([
    new NetworkProvider(net, new TimetableRouter(new SyntheticTimetable(net))),
    new MockProvider(3, (o, d, m) => net.covers(o, d, m)),
  ]);
}
