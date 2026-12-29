import { describe, expect, it } from "vitest";

import { pyRound } from "../pymath";
import { seed32, sha1Hex } from "../sha1";
import { atKst, kstDay, parseIso, toIso } from "../time";

describe("python-compatible helpers", () => {
  it("sha1 matches hashlib", () => {
    expect(sha1Hex("ktx-gyeongbu")).toBe("317c47f89ac25f85df8d24ccbf3192d527faed3c");
    expect(sha1Hex("city_bus|37.5547,126.9707|한글")).toBe("bb8a13b71064ef6121853f517572aa32e4a33c2c");
    expect(sha1Hex("x".repeat(70))).toBe("bbaad84b42630a80b935ff83a4804512d8ef59f3");
    expect(seed32("ktx-gyeongbu")).toBe(0x317c47f8);
  });

  it("round half to even", () => {
    expect([0.5, 1.5, 2.5, 3.5, 2.4999, 2.5001].map(pyRound)).toEqual([0, 2, 2, 4, 2, 3]);
  });

  it("KST calendar math", () => {
    const t = parseIso("2026-11-02T08:00:00+09:00");
    expect(toIso(t)).toBe("2026-11-02T08:00:00+09:00");
    expect(parseIso("2026-11-02T08:00:00")).toBe(t); // naive = KST
    expect(parseIso("2026-11-01T23:00:00Z")).toBe(t);
    expect(atKst(kstDay(t), 7 * 60)).toBe(parseIso("2026-11-02T07:00:00+09:00"));
    expect(kstDay(parseIso("2026-11-02T00:30:00+09:00"))).toBe(kstDay(t));
  });
});
