import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RealtimeHub, type HubSocket, type Identity } from "./hub";
import type { ServerMessage } from "./protocol";

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";

class FakeSocket implements HubSocket {
  open = true;
  sent: ServerMessage[] = [];
  closed: { code?: number; reason?: string } | null = null;
  pings = 0;
  send(data: string) {
    this.sent.push(JSON.parse(data) as ServerMessage);
  }
  close(code?: number, reason?: string) {
    this.open = false;
    this.closed = { code, reason };
  }
  ping() {
    this.pings++;
  }
  events() {
    return this.sent.filter((m): m is Extract<ServerMessage, { type: "event" }> => m.type === "event");
  }
}

const tokens: Record<string, Identity> = {
  admin: { userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", role: "admin" },
  team1: { userId: T1, role: "team" },
  team2: { userId: T2, role: "team" },
  display: { userId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", role: "display" },
};
const authenticate = vi.fn(async (t: string) => tokens[t] ?? null);

async function connect(hub: RealtimeHub, token: string, subs: unknown[] = []) {
  const socket = new FakeSocket();
  const conn = hub.attach(socket);
  conn.onMessage(JSON.stringify({ type: "auth", token }));
  if (subs.length) conn.onMessage(JSON.stringify({ type: "sub", subs }));
  await vi.advanceTimersByTimeAsync(0);
  return { socket, conn };
}

beforeEach(() => {
  vi.useFakeTimers();
  authenticate.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("auth", () => {
  it("token sah → ready; langganan setelahnya diterima", async () => {
    const hub = new RealtimeHub({ authenticate });
    const { socket } = await connect(hub, "admin", [{ id: 1, table: "posts", event: "*" }]);
    expect(socket.sent[0]).toEqual({ type: "ready" });
    hub.ingest({ t: "posts", e: "UPDATE" });
    await vi.advanceTimersByTimeAsync(150);
    expect(socket.events()).toEqual([{ type: "event", t: "posts", e: "UPDATE", subs: [1] }]);
  });
  it("token tidak sah → error lalu koneksi ditutup", async () => {
    const hub = new RealtimeHub({ authenticate });
    const { socket } = await connect(hub, "palsu");
    expect(socket.sent).toEqual([{ type: "error", code: "unauthenticated" }]);
    expect(socket.closed?.code).toBe(4401);
  });
  it("tanpa auth dalam batas waktu → ditutup; pesan sub sebelum auth ditolak", async () => {
    const hub = new RealtimeHub({ authenticate, authTimeoutMs: 5000 });
    const socket = new FakeSocket();
    const conn = hub.attach(socket);
    conn.onMessage(JSON.stringify({ type: "sub", subs: [{ id: 1, table: "posts", event: "*" }] }));
    await vi.advanceTimersByTimeAsync(0);
    expect(socket.sent).toEqual([{ type: "error", code: "unauthenticated" }]);
    await vi.advanceTimersByTimeAsync(5100);
    expect(socket.closed?.code).toBe(4401);
  });
  it("pesan rusak dijawab invalid tanpa menutup koneksi", async () => {
    const hub = new RealtimeHub({ authenticate });
    const { socket, conn } = await connect(hub, "admin");
    conn.onMessage("bukan json");
    await vi.advanceTimersByTimeAsync(0);
    expect(socket.sent.at(-1)).toEqual({ type: "error", code: "invalid" });
    expect(socket.open).toBe(true);
  });
  it("auth ulang (token baru) mempertahankan langganan yang masih diizinkan", async () => {
    const hub = new RealtimeHub({ authenticate });
    const { socket, conn } = await connect(hub, "team1", [{ id: 1, table: "posts", event: "*" }]);
    conn.onMessage(JSON.stringify({ type: "auth", token: "team1" }));
    await vi.advanceTimersByTimeAsync(0);
    hub.ingest({ t: "posts", e: "INSERT" });
    await vi.advanceTimersByTimeAsync(150);
    expect(socket.events()).toHaveLength(1);
  });
  it("auth ulang sebagai pengguna lain menghapus langganan lama", async () => {
    const hub = new RealtimeHub({ authenticate });
    const { socket, conn } = await connect(hub, "team1", [{ id: 1, table: "posts", event: "*" }]);
    conn.onMessage(JSON.stringify({ type: "auth", token: "team2" }));
    await vi.advanceTimersByTimeAsync(0);
    hub.ingest({ t: "posts", e: "INSERT" });
    await vi.advanceTimersByTimeAsync(150);
    expect(socket.events()).toHaveLength(0);
  });
});

describe("izin payouts dan penyaring tim", () => {
  it("tim hanya menerima hadiah timnya; tim lain tidak; admin menerima semua", async () => {
    const hub = new RealtimeHub({ authenticate });
    const a = await connect(hub, "team1", [{ id: 7, table: "payouts", event: "INSERT", teamId: T1 }]);
    const b = await connect(hub, "team2", [{ id: 7, table: "payouts", event: "INSERT", teamId: T2 }]);
    const c = await connect(hub, "admin", [{ id: 3, table: "payouts", event: "INSERT" }]);
    hub.ingest({ t: "payouts", e: "INSERT", tid: T1 });
    await vi.advanceTimersByTimeAsync(150);
    expect(a.socket.events()).toEqual([{ type: "event", t: "payouts", e: "INSERT", tid: T1, subs: [7] }]);
    expect(b.socket.events()).toHaveLength(0);
    expect(c.socket.events()).toEqual([{ type: "event", t: "payouts", e: "INSERT", tid: T1, subs: [3] }]);
  });
  it("tim yang meminta payouts tanpa penyaring atau milik tim lain ditolak (forbidden) dan tidak menerima apa pun", async () => {
    const hub = new RealtimeHub({ authenticate });
    const a = await connect(hub, "team1", [{ id: 1, table: "payouts", event: "*" }]);
    const b = await connect(hub, "team1", [{ id: 1, table: "payouts", event: "*", teamId: T2 }]);
    expect(a.socket.sent.at(-1)).toEqual({ type: "error", code: "forbidden" });
    expect(b.socket.sent.at(-1)).toEqual({ type: "error", code: "forbidden" });
    hub.ingest({ t: "payouts", e: "INSERT", tid: T2 });
    await vi.advanceTimersByTimeAsync(150);
    expect(a.socket.events()).toHaveLength(0);
    expect(b.socket.events()).toHaveLength(0);
  });
  it("satu langganan terlarang menolak seluruh pesan sub (daftar lama dipertahankan)", async () => {
    const hub = new RealtimeHub({ authenticate });
    const a = await connect(hub, "display", [{ id: 1, table: "posts", event: "*" }]);
    a.conn.onMessage(
      JSON.stringify({
        type: "sub",
        subs: [
          { id: 1, table: "posts", event: "*" },
          { id: 2, table: "payouts", event: "*" },
        ],
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
    hub.ingest({ t: "posts", e: "UPDATE" });
    await vi.advanceTimersByTimeAsync(150);
    expect(a.socket.events()).toEqual([{ type: "event", t: "posts", e: "UPDATE", subs: [1] }]);
  });
});

describe("penggabungan dan pengiriman", () => {
  it("notifikasi kembar dalam satu jendela dikirim sekali; yang berbeda tetap dikirim", async () => {
    const hub = new RealtimeHub({ authenticate, batchMs: 100 });
    const a = await connect(hub, "admin", [
      { id: 1, table: "assets", event: "*" },
      { id: 2, table: "posts", event: "*" },
    ]);
    for (let i = 0; i < 20; i++) hub.ingest({ t: "assets", e: "UPDATE" });
    hub.ingest({ t: "posts", e: "UPDATE" });
    await vi.advanceTimersByTimeAsync(50);
    expect(a.socket.events()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(
      a.socket
        .events()
        .map((e) => e.t)
        .sort(),
    ).toEqual(["assets", "posts"]);
  });
  it("satu notifikasi mengenai beberapa langganan satu klien: satu pesan dengan semua id", async () => {
    const hub = new RealtimeHub({ authenticate });
    const a = await connect(hub, "admin", [
      { id: 4, table: "posts", event: "*" },
      { id: 5, table: "posts", event: "UPDATE" },
      { id: 6, table: "posts", event: "DELETE" },
    ]);
    hub.ingest({ t: "posts", e: "UPDATE" });
    await vi.advanceTimersByTimeAsync(150);
    expect(a.socket.events()).toEqual([{ type: "event", t: "posts", e: "UPDATE", subs: [4, 5] }]);
  });
  it("klien yang belum masuk atau sudah tertutup tidak menerima; klien putus dibuang", async () => {
    const hub = new RealtimeHub({ authenticate });
    const lonely = new FakeSocket();
    hub.attach(lonely);
    const a = await connect(hub, "admin", [{ id: 1, table: "posts", event: "*" }]);
    a.conn.onClose();
    hub.ingest({ t: "posts", e: "UPDATE" });
    await vi.advanceTimersByTimeAsync(150);
    expect(lonely.sent).toHaveLength(0);
    expect(a.socket.events()).toHaveLength(0);
    expect(hub.size).toBe(1);
  });
  it("resync dikirim ke semua klien yang sudah masuk dan membuang notifikasi tertunda", async () => {
    const hub = new RealtimeHub({ authenticate });
    const a = await connect(hub, "admin", [{ id: 1, table: "posts", event: "*" }]);
    hub.ingest({ t: "posts", e: "UPDATE" });
    hub.resync();
    await vi.advanceTimersByTimeAsync(150);
    expect(a.socket.sent.map((m) => m.type)).toEqual(["ready", "resync"]);
  });
});

describe("detak dan batas", () => {
  it("hb + ping tiap selang; klien yang tidak membalas ping diputus pada detak berikutnya", async () => {
    const hub = new RealtimeHub({ authenticate, heartbeatMs: 1000 });
    hub.start();
    const a = await connect(hub, "admin");
    const b = await connect(hub, "admin");
    await vi.advanceTimersByTimeAsync(1000);
    expect(a.socket.pings).toBe(1);
    expect(a.socket.sent.at(-1)).toEqual({ type: "hb" });
    a.conn.onPong();
    await vi.advanceTimersByTimeAsync(1000);
    expect(a.socket.open).toBe(true);
    expect(b.socket.closed?.reason).toBe("ping timeout");
    hub.stop();
  });
  it("melebihi maxClients: sambungan baru ditolak", () => {
    const hub = new RealtimeHub({ authenticate, maxClients: 1 });
    hub.attach(new FakeSocket());
    const s = new FakeSocket();
    hub.attach(s);
    expect(s.closed?.code).toBe(1013);
  });
});
