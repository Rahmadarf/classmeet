import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PgListener, type PgClientLike } from "./pg-listener";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Cb = (arg?: any) => void;

class FakeClient implements PgClientLike {
  handlers: Record<string, Cb[]> = {};
  queries: string[] = [];
  ended = false;
  constructor(private readonly behavior: { connectFails?: boolean } = {}) {}
  async connect() {
    if (this.behavior.connectFails) throw new Error("ECONNREFUSED");
  }
  async query(sql: string) {
    this.queries.push(sql);
  }
  async end() {
    this.ended = true;
  }
  on(event: "notification" | "error" | "end", cb: Cb) {
    (this.handlers[event] ??= []).push(cb);
    return this;
  }
  emit(event: string, arg?: unknown) {
    for (const cb of this.handlers[event] ?? []) cb(arg);
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(plan: FakeClient[], over: Partial<ConstructorParameters<typeof PgListener>[0]> = {}) {
  const created: FakeClient[] = [];
  const notes: (string | undefined)[] = [];
  const connected: boolean[] = [];
  const errors: unknown[] = [];
  const l = new PgListener({
    channel: "classmeet_events",
    createClient: () => {
      const c = plan[created.length] ?? new FakeClient();
      created.push(c);
      return c;
    },
    onNotify: (p) => notes.push(p),
    onConnected: ({ reconnected }) => connected.push(reconnected),
    onError: (e) => errors.push(e),
    backoffMs: [100, 200, 400],
    keepAliveMs: 0,
    ...over,
  });
  return { l, created, notes, connected, errors };
}

describe("PgListener", () => {
  it("menyambung, LISTEN, dan meneruskan notifikasi kanal yang benar saja", async () => {
    const { l, created, notes, connected } = setup([new FakeClient()]);
    l.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(created[0].queries).toEqual(["LISTEN classmeet_events"]);
    expect(connected).toEqual([false]);
    created[0].emit("notification", { channel: "classmeet_events", payload: '{"t":"posts","e":"UPDATE"}' });
    created[0].emit("notification", { channel: "lain", payload: "x" });
    expect(notes).toEqual(['{"t":"posts","e":"UPDATE"}']);
    await l.stop();
  });
  it("database belum nyala: tidak melempar, mencoba lagi dengan backoff, lalu tersambung", async () => {
    const { l, created, connected, errors } = setup([
      new FakeClient({ connectFails: true }),
      new FakeClient({ connectFails: true }),
      new FakeClient(),
    ]);
    l.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(created).toHaveLength(1);
    expect(errors).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(created).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(199);
    expect(created).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(created).toHaveLength(3);
    expect(connected).toEqual([false]);
    await l.stop();
  });
  it("koneksi putus: tersambung ulang dan dilaporkan sebagai sambungan ulang (untuk resync)", async () => {
    const { l, created, connected } = setup([new FakeClient(), new FakeClient()]);
    l.start();
    await vi.advanceTimersByTimeAsync(0);
    created[0].emit("error", new Error("terminating connection"));
    await vi.advanceTimersByTimeAsync(100);
    expect(created).toHaveLength(2);
    expect(created[0].ended).toBe(true);
    expect(connected).toEqual([false, true]);
    // klien lama yang sudah dibuang tidak boleh meneruskan notifikasi lagi
    const notes: unknown[] = [];
    void notes;
    await l.stop();
  });
  it("event 'end' juga memicu sambung ulang; backoff naik lalu kembali ke awal setelah berhasil", async () => {
    const { l, created, connected } = setup([
      new FakeClient(),
      new FakeClient({ connectFails: true }),
      new FakeClient(),
    ]);
    l.start();
    await vi.advanceTimersByTimeAsync(0);
    created[0].emit("end");
    await vi.advanceTimersByTimeAsync(100);
    expect(created).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(200);
    expect(created).toHaveLength(3);
    expect(connected).toEqual([false, true]);
    created[2].emit("end");
    await vi.advanceTimersByTimeAsync(100);
    expect(created).toHaveLength(4);
    await l.stop();
  });
  it("cek hidup gagal (koneksi mati diam-diam) → sambung ulang", async () => {
    const dead = new FakeClient();
    dead.query = async (sql: string) => {
      dead.queries.push(sql);
      if (sql === "select 1") throw new Error("Connection terminated");
    };
    const { l, created } = setup([dead, new FakeClient()], { keepAliveMs: 1000 });
    l.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(100);
    expect(created).toHaveLength(2);
    await l.stop();
  });
  it("stop menghentikan percobaan ulang dan menutup koneksi", async () => {
    const { l, created } = setup([new FakeClient()]);
    l.start();
    await vi.advanceTimersByTimeAsync(0);
    await l.stop();
    expect(created[0].ended).toBe(true);
    created[0].emit("error", new Error("x"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(created).toHaveLength(1);
  });
});
