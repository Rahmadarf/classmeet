import { describe, expect, it, vi } from "vitest";
import { createAuthenticator } from "./auth";

const UID = "11111111-1111-4111-8111-111111111111";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function make(handler: (url: string, init: RequestInit) => Response, over = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return handler(String(url), init ?? {});
  }) as unknown as typeof fetch;
  let t = 0;
  const auth = createAuthenticator({
    url: "http://api-gw:8000/",
    anonKey: "ANON",
    serviceKey: "SVC",
    fetchImpl,
    now: () => t,
    ...over,
  });
  return { auth, calls, tick: (ms: number) => (t += ms) };
}

describe("createAuthenticator", () => {
  it("token sah: GoTrue memvalidasi (kunci anon + token pengguna), peran dibaca dengan kunci service", async () => {
    const { auth, calls } = make((url) =>
      url.includes("/auth/v1/user") ? json({ id: UID }) : json([{ role: "team" }]),
    );
    await expect(auth("tok")).resolves.toEqual({ userId: UID, role: "team" });
    expect(calls[0].url).toBe("http://api-gw:8000/auth/v1/user");
    expect(calls[0].init.headers).toMatchObject({ apikey: "ANON", Authorization: "Bearer tok" });
    expect(calls[1].url).toBe(`http://api-gw:8000/rest/v1/profiles?id=eq.${UID}&select=role`);
    expect(calls[1].init.headers).toMatchObject({ apikey: "SVC", Authorization: "Bearer SVC" });
  });
  it("token ditolak GoTrue, id bukan uuid, profil tidak ada, atau peran tak dikenal → null", async () => {
    expect(await make(() => json({ msg: "bad" }, 401)).auth("x")).toBeNull();
    expect(await make(() => json({ id: "bukan-uuid" })).auth("x")).toBeNull();
    expect(await make((u) => (u.includes("/auth/") ? json({ id: UID }) : json([]))).auth("x")).toBeNull();
    expect(
      await make((u) => (u.includes("/auth/") ? json({ id: UID }) : json([{ role: "superadmin" }]))).auth(
        "x",
      ),
    ).toBeNull();
    expect(
      await make((u) => (u.includes("/auth/") ? json({ id: UID }) : json({}, 500))).auth("x"),
    ).toBeNull();
  });
  it("galat jaringan tidak dilempar: null", async () => {
    const auth = createAuthenticator({
      url: "http://x",
      anonKey: "a",
      serviceKey: "s",
      fetchImpl: (async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });
    await expect(auth("x")).resolves.toBeNull();
  });
  it("hasil di-cache per token selama cacheMs, lalu divalidasi ulang", async () => {
    const { auth, calls, tick } = make(
      (u) => (u.includes("/auth/") ? json({ id: UID }) : json([{ role: "admin" }])),
      { cacheMs: 1000 },
    );
    await auth("tok");
    await auth("tok");
    expect(calls).toHaveLength(2);
    tick(1500);
    await auth("tok");
    expect(calls).toHaveLength(4);
  });
  it("kegagalan tidak di-cache (token yang kemudian sah diterima)", async () => {
    let ok = false;
    const { auth } = make((u) =>
      u.includes("/auth/") ? (ok ? json({ id: UID }) : json({}, 401)) : json([{ role: "team" }]),
    );
    expect(await auth("tok")).toBeNull();
    ok = true;
    expect(await auth("tok")).toEqual({ userId: UID, role: "team" });
  });
});
