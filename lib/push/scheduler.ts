import { buildAlarmPayload, type AlarmPayload, type DueAlarm } from "./payload";
import type { PushSub, SendResult } from "./send";

/**
 * Penjadwal alarm timer pos: tiap `intervalMs` ia meminta database alarm yang jatuh tempo (`pos_alarm_due`; database menandainya terkirim, jadi aman
 * walau ada dua proses) lalu mengirim push ke semua HP guard pos itu dan membuang langganan yang sudah mati. Dependensi disuntikkan supaya bisa diuji
 * tanpa jaringan. Satu putaran tidak boleh tumpang tindih; galat satu alarm/HP tidak menghentikan yang lain.
 */
export type SchedulerDeps = {
  fetchDue: () => Promise<DueAlarm[]>;
  subscriptionsFor: (userId: string) => Promise<PushSub[]>;
  send: (sub: PushSub, payload: AlarmPayload, roundId: string) => Promise<SendResult>;
  drop: (endpoint: string) => Promise<void>;
  log?: (msg: string) => void;
};

export class PushScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private deps: SchedulerDeps,
    private intervalMs = 5000,
  ) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Satu putaran; mengembalikan jumlah push terkirim (untuk pengujian). */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let sent = 0;
    try {
      const due = await this.deps.fetchDue();
      for (const alarm of due) {
        try {
          const subs = await this.deps.subscriptionsFor(alarm.guardId);
          const payload = buildAlarmPayload(alarm);
          if (subs.length === 0) this.deps.log?.(`alarm ${alarm.kind} #${alarm.n} (${alarm.postName}): guard belum punya langganan push`);
          for (const sub of subs) {
            const res = await this.deps.send(sub, payload, alarm.roundId);
            if (res === "ok") sent++;
            else if (res === "gone") await this.deps.drop(sub.endpoint);
            else this.deps.log?.(`push gagal terkirim (${alarm.postName})`);
          }
        } catch (e) {
          this.deps.log?.(`alarm ${alarm.roundId} gagal diproses: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } catch (e) {
      this.deps.log?.(`pemeriksaan alarm gagal: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.running = false;
    }
    return sent;
  }
}
