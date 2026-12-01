import { describe, expect, it } from "vitest";
import {
  cssValue,
  LIMITS,
  MASCOT_POSES,
  parseMascotParam,
  POSE_TRACKS,
  poseForGameState,
  POSE_BUBBLE,
  SETUP_BUBBLES,
  type Joint,
} from "./mascot-poses";

describe("pose maskot", () => {
  const cases = MASCOT_POSES.flatMap((pose) =>
    Object.entries(POSE_TRACKS[pose]).flatMap(([joint, tracks]) =>
      (tracks ?? []).map((t, i) => ({ pose, joint: joint as Joint, t, i })),
    ),
  );

  it("ada keempat pose dan setiap pose menggerakkan semua sendi", () => {
    expect(MASCOT_POSES).toEqual(["wave", "present", "rest", "celebrate"]);
    for (const pose of MASCOT_POSES) {
      expect(Object.keys(POSE_TRACKS[pose]).sort()).toEqual([
        "cloak",
        "head",
        "lElbow",
        "lShoulder",
        "rElbow",
        "rShoulder",
        "root",
      ]);
    }
  });

  it.each(cases)("$pose/$joint#$i: siklus tertutup dan waktu sah", ({ t }) => {
    expect(t.values.length).toBeGreaterThanOrEqual(2);
    expect(t.values[0]).toBe(t.values[t.values.length - 1]); // ulang tanpa lompatan
    expect(t.duration).toBeGreaterThan(0);
    if (t.times) {
      expect(t.times).toHaveLength(t.values.length);
      expect(t.times[0]).toBe(0);
      expect(t.times[t.times.length - 1]).toBe(1);
      for (let i = 1; i < t.times.length; i++) expect(t.times[i]).toBeGreaterThan(t.times[i - 1]);
    }
  });

  it.each(cases.filter((c) => c.joint !== "root" && c.t.prop === "rotate"))(
    "$pose/$joint: sudut dalam batas anatomis",
    ({ joint, t }) => {
      const [lo, hi] = LIMITS[joint as Exclude<Joint, "root">];
      for (const v of t.values) {
        expect(v).toBeGreaterThanOrEqual(lo);
        expect(v).toBeLessThanOrEqual(hi);
      }
    },
  );

  it("napas sesuai karakter pose: wave 3,5 dtk, present 3 dtk, rest 4,5 dtk", () => {
    const period = (p: (typeof MASCOT_POSES)[number]) =>
      POSE_TRACKS[p].root?.find((t) => t.prop === "y")?.duration;
    expect(period("wave")).toBe(3.5);
    expect(period("present")).toBe(3);
    expect(period("rest")).toBe(4.5);
  });

  it("lengan yang diangkat searah: kiri positif, kanan negatif", () => {
    expect(POSE_TRACKS.wave.lShoulder?.[0].values[0]).toBeGreaterThan(20);
    expect(POSE_TRACKS.present.rShoulder?.[0].values[0]).toBeLessThan(-15);
    expect(POSE_TRACKS.celebrate.lShoulder?.[0].values[0]).toBeGreaterThan(40);
    expect(POSE_TRACKS.celebrate.rShoulder?.[0].values[0]).toBeLessThan(-40);
  });
});

describe("pemetaan pose", () => {
  it("status game ke pose", () => {
    expect(poseForGameState("setup")).toBe("wave");
    expect(poseForGameState("open")).toBe("present");
    expect(poseForGameState("paused")).toBe("rest");
    expect(poseForGameState("finished")).toBe("celebrate");
  });
  it("?mascot= hanya menerima nama pose", () => {
    expect(parseMascotParam("rest")).toBe("rest");
    expect(parseMascotParam(["celebrate", "wave"])).toBe("celebrate");
    expect(parseMascotParam("ngawur")).toBeNull();
    expect(parseMascotParam(undefined)).toBeNull();
  });
  it("nilai CSS: y dalam persen", () => {
    expect(cssValue("y", -1.5)).toBe("-1.5%");
    expect(cssValue("rotate", 12)).toBe(12);
    expect(cssValue("scaleY", 1.01)).toBe(1.01);
  });
});

describe("kalimat balon", () => {
  it("setup punya beberapa sapaan pendek yang tidak kembar", () => {
    expect(SETUP_BUBBLES.length).toBeGreaterThanOrEqual(2);
    expect(new Set(SETUP_BUBBLES).size).toBe(SETUP_BUBBLES.length);
    for (const t of SETUP_BUBBLES) expect(t.length).toBeLessThanOrEqual(28);
  });
  it("tiap pose selain wave punya satu kalimat singkat", () => {
    expect(Object.keys(POSE_BUBBLE).sort()).toEqual(["celebrate", "present", "rest"]);
    for (const t of Object.values(POSE_BUBBLE)) {
      expect(t.length).toBeGreaterThan(0);
      expect(t.length).toBeLessThanOrEqual(30);
    }
  });
});
