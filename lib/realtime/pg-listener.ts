/** Bagian klien `pg` yang dipakai pendengar (tiruan di tes). */
export interface PgClientLike {
  connect(): Promise<unknown>;
  query(sql: string): Promise<unknown>;
  end(): Promise<void>;
  on(event: "notification", cb: (msg: { channel: string; payload?: string }) => void): unknown;
  on(event: "error", cb: (err: Error) => void): unknown;
  on(event: "end", cb: () => void): unknown;
}

export type PgListenerOptions = {
  createClient: () => PgClientLike;
  channel: string;
  onNotify: (payload: string | undefined) => void;
  /** Dipanggil SETIAP kali LISTEN berhasil; `reconnected` true bila ini sambungan ulang (notifikasi mungkin terlewat). */
  onConnected?: (info: { reconnected: boolean }) => void;
  onError?: (err: unknown) => void;
  /** Jeda sebelum mencoba lagi (ms), indeks naik tiap gagal berturut-turut; yang terakhir dipakai seterusnya. */
  backoffMs?: number[];
  /** Selang cek hidup (`select 1`, ms); koneksi diam yang mati diam-diam terdeteksi dari sini. 0 = mati. */
  keepAliveMs?: number;
};

/**
 * Satu koneksi Postgres persisten yang `LISTEN` pada satu kanal, dengan sambung ulang otomatis (database restart, jaringan putus).
 * Tidak pernah melempar ke pemanggil: galat dilaporkan lewat `onError` lalu dicoba lagi, jadi aplikasi tetap hidup walau database
 * belum menyala (klien memakai polling sementara).
 */
export class PgListener {
  private client: PgClientLike | null = null;
  private stopped = true;
  private failures = 0;
  private everConnected = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private keepTimer: ReturnType<typeof setInterval> | null = null;
  private connecting = false;
  private generation = 0;

  constructor(private readonly opts: PgListenerOptions) {}

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    void this.connect();
  }

  async stop() {
    this.stopped = true;
    this.generation++;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.keepTimer) clearInterval(this.keepTimer);
    this.retryTimer = null;
    this.keepTimer = null;
    const c = this.client;
    this.client = null;
    await c?.end().catch(() => undefined);
  }

  get connected() {
    return this.client !== null && !this.connecting;
  }

  private async connect() {
    if (this.stopped || this.connecting) return;
    this.connecting = true;
    const gen = ++this.generation;
    const client = this.opts.createClient();
    const lost = (err?: unknown) => {
      if (gen !== this.generation || this.stopped) return;
      if (err) this.opts.onError?.(err);
      this.drop(client);
    };
    client.on("error", lost);
    client.on("end", () => lost());
    client.on("notification", (m) => {
      if (gen === this.generation && m.channel === this.opts.channel) this.opts.onNotify(m.payload);
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${this.opts.channel}`);
      if (gen !== this.generation || this.stopped) {
        await client.end().catch(() => undefined);
        return;
      }
      this.client = client;
      this.connecting = false;
      const reconnected = this.everConnected;
      this.everConnected = true;
      this.failures = 0;
      this.startKeepAlive(client, gen);
      this.opts.onConnected?.({ reconnected });
    } catch (err) {
      this.connecting = false;
      if (gen === this.generation && !this.stopped) {
        this.opts.onError?.(err);
        this.drop(client);
      } else await client.end().catch(() => undefined);
    }
  }

  private startKeepAlive(client: PgClientLike, gen: number) {
    if (this.keepTimer) clearInterval(this.keepTimer);
    const ms = this.opts.keepAliveMs ?? 30_000;
    if (ms <= 0) return;
    this.keepTimer = setInterval(() => {
      if (gen !== this.generation || this.stopped) return;
      client.query("select 1").catch((err) => {
        if (gen !== this.generation || this.stopped) return;
        this.opts.onError?.(err);
        this.drop(client);
      });
    }, ms);
    this.keepTimer.unref?.();
  }

  private drop(client: PgClientLike) {
    if (this.client === client) this.client = null;
    this.connecting = false;
    this.generation++;
    if (this.keepTimer) clearInterval(this.keepTimer);
    this.keepTimer = null;
    void client.end().catch(() => undefined);
    this.scheduleRetry();
  }

  private scheduleRetry() {
    if (this.stopped || this.retryTimer) return;
    const steps = this.opts.backoffMs ?? [1000, 2000, 5000, 10_000, 30_000];
    const delay = steps[Math.min(this.failures, steps.length - 1)];
    this.failures++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, delay);
    this.retryTimer.unref?.();
  }
}
