import {
  WS_PATH,
  type DbEvent,
  type RealtimeTable,
  type ServerMessage,
  type SubEvent,
  type Subscription,
} from "./protocol";

/** Soket browser minimal (tiruan di tes). */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

/** Isi yang diterima pendengar: hanya SINYAL, tanpa data baris. `tid`/`nid` hanya bila relevan. */
export type RealtimeEvent = { table: RealtimeTable; eventType: DbEvent; tid?: string; nid?: string };

export type ListenerSpec = { table: RealtimeTable; event: SubEvent; teamId?: string };

export type RealtimeClientOptions = {
  url: () => string;
  /** Token akses Supabase sekarang (null bila belum masuk). Dipanggil tiap menyambung. */
  getToken: () => Promise<string | null>;
  /** Dipanggil setelah tersambung KEMBALI (bukan sambungan pertama) atau saat server meminta `resync`: ambil ulang semua data. */
  onResync: () => void;
  createSocket?: (url: string) => SocketLike;
  /** Jeda sambung ulang (ms) per percobaan gagal; yang terakhir dipakai seterusnya. */
  backoffMs?: number[];
  jitter?: () => number;
  /** Bila tidak ada pesan sama sekali selama ini (ms), koneksi dianggap mati dan disambung ulang (server mengirim `hb` tiap 25 dtk). */
  staleMs?: number;
  /** Tunda menutup koneksi setelah pendengar terakhir pergi (ms), supaya pindah halaman tidak memutus-sambung. */
  idleCloseMs?: number;
  now?: () => number;
};

const OPEN = 1;

/**
 * Satu koneksi WebSocket bersama per tab untuk semua pendengar (`useRealtime`). Menyambung saat pendengar pertama muncul, mengirim
 * `auth` lalu `sub`, menyambung ulang dengan backoff (+ acak) bila putus, dan memberi tahu `onResync` setelah tersambung kembali atau
 * bila server melapor notifikasi mungkin terlewat. Hanya sinyal: pendengar biasanya cukup memanggil `invalidateQueries`.
 */
export class RealtimeClient {
  private socket: SocketLike | null = null;
  private ready = false;
  private everReady = false;
  private dropped = false;
  private failures = 0;
  private nextId = 1;
  private readonly listeners = new Map<number, { spec: ListenerSpec; cb: (e: RealtimeEvent) => void }>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private staleTimer: ReturnType<typeof setInterval> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private subTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMessageAt = 0;
  private generation = 0;
  private closedByUs = false;

  constructor(private readonly o: RealtimeClientOptions) {}

  /** Daftarkan pendengar; mengembalikan fungsi untuk berhenti. */
  subscribe(spec: ListenerSpec, cb: (e: RealtimeEvent) => void): () => void {
    const id = this.nextId++;
    this.listeners.set(id, { spec, cb });
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.closedByUs = false;
    if (!this.socket) this.connect();
    else this.scheduleSub();
    return () => {
      this.listeners.delete(id);
      if (this.listeners.size === 0) this.scheduleIdleClose();
      else this.scheduleSub();
    };
  }

  /** Kirim ulang token (mis. sesudah diperbarui). */
  async refreshAuth() {
    if (!this.socket || this.socket.readyState !== OPEN) return;
    const token = await this.o.getToken();
    if (token && this.socket?.readyState === OPEN) this.socket.send(JSON.stringify({ type: "auth", token }));
  }

  get connected() {
    return this.ready;
  }

  close() {
    this.closedByUs = true;
    this.listeners.clear();
    this.teardown();
  }

  private connect() {
    if (this.socket || this.closedByUs) return;
    const gen = ++this.generation;
    const make = this.o.createSocket ?? ((u: string) => new WebSocket(u) as unknown as SocketLike);
    let socket: SocketLike;
    try {
      socket = make(this.o.url());
    } catch {
      this.failed();
      return;
    }
    this.socket = socket;
    this.ready = false;
    socket.onopen = () => {
      if (gen !== this.generation) return;
      this.lastMessageAt = this.now();
      void this.o.getToken().then((token) => {
        if (gen !== this.generation || socket.readyState !== OPEN) return;
        if (!token) return socket.close(4401, "no token");
        socket.send(JSON.stringify({ type: "auth", token }));
        this.sendSubs();
      });
    };
    socket.onmessage = (ev) => {
      if (gen !== this.generation) return;
      this.lastMessageAt = this.now();
      this.onMessage(ev.data);
    };
    socket.onclose = () => {
      if (gen !== this.generation) return;
      this.socket = null;
      this.ready = false;
      if (this.staleTimer) clearInterval(this.staleTimer);
      this.staleTimer = null;
      if (this.everReady) this.dropped = true;
      if (!this.closedByUs && this.listeners.size > 0) this.failed();
    };
    socket.onerror = () => {
      // `onclose` menyusul; tidak ada yang perlu dilakukan di sini.
    };
    this.startStaleWatch(gen);
  }

