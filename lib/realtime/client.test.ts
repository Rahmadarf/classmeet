import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RealtimeClient, wsUrlFor, type RealtimeEvent, type SocketLike } from "./client";

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  closeArgs: [number?, string?] | null = null;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(code?: number, reason?: string) {
    this.closeArgs = [code, reason];
    this.readyState = 3;
    this.onclose?.({});
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(over: Partial<ConstructorParameters<typeof RealtimeClient>[0]> = {}) {
  const sockets: FakeSocket[] = [];
  const resync = vi.fn();
  const client = new RealtimeClient({
    url: () => "ws://x/ws",
    getToken: async () => "tok",
    onResync: resync,
    createSocket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
    backoffMs: [1000, 2000, 4000],
    jitter: () => 0.5,
    idleCloseMs: 100,
    ...over,
  });
  return { client, sockets, resync };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

describe("RealtimeClient", () => {
  it("satu koneksi untuk semua pendengar; auth lalu sub berisi seluruh daftar", async () => {
    const { client, sockets } = setup();
    client.subscribe({ table: "posts", event: "*" }, () => {});
    client.subscribe({ table: "payouts", event: "INSERT", teamId: "t1" }, () => {});
    expect(sockets).toHaveLength(1);
    sockets[0].open();
    await flush();
    expect(sockets[0].sent[0]).toEqual({ type: "auth", token: "tok" });
    const sub = sockets[0].sent.find((m) => m.type === "sub") as { subs: unknown[] };
    expect(sub.subs).toEqual([
      { id: 1, table: "posts", event: "*" },
      { id: 2, table: "payouts", event: "INSERT", teamId: "t1" },
    ]);
  });
  it("event dikirim hanya ke pendengar yang id-nya tercantum; pendengar yang galat tidak menghalangi yang lain", async () => {
    const { client, sockets } = setup();
    const a: RealtimeEvent[] = [];
    const b: RealtimeEvent[] = [];
    client.subscribe({ table: "news_feed", event: "INSERT" }, (e) => a.push(e));
    client.subscribe({ table: "news_feed", event: "*" }, () => {
      throw new Error("pendengar rusak");
    });
    client.subscribe({ table: "posts", event: "*" }, (e) => b.push(e));
    sockets[0].open();
    await flush();
    sockets[0].receive({ type: "ready" });
    sockets[0].receive({ type: "event", t: "news_feed", e: "INSERT", nid: "n1", subs: [1, 2] });
    expect(a).toEqual([{ table: "news_feed", eventType: "INSERT", nid: "n1" }]);
    expect(b).toEqual([]);
  });
  it("tambah/berhenti langganan mengirim daftar baru (dikelompokkan)", async () => {
    const { client, sockets } = setup();
    client.subscribe({ table: "posts", event: "*" }, () => {});
    sockets[0].open();
    await flush();
    sockets[0].sent.length = 0;
    const off = client.subscribe({ table: "assets", event: "*" }, () => {});
    await flush();
    expect(sockets[0].sent).toHaveLength(1);
    off();
    await flush();
    const last = sockets[0].sent.at(-1) as { subs: { table: string }[] };
    expect(last.subs.map((s) => s.table)).toEqual(["posts"]);
  });
  it("putus lalu tersambung kembali: backoff, auth ulang, dan onResync setelah 'ready' (bukan pada sambungan pertama)", async () => {
    const { client, sockets, resync } = setup();
    client.subscribe({ table: "posts", event: "*" }, () => {});
    sockets[0].open();
    await flush();
    sockets[0].receive({ type: "ready" });
    expect(resync).not.toHaveBeenCalled();
    sockets[0].drop();
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000); // 1000 x (0.75 + 0.5*0.5) = 1000
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    await flush();
    expect(sockets[1].sent[0]).toEqual({ type: "auth", token: "tok" });
    expect(resync).not.toHaveBeenCalled();
    sockets[1].receive({ type: "ready" });
    expect(resync).toHaveBeenCalledTimes(1);
  });
  it("backoff naik tiap gagal berturut-turut dan kembali ke awal setelah tersambung", async () => {
    const { client, sockets } = setup();
    client.subscribe({ table: "posts", event: "*" }, () => {});
    sockets[0].drop();
    await vi.advanceTimersByTimeAsync(1000);
    sockets[1].drop();
    await vi.advanceTimersByTimeAsync(1999);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(3);
    sockets[2].open();
    await flush();
    sockets[2].receive({ type: "ready" });
    sockets[2].drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets).toHaveLength(4);
  });
  it("server melapor 'resync' → onResync", async () => {
    const { client, sockets, resync } = setup();
    client.subscribe({ table: "posts", event: "*" }, () => {});
    sockets[0].open();
    await flush();
    sockets[0].receive({ type: "ready" });
    sockets[0].receive({ type: "resync" });
    expect(resync).toHaveBeenCalledTimes(1);
  });
  it("koneksi diam melebihi staleMs ditutup lalu disambung ulang; 'hb' menjaga tetap hidup", async () => {
    const { client, sockets } = setup({ staleMs: 4000 });
    client.subscribe({ table: "posts", event: "*" }, () => {});
    sockets[0].open();
    await flush();
    sockets[0].receive({ type: "ready" });
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(1000);
      sockets[0].receive({ type: "hb" });
    }
    expect(sockets[0].closeArgs).toBeNull();
    await vi.advanceTimersByTimeAsync(6000);
    expect(sockets[0].closeArgs?.[1]).toBe("stale");
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets).toHaveLength(2);
  });
  it("tanpa token: koneksi ditutup (tidak mengirim auth kosong)", async () => {
    const { client, sockets } = setup({ getToken: async () => null });
    client.subscribe({ table: "posts", event: "*" }, () => {});
    sockets[0].open();
    await flush();
    expect(sockets[0].sent).toHaveLength(0);
    expect(sockets[0].closeArgs?.[0]).toBe(4401);
  });
  it("pendengar terakhir pergi → koneksi ditutup setelah jeda; pendengar baru sebelum itu membatalkan penutupan", async () => {
    const { client, sockets } = setup({ idleCloseMs: 100 });
    const off = client.subscribe({ table: "posts", event: "*" }, () => {});
    sockets[0].open();
    await flush();
    off();
    await vi.advanceTimersByTimeAsync(50);
    client.subscribe({ table: "assets", event: "*" }, () => {});
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets[0].closeArgs).toBeNull();
    expect(sockets).toHaveLength(1);
  });
  it("refreshAuth mengirim token terbaru saat terbuka", async () => {
    let tok = "lama";
    const { client, sockets } = setup({ getToken: async () => tok });
    client.subscribe({ table: "posts", event: "*" }, () => {});
    sockets[0].open();
    await flush();
    tok = "baru";
    await client.refreshAuth();
    expect(sockets[0].sent.filter((m) => m.type === "auth").map((m) => m.token)).toEqual(["lama", "baru"]);
  });
});

describe("wsUrlFor", () => {
  it("ws untuk http, wss untuk https, path /ws pada origin yang sama", () => {
    expect(wsUrlFor({ protocol: "http:", host: "192.168.1.5:8111" })).toBe("ws://192.168.1.5:8111/ws");
    expect(wsUrlFor({ protocol: "https:", host: "app.contoh.com" })).toBe("wss://app.contoh.com/ws");
  });
});
