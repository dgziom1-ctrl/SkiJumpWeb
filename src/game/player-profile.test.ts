import { describe, it, expect } from "vitest";
import { normalizeProfile, emptyProgress, applyRewards, rankFor } from "./player-profile";
describe("local player profile", () => {
  it("migrates and validates", () => {
    expect(normalizeProfile(null)).toEqual({ name: "", country: "", sponsor: "", celebration: "none" });
    expect(normalizeProfile({ name: "A\nB", country: "POL", sponsor: "ABC", celebration: "fire" })).toEqual({
      name: "AB",
      country: "POL",
      sponsor: "ABC",
      celebration: "fire",
    });
    expect(normalizeProfile({ name: "x".repeat(40), country: "bad", celebration: "bad" }).celebration).toBe("none");
  });
  it("counts each verified contest once and ranks participation", () => {
    const r = [
      { id: "a", xp: 150, win: true },
      { id: "b", xp: 100, win: false },
    ];
    let p = applyRewards(emptyProgress(), r);
    expect(p).toMatchObject({ xp: 250, wins: 1, contests: 2 });
    p = applyRewards(p, r);
    expect(p.xp).toBe(250);
    expect(rankFor(p.xp).rank.name).toBe("Debiutant");
    expect(rankFor(300).rank.name).toBe("Junior");
  });
});
