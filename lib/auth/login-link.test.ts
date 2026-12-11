import { describe, expect, it } from "vitest";
import {
  FailureLimiter,
  generateLoginToken,
  hashLoginToken,
  isLinkPreviewBot,
  isLoginTokenShape,
  loginLinkUrl,
  originFromHeaders,
} from "./login-link";

describe("token link masuk", () => {
  it("token acak 43 karakter base64url, unik, dan hash-nya SHA-256 hex yang stabil", () => {
    const a = generateLoginToken();
    const b = generateLoginToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(hashLoginToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashLoginToken(a)).toBe(hashLoginToken(a));
    expect(hashLoginToken(a)).not.toBe(hashLoginToken(b));
    expect(hashLoginToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("memeriksa bentuk token", () => {
    expect(isLoginTokenShape(generateLoginToken())).toBe(true);
    expect(isLoginTokenShape("pendek")).toBe(false);
    expect(isLoginTokenShape("a".repeat(44))).toBe(false);
    expect(isLoginTokenShape(`${"a".repeat(42)}!`)).toBe(false);
    expect(isLoginTokenShape(undefined)).toBe(false);
  });
});

describe("originFromHeaders", () => {
  const h = (o: Record<string, string>) => (n: string) => o[n] ?? null;
  it("memakai header forward di belakang tunnel", () => {
    expect(originFromHeaders(h({ "x-forwarded-host": "app.contoh.id", "x-forwarded-proto": "https", host: "localhost:3000" }))).toBe(
      "https://app.contoh.id",
    );
  });
  it("localhost memakai http, host publik tanpa header proto memakai https", () => {
    expect(originFromHeaders(h({ host: "localhost:3000" }))).toBe("http://localhost:3000");
    expect(originFromHeaders(h({ host: "app.contoh.id" }))).toBe("https://app.contoh.id");
    expect(originFromHeaders(h({ "x-forwarded-host": "a.id, b.id", "x-forwarded-proto": "https, http" }))).toBe("https://a.id");
  });
  it("membentuk URL link", () => {
    expect(loginLinkUrl("https://app.contoh.id/", "T".repeat(43))).toBe(`https://app.contoh.id/masuk/${"T".repeat(43)}`);
  });
});

describe("isLinkPreviewBot", () => {
  it("mengenali pratinjau tautan, bukan browser ponsel", () => {
    expect(isLinkPreviewBot("WhatsApp/2.23.20.0 A")).toBe(true);
    expect(isLinkPreviewBot("facebookexternalhit/1.1")).toBe(true);
    expect(isLinkPreviewBot("TelegramBot (like TwitterBot)")).toBe(true);
    expect(isLinkPreviewBot("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36")).toBe(false);
    expect(isLinkPreviewBot(null)).toBe(false);
  });
});

describe("FailureLimiter", () => {
  it("memblokir setelah batas kegagalan dan pulih setelah jendela lewat", () => {
    const l = new FailureLimiter(3, 1000);
    expect(l.blocked("ip", 0)).toBe(false);
    l.fail("ip", 0);
    l.fail("ip", 100);
    expect(l.blocked("ip", 200)).toBe(false);
    l.fail("ip", 200);
    expect(l.blocked("ip", 300)).toBe(true);
    expect(l.blocked("lain", 300)).toBe(false);
    expect(l.blocked("ip", 1250)).toBe(false);
  });
});
