import { describe, expect, it } from "vitest";
import { FLURRY_FLIPS, MAX_SINGLE_FLIPS, createJudiSounds, flipSchedule } from "./sounds";

/** AudioContext tiruan yang hanya menghitung simpul yang dibuat. */
function fakeContext(initial: "suspended" | "running" = "suspended") {
  const made = { oscillators: 0, sources: 0, gains: 0, filters: 0, started: 0 };
  const ctx = {
    state: initial as AudioContextState,
    currentTime: 1,
    sampleRate: 8000,
    destination: {},
    resume: async () => {
      ctx.state = "running";
    },
    close: async () => {
      ctx.state = "closed";
    },
    createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
    createBufferSource: () => {
      made.sources++;
      return {
        buffer: null,
        connect: () => undefined,
        start: () => void made.started++,
        stop: () => undefined,
      };
    },
    createBiquadFilter: () => {
      made.filters++;
      return {
        type: "",
        Q: { value: 0 },
        frequency: { setValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined },
        connect: () => undefined,
      };
    },
    createOscillator: () => {
      made.oscillators++;
      return {
        type: "",
        frequency: { setValueAtTime: () => undefined },
        connect: () => undefined,
        start: () => void made.started++,
        stop: () => undefined,
      };
    },
    createGain: () => {
      made.gains++;
      return {
        gain: { setValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined },
        connect: () => undefined,
      };
    },
  };
  return { ctx, made };
}

describe("jadwal bunyi flip", () => {
  it("sedikit kartu: satu per satu; banyak kartu: satu rentetan tetap", () => {
    expect(flipSchedule(0)).toEqual([]);
    expect(flipSchedule(1)).toHaveLength(1);
    expect(flipSchedule(MAX_SINGLE_FLIPS)).toHaveLength(MAX_SINGLE_FLIPS);
    expect(flipSchedule(MAX_SINGLE_FLIPS + 1)).toHaveLength(FLURRY_FLIPS);
    expect(flipSchedule(52)).toHaveLength(FLURRY_FLIPS);
  });
  it("waktu naik dan nada wajar", () => {
    for (const n of [3, 52]) {
      const s = flipSchedule(n);
      for (let i = 1; i < s.length; i++) expect(s[i].at).toBeGreaterThan(s[i - 1].at);
      for (const x of s) expect(x.pitch).toBeGreaterThan(0.8);
    }
  });
});

describe("suara layar kartu", () => {
  it("terkunci: tidak berbunyi dan tidak melempar; unlock membukanya", async () => {
    const { ctx, made } = fakeContext("suspended");
    const s = createJudiSounds(() => ctx as unknown as AudioContext);
    expect(s.state()).toBe("locked");
    s.flip(3);
    s.check();
    expect(made.started).toBe(0);
    s.unlock();
    await Promise.resolve();
    expect(s.state()).toBe("ready");
  });
  it("check = dua nada naik (masing-masing dengan harmonik)", () => {
    const { ctx, made } = fakeContext("running");
    const s = createJudiSounds(() => ctx as unknown as AudioContext);
    s.check();
    expect(made.oscillators).toBe(4);
    expect(made.sources).toBe(0);
  });
  it("flip satu kartu = derau + ketukan; banyak kartu = rentetan", () => {
    const one = fakeContext("running");
    createJudiSounds(() => one.ctx as unknown as AudioContext).flip(1);
    expect(one.made.sources).toBe(1);
    expect(one.made.oscillators).toBe(1);
    const many = fakeContext("running");
    createJudiSounds(() => many.ctx as unknown as AudioContext).flip(52);
    expect(many.made.sources).toBe(FLURRY_FLIPS);
  });
  it("tanpa dukungan AudioContext: state unsupported dan semua panggilan aman", () => {
    const s = createJudiSounds(() => {
      throw new Error("tidak ada");
    });
    expect(s.state()).toBe("unsupported");
    expect(() => {
      s.unlock();
      s.flip(2);
      s.check();
      s.dispose();
    }).not.toThrow();
  });
});
