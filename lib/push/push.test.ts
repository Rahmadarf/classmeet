import { describe, expect, it, vi } from "vitest";
import { vapidFromEnv, vapidSubject } from "./config";
import { buildAlarmPayload, buildTestPayload, pushTopic, type DueAlarm } from "./payload";
import { PushScheduler, type SchedulerDeps } from "./scheduler";

const due = (over: Partial<DueAlarm> = {}): DueAlarm => ({
  roundId: "11111111-2222-3333-4444-555555555555",
  postId: "p1",
  guardId: "g1",
  postName: "Pos 3 · Lempar Tangkap",
  kind: "end",
  n: 1,
  ...over,
});

describe("buildAlarmPayload", () => {
  it("waktu habis pertama: ajakan menetapkan juara, tag per ronde, tanpa data pribadi", () => {
    const p = buildAlarmPayload(due());
    expect(p.title).toBe("Waktu habis · Pos 3");
    expect(p.body).toBe("Tetapkan juara sekarang.");
    expect(p.tag).toBe("pos-round-11111111-2222-3333-4444-555555555555");
    expect(p.url).toBe("/guard/scan");
    expect(p.kind).toBe("end");
    expect(JSON.stringify(p)).not.toContain("Lempar"); // nama game tidak ikut, hanya label pos
  });
  it("pengulangan menyebut urutan; peringatan awal berbeda", () => {
    expect(buildAlarmPayload(due({ n: 4 })).body).toBe("Belum ditanggapi (4/10). Buka halaman pos.");
    const pre = buildAlarmPayload(due({ kind: "prewarn", n: 0 }));
    expect(pre.title).toBe("Sisa 1 menit · Pos 3");
    expect(pre.kind).toBe("prewarn");
  });
  it("nama tanpa nomor memakai label umum; push tes", () => {
    expect(buildAlarmPayload(due({ postName: "Tanpa nomor" })).title).toBe("Waktu habis · Pos");
    expect(buildTestPayload().kind).toBe("test");
  });
  it("topik push maksimal 32 karakter", () => {
    expect(pushTopic("11111111-2222-3333-4444-555555555555")).toBe("11111111222233334444555555555555");
    expect(pushTopic("11111111-2222-3333-4444-555555555555")).toHaveLength(32);
  });
});

describe("konfigurasi VAPID", () => {
  it("null bila kunci belum lengkap; memakai kunci publik NEXT_PUBLIC sebagai cadangan", () => {
    expect(vapidFromEnv({})).toBeNull();
    expect(vapidFromEnv({ VAPID_PUBLIC_KEY: "pub" })).toBeNull();
    expect(vapidFromEnv({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv" })?.publicKey).toBe("pub");
  });
  it("subjek: VAPID_SUBJECT valid, lalu alamat publik, lalu generik (bukan email pribadi)", () => {
    expect(vapidSubject({ VAPID_SUBJECT: "mailto:panitia@contoh.id" })).toBe("mailto:panitia@contoh.id");
    expect(vapidSubject({ VAPID_SUBJECT: "bukan-valid", CLASSMEET_PUBLIC_HOSTS: "app.contoh.id,lain.id" })).toBe("https://app.contoh.id");
    expect(vapidSubject({})).toBe("mailto:noreply@classmeet.invalid");
    expect(vapidSubject({ CLASSMEET_PUBLIC_HOSTS: "localhost" })).toBe("mailto:noreply@classmeet.invalid");
  });
});

describe("PushScheduler.tick", () => {
  const sub = (n: number) => ({ endpoint: `https://p.test/${n}`, p256dh: "k", auth: "a" });
  function deps(over: Partial<SchedulerDeps> = {}): SchedulerDeps {
    return {
      fetchDue: async () => [due()],
      subscriptionsFor: async () => [sub(1), sub(2)],
      send: async () => "ok",
      drop: async () => {},
      log: () => {},
      ...over,
    };
  }

  it("mengirim ke semua HP guard dan menghitung yang terkirim", async () => {
    const send = vi.fn(async () => "ok" as const);
    const n = await new PushScheduler(deps({ send })).tick();
    expect(n).toBe(2);
    expect(send).toHaveBeenCalledTimes(2);
    expect(((send.mock.calls[0] as unknown[])[1] as { title: string }).title).toBe("Waktu habis · Pos 3");
  });

  it("membuang langganan yang sudah mati, galat sementara tidak membuang", async () => {
    const drop = vi.fn(async () => {});
    let call = 0;
    const send = vi.fn(async () => (++call === 1 ? ("gone" as const) : ("error" as const)));
    const n = await new PushScheduler(deps({ send, drop })).tick();
    expect(n).toBe(0);
    expect(drop).toHaveBeenCalledTimes(1);
    expect(drop).toHaveBeenCalledWith("https://p.test/1");
  });

  it("tanpa alarm jatuh tempo tidak mengirim apa pun; guard tanpa langganan dicatat", async () => {
    const send = vi.fn(async () => "ok" as const);
    expect(await new PushScheduler(deps({ fetchDue: async () => [], send })).tick()).toBe(0);
    const log = vi.fn();
    expect(await new PushScheduler(deps({ subscriptionsFor: async () => [], send, log })).tick()).toBe(0);
    expect(log).toHaveBeenCalled();
  });

  it("galat satu alarm tidak menghentikan alarm lain, galat database tidak melempar", async () => {
    const send = vi.fn(async () => "ok" as const);
    let first = true;
    const d = deps({
      fetchDue: async () => [due({ roundId: "a" }), due({ roundId: "b" })],
      subscriptionsFor: async () => {
        if (first) {
          first = false;
          throw new Error("db");
        }
        return [sub(1)];
      },
      send,
    });
    expect(await new PushScheduler(d).tick()).toBe(1);
    const log = vi.fn();
    await expect(new PushScheduler(deps({ fetchDue: async () => Promise.reject(new Error("putus")), log })).tick()).resolves.toBe(0);
    expect(log).toHaveBeenCalled();
  });

  it("putaran tidak tumpang tindih", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const fetchDue = vi.fn(async () => {
      await gate;
      return [due()];
    });
    const s = new PushScheduler(deps({ fetchDue }));
    const first = s.tick();
    expect(await s.tick()).toBe(0); // putaran kedua dilewati selama yang pertama berjalan
    release();
    expect(await first).toBe(2);
    expect(fetchDue).toHaveBeenCalledTimes(1);
  });
});
