import { describe, expect, it } from "vitest";
import { CONTEST_KEYS, CONTESTS, isAiStudioLink, isContestKey, normalizeLink } from "./view";

describe("isAiStudioLink", () => {
  it.each([
    "https://aistudio.google.com/apps/abc123",
    "https://aistudio.google.com/app/prompts/new_chat?model=gemini",
    "https://ai.studio/apps/drive/xyz",
    "https://ai.studio",
    "  https://aistudio.google.com/apps/abc  ",
  ])("menerima %s", (link) => {
    expect(isAiStudioLink(link)).toBe(true);
  });

  it.each([
    "",
    "   ",
    "aistudio.google.com/apps/abc",
    "http://aistudio.google.com/apps/abc",
    "https://evil.com/aistudio.google.com",
    "https://aistudio.google.com.evil.com/x",
    "https://evilaistudio.google.com/x",
    "https://user@aistudio.google.com/x",
    "https://aistudio.google.com:8443/x",
    "https://aistudio.google.com/a b",
    "javascript:alert(1)",
    `https://aistudio.google.com/${"a".repeat(500)}`,
  ])("menolak %j", (link) => {
    expect(isAiStudioLink(link)).toBe(false);
  });
});

describe("normalizeLink", () => {
  it("memangkas spasi dan baris baru di ujung", () => {
    expect(normalizeLink("\n https://ai.studio/x \n")).toBe("https://ai.studio/x");
  });
});

describe("lomba", () => {
  it("setiap kunci punya info", () => {
    for (const key of CONTEST_KEYS) expect(CONTESTS[key].key).toBe(key);
  });
  it("isContestKey hanya menerima kunci yang dikenal", () => {
    expect(isContestKey("scratch")).toBe(true);
    expect(isContestKey("website")).toBe(true);
    expect(isContestKey("lain")).toBe(false);
    expect(isContestKey(undefined)).toBe(false);
  });
});
