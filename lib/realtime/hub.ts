import {
  canSubscribe,
  eventMatches,
  parseClientMessage,
  type NotifyPayload,
  type Role,
  type ServerMessage,
  type Subscription,
} from "./protocol";

/** Siapa yang terhubung (hasil memvalidasi token akses ke GoTrue + membaca peran). */
export type Identity = { userId: string; role: Role };

/** Soket minimal yang dibutuhkan hub (adaptor `ws` di server/index.ts, tiruan di tes). */
export interface HubSocket {
  readonly open: boolean;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  /** Kirim ping tingkat WebSocket (menjaga proxy/Cloudflare tidak memutus koneksi diam); pong dilaporkan lewat `onPong`. */
  ping?(): void;
}

export type HubOptions = {
  authenticate: (token: string) => Promise<Identity | null>;
  /** Jendela penggabungan event (ms): notifikasi kembar dalam jendela yang sama dikirim sekali. */
  batchMs?: number;
  /** Selang detak (ms): pesan `hb` + ping WebSocket. Koneksi yang tidak membalas ping sebelumnya diputus. */
  heartbeatMs?: number;
  /** Batas waktu (ms) menunggu pesan `auth` sejak terhubung. */
  authTimeoutMs?: number;
  maxClients?: number;
};

type Client = {
  socket: HubSocket;
  identity: Identity | null;
  subs: Subscription[];
  queue: Promise<void>;
  waitingPong: boolean;
  authTimer: ReturnType<typeof setTimeout> | null;
};

export type HubConnection = {
  /** Panggil dengan setiap pesan teks dari browser. */
  onMessage(raw: string): void;
  onPong(): void;
  onClose(): void;
};

/**
 * Pusat penerusan: menerima notifikasi dari database (`ingest`) lalu meneruskannya ke browser yang berlangganan. Hub tidak tahu
 * soal WebSocket atau Postgres, jadi semua logika (auth, izin, penyaring tim, penggabungan, detak) bisa diuji murni.
 */
export class RealtimeHub {
  private readonly clients = new Set<Client>();
  private readonly pending = new Map<string, NotifyPayload>();
  private batchTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private readonly batchMs: number;
  private readonly heartbeatMs: number;
  private readonly authTimeoutMs: number;
  private readonly maxClients: number;

  constructor(private readonly opts: HubOptions) {
    this.batchMs = opts.batchMs ?? 100;
    this.heartbeatMs = opts.heartbeatMs ?? 25_000;
    this.authTimeoutMs = opts.authTimeoutMs ?? 10_000;
    this.maxClients = opts.maxClients ?? 2000;
  }

  start() {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => this.heartbeat(), this.heartbeatMs);
    this.heartbeatTimer.unref?.();
  }

  stop() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.batchTimer) clearTimeout(this.batchTimer);
    this.heartbeatTimer = null;
    this.batchTimer = null;
    for (const c of this.clients) {
      if (c.authTimer) clearTimeout(c.authTimer);
      c.socket.close(1001, "server stopping");
    }
    this.clients.clear();
  }

  get size() {
    return this.clients.size;
  }

  /** Soket baru dari browser. Mengembalikan penangan untuk dihubungkan ke event soket. */
  attach(socket: HubSocket): HubConnection {
    if (this.clients.size >= this.maxClients) {
      socket.close(1013, "too many connections");
      return { onMessage() {}, onPong() {}, onClose() {} };
    }
    const client: Client = {
      socket,
      identity: null,
      subs: [],
      queue: Promise.resolve(),
      waitingPong: false,
      authTimer: null,
    };
    client.authTimer = setTimeout(() => {
      if (!client.identity) socket.close(4401, "auth timeout");
    }, this.authTimeoutMs);
    client.authTimer.unref?.();
    this.clients.add(client);
    return {
      onMessage: (raw) => {
        // Pesan diproses berurutan: `sub` yang menyusul `auth` menunggu auth selesai.
        client.queue = client.queue.then(() => this.handle(client, raw)).catch(() => undefined);
      },
      onPong: () => {
        client.waitingPong = false;
      },
      onClose: () => {
        if (client.authTimer) clearTimeout(client.authTimer);
        this.clients.delete(client);
      },
    };
  }

  /** Notifikasi dari database. Digabung dengan yang kembar lalu dikirim pada akhir jendela `batchMs`. */
  ingest(p: NotifyPayload) {
    this.pending.set(`${p.t}|${p.e}|${p.tid ?? ""}|${p.nid ?? ""}`, p);
    if (!this.batchTimer) {
      this.batchTimer = setTimeout(() => this.flush(), this.batchMs);
      this.batchTimer.unref?.();
    }
  }

  /** Kirim semua yang tertunda sekarang (dipanggil timer; terbuka untuk tes). */
  flush() {
    if (this.batchTimer) clearTimeout(this.batchTimer);
    this.batchTimer = null;
    const events = [...this.pending.values()];
    this.pending.clear();
    for (const p of events) {
      for (const c of this.clients) {
        if (!c.identity) continue;
        const subs = c.subs.filter((s) => eventMatches(s, p)).map((s) => s.id);
        if (subs.length === 0) continue;
        this.send(c, {
          type: "event",
          t: p.t,
          e: p.e,
          ...(p.tid ? { tid: p.tid } : {}),
          ...(p.nid ? { nid: p.nid } : {}),
          subs,
        });
      }
    }
  }

  /** Beri tahu semua klien yang sudah masuk bahwa notifikasi mungkin terlewat (koneksi database putus lalu tersambung lagi). */
  resync() {
    this.pending.clear();
    for (const c of this.clients) if (c.identity) this.send(c, { type: "resync" });
  }

  private heartbeat() {
    for (const c of this.clients) {
      if (c.waitingPong) {
        c.socket.close(1001, "ping timeout");
        this.clients.delete(c);
        continue;
      }
      if (c.socket.ping) {
        c.waitingPong = true;
        try {
          c.socket.ping();
        } catch {
          // soket sudah mati; ditangani saat close
        }
      }
      if (c.identity) this.send(c, { type: "hb" });
    }
  }

  private send(c: Client, msg: ServerMessage) {
    if (!c.socket.open) return;
    try {
      c.socket.send(JSON.stringify(msg));
    } catch {
      // soket sedang menutup
    }
  }

  private async handle(c: Client, raw: string) {
    const msg = parseClientMessage(raw);
    if (!msg) return this.send(c, { type: "error", code: "invalid" });
    if (msg.type === "auth") {
      const identity = await this.opts.authenticate(msg.token).catch(() => null);
      if (!identity) {
        this.send(c, { type: "error", code: "unauthenticated" });
        c.socket.close(4401, "unauthenticated");
        return;
      }
      const changedUser = c.identity && c.identity.userId !== identity.userId;
      c.identity = identity;
      // Token baru (mis. diperbarui): pertahankan langganan yang masih diizinkan.
      c.subs = changedUser ? [] : c.subs.filter((s) => canSubscribe(identity.role, identity.userId, s));
      if (c.authTimer) clearTimeout(c.authTimer);
      c.authTimer = null;
      return this.send(c, { type: "ready" });
    }
    if (!c.identity) return this.send(c, { type: "error", code: "unauthenticated" });
    // Seluruh daftar langganan diganti sekaligus; satu yang tidak diizinkan menolak seluruh pesan.
    const { userId, role } = c.identity;
    if (!msg.subs.every((s) => canSubscribe(role, userId, s)))
      return this.send(c, { type: "error", code: "forbidden" });
    c.subs = msg.subs;
  }
}
