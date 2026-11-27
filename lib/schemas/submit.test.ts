import { describe, expect, it } from "vitest";
import { setSubmissionOpenSchema, submitLinkSchema } from "./submit";

describe("submitLinkSchema", () => {
  it("menerima link AI Studio dan memangkas spasi", () => {
    const r = submitLinkSchema.parse({
      contest: "scratch",
      url: "  https://aistudio.google.com/apps/abc \n",
    });
    expect(r).toEqual({ contest: "scratch", url: "https://aistudio.google.com/apps/abc" });
  });
  it("menolak host lain, lomba tak dikenal, dan bukan teks", () => {
    expect(submitLinkSchema.safeParse({ contest: "scratch", url: "https://example.com/x" }).success).toBe(
      false,
    );
    expect(submitLinkSchema.safeParse({ contest: "lain", url: "https://ai.studio/x" }).success).toBe(false);
    expect(submitLinkSchema.safeParse({ contest: "website", url: 42 }).success).toBe(false);
    expect(submitLinkSchema.safeParse(null).success).toBe(false);
  });
});

describe("setSubmissionOpenSchema", () => {
  it("menerima lomba dan boolean saja", () => {
    expect(setSubmissionOpenSchema.safeParse({ contest: "website", open: true }).success).toBe(true);
    expect(setSubmissionOpenSchema.safeParse({ contest: "website", open: "ya" }).success).toBe(false);
    expect(setSubmissionOpenSchema.safeParse({ contest: "x", open: true }).success).toBe(false);
  });
});
