import { describe, expect, it } from "vitest";

import { PLACES } from "../gazetteer";
import { constraints } from "../models";
import golden from "./golden/network.json";
import { testNetwork } from "./helpers";

describe("curated network", () => {
  const net = testNetwork();

  it("matches the Python network node for node and service for service", () => {
    const nodes = [...net.nodes.values()].map((x) => [x.id, x.name, x.kind, x.lat, x.lng, x.cities, x.tago_names, x.express, x.intercity, x.hub]);
    expect(nodes).toEqual(golden.nodes);
    const services = net.services.map((s) => [
      s.id,
      s.line_id,
      s.mode,
      s.line,
      s.stops,
      s.speed_kmh,
      s.detour,
      s.dwell_min,
      s.headway_min,
      s.first,
      s.last,
      s.departures,
      s.fare_base,
      s.fare_per_km,
      s.flat_fare,
      s.trip_prefix,
      s.number_base,
      s.tags,
    ]);
    expect(services).toEqual(golden.services);
  });

  it("every gazetteer city except islands has a terminal or station", () => {
    for (const [name, p] of PLACES) {
      if (p.tags.includes("island")) continue;
      expect(net.byCity.get(name)?.length ?? 0, name).toBeGreaterThan(0);
    }
  });

  it("uses real track geometry where the path data has it", () => {
    const ride = (net.ridesFrom.get("rail:서울") ?? []).find((r) => r.service.id === "ktx-gyeongbu:down" && r.service.stops[r.j] === "rail:부산")!;
    expect(net.rideShaped(ride)).toBe(true);
    expect(net.ridePath(ride).length).toBeGreaterThan(100);
    expect(net.rideKm(ride)).toBeGreaterThan(380);
  });

  it("city-level places link to their own stations without movement", () => {
    const links = net.links(PLACES.get("경주")!, constraints());
    expect(links.filter((l) => l.mode === null).map((l) => l.node.id)).toEqual(expect.arrayContaining(["rail:경주", "bus:경주"]));
    expect(links.every((l) => l.mode === null || l.mode === "walk")).toBe(true);
  });
});