  private onMessage(data: unknown) {
    if (typeof data !== "string") return;
    let msg: ServerMessage;
    try {
      msg = JSON.parse(data) as ServerMessage;
    } catch {
      return;
    }
    switch (msg.type) {
      case "ready": {
        const reconnected = this.dropped;
        this.ready = true;
        this.everReady = true;
        this.dropped = false;
        this.failures = 0;
        if (reconnected) this.o.onResync();
        return;
      }
      case "resync":
        this.o.onResync();
        return;
      case "event": {
        for (const id of msg.subs) {
          const l = this.listeners.get(id);
          if (!l) continue;
          try {
            l.cb({
              table: msg.t,
              eventType: msg.e,
              ...(msg.tid ? { tid: msg.tid } : {}),
              ...(msg.nid ? { nid: msg.nid } : {}),
            });
          } catch {
            // satu pendengar yang galat tidak boleh menghentikan yang lain
          }
        }
        return;
      }
      case "error":
        // Token ditolak: server menutup koneksi, lalu kita menyambung ulang dengan token terbaru.
        return;
      default:
        return;
    }
  }

  /** Kirim seluruh daftar langganan (id = id pendengar lokal). Dikelompokkan supaya banyak pendengar mount bersamaan = satu pesan. */
  private scheduleSub() {
    if (this.subTimer) return;
    this.subTimer = setTimeout(() => {
      this.subTimer = null;
      this.sendSubs();
    }, 0);
  }

  private sendSubs() {
    if (!this.socket || this.socket.readyState !== OPEN) return;
    const subs: Subscription[] = [...this.listeners.entries()].map(([id, { spec }]) => ({
      id,
      table: spec.table,
      event: spec.event,
      ...(spec.teamId ? { teamId: spec.teamId } : {}),
    }));
    this.socket.send(JSON.stringify({ type: "sub", subs }));
  }

  private failed() {
    if (this.retryTimer || this.closedByUs) return;
    const steps = this.o.backoffMs ?? [1000, 2000, 4000, 8000, 15_000, 30_000];
    const base = steps[Math.min(this.failures, steps.length - 1)];
    this.failures++;
    const jitter = (this.o.jitter ?? Math.random)();
    this.retryTimer = setTimeout(
      () => {
        this.retryTimer = null;
        this.connect();
      },
      Math.round(base * (0.75 + jitter * 0.5)),
    );
  }

  private startStaleWatch(gen: number) {
    if (this.staleTimer) clearInterval(this.staleTimer);
    const stale = this.o.staleMs ?? 70_000;
    this.staleTimer = setInterval(
      () => {
        if (gen !== this.generation || !this.socket) return;
        if (this.now() - this.lastMessageAt > stale) this.socket.close(4000, "stale");
      },
      Math.max(1000, Math.floor(stale / 4)),
    );
  }

  private scheduleIdleClose() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.listeners.size === 0) {
        this.closedByUs = true;
        this.teardown();
      }
    }, this.o.idleCloseMs ?? 5000);
  }

  private teardown() {
    this.generation++;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.staleTimer) clearInterval(this.staleTimer);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.subTimer) clearTimeout(this.subTimer);
    this.retryTimer = this.staleTimer = this.idleTimer = this.subTimer = null;
    const s = this.socket;
    this.socket = null;
    this.ready = false;
    this.everReady = false;
    this.dropped = false;
    this.failures = 0;
    if (s) {
      s.onopen = s.onmessage = s.onclose = s.onerror = null;
      try {
        s.close(1000, "client closing");
      } catch {
        // sudah tertutup
      }
    }
  }

  private now() {
    return (this.o.now ?? Date.now)();
  }
}

/** Alamat WebSocket pada origin yang sama: ws(s)://host/ws. */
export function wsUrlFor(loc: { protocol: string; host: string }): string {
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}${WS_PATH}`;
}
