import { describe, expect, it } from "vitest";
import {
  describePrizes,
  describeRules,
  digitsOnly,
  draftFromStored,
  emptyDraft,
  isConfigured,
  parseRulesDraft,
  rulesChanged,
} from "./post-rules";

const draft = (over: Partial<ReturnType<typeof emptyDraft>> = {}) => ({
  maxTeams: "3",
  timer: true,
  minutes: "5",
  prizes: ["50000", "20000"],
  ...over,
});

describe("parseRulesDraft", () => {
  it("menerima aturan yang lengkap", () => {
    const r = parseRulesDraft(draft());
    expect(r).toEqual({ ok: true, rules: { maxTeams: 3, durationMinutes: 5, prizes: [50000, 20000] } });
  });

  it("tanpa timer: menit diabaikan dan hasilnya null", () => {
    const r = parseRulesDraft(draft({ timer: false, minutes: "" }));
    expect(r).toEqual({ ok: true, rules: { maxTeams: 3, durationMinutes: null, prizes: [50000, 20000] } });
    expect(parseRulesDraft(draft({ timer: false, minutes: "999" })).ok).toBe(true);
  });

  it("dengan timer, menit kosong tetap ditolak", () => {
    expect(parseRulesDraft(draft({ timer: true, minutes: "" })).ok).toBe(false);
  });

  it("menolak kuota di luar 1..50 atau kosong", () => {
    for (const v of ["", "0", "51", "2.5", "abc"]) {
      const r = parseRulesDraft(draft({ maxTeams: v }));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/Kuota tim/);
    }
  });

  it("menolak batas waktu di luar 1..120 menit", () => {
    for (const v of ["", "0", "121"]) {
      const r = parseRulesDraft(draft({ minutes: v }));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/Batas waktu/);
    }
  });

  it("menolak hadiah kosong, nol, atau terlalu banyak juara", () => {
    const empty = parseRulesDraft(draft({ prizes: ["50000", ""] }));
    expect(empty).toEqual({ ok: false, error: "Hadiah Juara 2 harus lebih dari Rp 0." });
    expect(parseRulesDraft(draft({ prizes: ["0"] })).ok).toBe(false);
    expect(parseRulesDraft(draft({ prizes: [] })).ok).toBe(false);
    expect(parseRulesDraft(draft({ maxTeams: "8", prizes: ["1", "2", "3", "4", "5"] })).ok).toBe(false);
  });

  it("jumlah juara tidak boleh melebihi kuota tim", () => {
    const r = parseRulesDraft(draft({ maxTeams: "2", prizes: ["3", "2", "1"] }));
    expect(r).toEqual({ ok: false, error: "Jumlah juara tidak boleh melebihi kuota tim." });
  });

  it("empat juara dengan kuota empat lolos", () => {
    expect(parseRulesDraft(draft({ maxTeams: "4", prizes: ["4", "3", "2", "1"] })).ok).toBe(true);
  });
});

describe("draft, perubahan, dan ringkasan", () => {
  const stored = { maxTeams: 3, durationSec: 300, prizes: [50000, 20000] };

  it("draftFromStored: nilai tersimpan jadi teks; belum diatur jadi draf kosong", () => {
    expect(draftFromStored(stored)).toEqual({ maxTeams: "3", timer: true, minutes: "5", prizes: ["50000", "20000"] });
    expect(draftFromStored({ maxTeams: 2, durationSec: null, prizes: [1000] })).toEqual({
      maxTeams: "2",
      timer: false,
      minutes: "",
      prizes: ["1000"],
    });
    expect(draftFromStored({ maxTeams: null, durationSec: null, prizes: null })).toEqual(emptyDraft());
  });

  it("rulesChanged mendeteksi perubahan apa pun, dan belum diatur selalu dianggap berubah", () => {
    const same = { maxTeams: 3, durationMinutes: 5, prizes: [50000, 20000] };
    expect(rulesChanged(same, stored)).toBe(false);
    expect(rulesChanged({ ...same, maxTeams: 4 }, stored)).toBe(true);
    expect(rulesChanged({ ...same, durationMinutes: 6 }, stored)).toBe(true);
    expect(rulesChanged({ ...same, prizes: [50000] }, stored)).toBe(true);
    expect(rulesChanged({ ...same, prizes: [50000, 20001] }, stored)).toBe(true);
    expect(rulesChanged(same, { maxTeams: null, durationSec: null, prizes: null })).toBe(true);
    // timer dimatikan / dinyalakan
    expect(rulesChanged({ ...same, durationMinutes: null }, stored)).toBe(true);
    expect(rulesChanged({ ...same, durationMinutes: null }, { ...stored, durationSec: null })).toBe(false);
    expect(rulesChanged(same, { ...stored, durationSec: null })).toBe(true);
  });

  it("isConfigured dan describeRules", () => {
    expect(isConfigured(stored)).toBe(true);
    expect(isConfigured({ maxTeams: 3, durationSec: null, prizes: [1] })).toBe(true); // tanpa timer tetap terkonfigurasi
    expect(isConfigured({ maxTeams: null, durationSec: 60, prizes: [1] })).toBe(false);
    expect(isConfigured({ maxTeams: 3, durationSec: 60, prizes: null })).toBe(false);
    expect(describeRules(stored)).toBe("3 tim · 5 menit");
    expect(describeRules({ ...stored, durationSec: 90 })).toBe("3 tim · 1 menit 30 detik");
    expect(describeRules({ ...stored, durationSec: 45 })).toBe("3 tim · 45 detik");
    expect(describeRules({ ...stored, durationSec: null })).toBe("3 tim · tanpa timer");
    expect(describeRules({ maxTeams: null, durationSec: null, prizes: null })).toBeNull();
  });

  it("describePrizes dan digitsOnly", () => {
    expect(describePrizes([50000, 20000])).toEqual(["Juara 1: Rp 50.000", "Juara 2: Rp 20.000"]);
    expect(describePrizes(null)).toEqual([]);
    expect(digitsOnly("Rp 50.000")).toBe("50000");
  });
});
