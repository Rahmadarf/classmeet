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
