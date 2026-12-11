import { describe, expect, it } from "vitest";
import { isAppRole, isPublicPath, ownerRole, ROLE_HOME, ROLE_PREFIX, signedOutDestination } from "./routes";

describe("rute CTF", () => {
  it("publik (pemindai QR sendiri) dan bukan milik peran mana pun, jadi tidak ada di /team", () => {
    expect(isPublicPath("/ctf")).toBe(true);
    expect(isPublicPath("/ctf/c/abc")).toBe(true);
    expect(isPublicPath("/ctfx")).toBe(false);
    expect(ownerRole("/ctf")).toBeNull();
    expect(ownerRole("/ctf/leaderboard")).toBeNull();
    expect(signedOutDestination("/ctf")).toBe("/login");
  });

  it("/submit publik dan bukan milik peran mana pun (pemindai QR, seperti /ctf)", () => {
    expect(isPublicPath("/submit")).toBe(true);
    expect(isPublicPath("/submit/website")).toBe(true);
    expect(isPublicPath("/submit/scratch")).toBe(true);
    expect(isPublicPath("/submitx")).toBe(false);
    expect(ownerRole("/submit/website")).toBeNull();
    expect(signedOutDestination("/submit/website")).toBe("/login");
    // alamat lama di bawah /team tetap milik tim (dialihkan oleh next.config sebelum proxy)
    expect(ownerRole("/team/submit/website")).toBe("team");
  });
  it("beranda tim tetap /team", () => {
    expect(ROLE_HOME.team).toBe("/team");
  });
});

describe("peran pic", () => {
  it("dikenali sebagai peran aplikasi", () => {
    expect(isAppRole("pic")).toBe(true);
    expect(isAppRole("lain")).toBe(false);
  });
  it("punya beranda dan awalan rute sendiri, terpisah dari penjaga", () => {
    expect(ROLE_HOME.pic).toBe("/pic/scan");
    expect(ROLE_PREFIX.pic).toBe("/pic");
    expect(ownerRole("/pic/scan")).toBe("pic");
    expect(ownerRole("/guard/scan")).toBe("guard");
  });
});

describe("rute /masuk (link masuk guard/PIC)", () => {
  it("publik dan bukan milik peran mana pun", () => {
    expect(isPublicPath("/masuk/abc")).toBe(true);
    expect(isPublicPath("/masukx")).toBe(false);
    expect(ownerRole("/masuk/abc")).toBeNull();
  });
});
