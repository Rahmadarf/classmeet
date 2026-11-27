import { describe, expect, it } from "vitest";
import { nameKey } from "./members";
import { provisionTeam, type ServiceClient, type TeamPool } from "./team-provision";

type Call = { table: string; op: string; row?: unknown };

/** Klien service palsu: mencatat panggilan, dengan kegagalan yang bisa diatur per tabel. */
function fakeService(opts: { failTable?: string; failUser?: boolean } = {}) {
  const calls: Call[] = [];
  const svc = {
    auth: {
      admin: {
        createUser: async () =>
          opts.failUser
            ? { data: { user: null }, error: { message: "boom" } }
            : { data: { user: { id: "u-1" } }, error: null },
        deleteUser: async () => {
          calls.push({ table: "auth", op: "deleteUser" });
          return { error: null };
        },
      },
    },
    from: (table: string) => ({
      insert: async (row: unknown) => {
        calls.push({ table, op: "insert", row });
        return { error: table === opts.failTable ? { message: "gagal" } : null };
      },
      delete: () => ({
        eq: async () => {
          calls.push({ table, op: "delete" });
          return { error: null };
        },
      }),
    }),
  } as unknown as ServiceClient;
  return { svc, calls };
}

const pool = (): TeamPool => ({
  names: new Set([nameKey("Tim 1")]),
  shortCodes: new Set(["ABC234"]),
  usernames: ["tim1", "tim7"],
});

describe("provisionTeam", () => {
  it("membuat profil, tim, dan audit; nomor username lanjut dari yang terbesar; pool diperbarui", async () => {
    const { svc, calls } = fakeService();
    const p = pool();
    const r = await provisionTeam(svc, "admin-1", "  Tim   2 ", p);
    expect(r).toMatchObject({ ok: true, id: "u-1", name: "Tim 2", username: "tim8" });
    expect(calls.map((c) => `${c.table}:${c.op}`)).toEqual(["profiles:insert", "teams:insert", "audit_log:insert"]);
    expect(p.names.has("tim 2")).toBe(true);
    expect(p.usernames).toContain("tim8");
    expect(p.shortCodes.size).toBe(2);
  });
  it("dua tim berurutan mendapat username berbeda", async () => {
    const { svc } = fakeService();
    const p = pool();
    const a = await provisionTeam(svc, "a", "Tim 2", p);
    const b = await provisionTeam(svc, "a", "Tim 3", p);
    expect(a.ok && b.ok && a.username !== b.username).toBe(true);
  });
  it("menolak nama yang sudah ada (tanpa membedakan huruf dan spasi) dan nama di luar 2–40 huruf", async () => {
    const { svc, calls } = fakeService();
    expect(await provisionTeam(svc, "a", " tim   1", pool())).toMatchObject({ ok: false, code: "team_name_taken" });
    expect(await provisionTeam(svc, "a", "T", pool())).toMatchObject({ ok: false, code: "invalid_input" });
    expect(await provisionTeam(svc, "a", "x".repeat(41), pool())).toMatchObject({ ok: false, code: "invalid_input" });
    expect(calls).toEqual([]);
  });
  it("akun Auth gagal: tidak ada baris yang dibuat", async () => {
    const { svc, calls } = fakeService({ failUser: true });
    const r = await provisionTeam(svc, "a", "Tim 2", pool());
    expect(r).toMatchObject({ ok: false, retryable: true });
    expect(calls).toEqual([]);
  });
  it("baris tim gagal: yang sudah dibuat dibatalkan dan pool tidak berubah", async () => {
    const { svc, calls } = fakeService({ failTable: "teams" });
    const p = pool();
    const r = await provisionTeam(svc, "a", "Tim 2", p);
    expect(r).toMatchObject({ ok: false });
    expect(calls.map((c) => `${c.table}:${c.op}`)).toEqual([
      "profiles:insert",
      "teams:insert",
      "teams:delete",
      "profiles:delete",
      "auth:deleteUser",
    ]);
    expect(p.names.has("tim 2")).toBe(false);
  });
});
