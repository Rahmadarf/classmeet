/**
 * Protokol pemberitahuan perubahan data antara database, server (`server/index.ts`), dan browser. Murni (tanpa I/O), dipakai server
 * dan klien, supaya mudah diuji.
 *
 *   database --NOTIFY classmeet_events {"t","e","tid?","nid?"}--> server (satu koneksi LISTEN)
 *   server  --WebSocket /ws--> browser   (hanya SINYAL; data asli tetap diambil browser lewat PostgREST/RPC dengan JWT + RLS)
 *
 * Browser → server: `auth` (token akses Supabase) lalu `sub` (daftar langganan). Server → browser: `ready`, `event`, `hb`, `resync`, `error`.
 */

/** Nama kanal LISTEN/NOTIFY (scripts/sql/realtime-notify.sql). */
export const CHANNEL = "classmeet_events";
export const WS_PATH = "/ws";

/**
 * `gamble` = sinyal pos judi (gamble_rounds, gamble_cards, gamble_picks; scripts/sql/judi-cards.sql): layar kartu mengambil ulang
 * keadaan lewat `gamble_display`. Payload tidak pernah memuat data kartu, bid, atau saldo.
 *
 * `futsal` = sinyal klasemen futsal (futsal_matches, futsal_cards; scripts/sql/futsal.sql): papan admin/PIC dan layar mengambil ulang lewat
 * `futsal_matches_list`, `futsal_standings`, dan `futsal_cards_summary`. Payload tidak memuat skor atau nama pemain.
 */
export const TABLES = ["assets", "news_feed", "game_settings", "posts", "payouts", "gamble", "futsal"] as const;
export type RealtimeTable = (typeof TABLES)[number];
export type DbEvent = "INSERT" | "UPDATE" | "DELETE" | "TRUNCATE";
export type SubEvent = "INSERT" | "UPDATE" | "DELETE" | "*";
export type Role = "admin" | "guard" | "pic" | "team" | "display";

/** Isi NOTIFY. `tid` = team_id (payouts), `nid` = news_id (news_feed); tidak pernah ada data sensitif. */
export type NotifyPayload = { t: RealtimeTable; e: DbEvent; tid?: string; nid?: string };

/** Satu langganan. `teamId` hanya untuk tabel yang punya team_id (payouts). `id` unik per koneksi, dipilih klien. */
export type Subscription = { id: number; table: RealtimeTable; event: SubEvent; teamId?: string };

export type ClientMessage = { type: "auth"; token: string } | { type: "sub"; subs: Subscription[] };
export type ServerMessage =
  | { type: "ready" }
  | { type: "hb" }
  /** Notifikasi mungkin terlewat (mis. koneksi database ke server putus): klien mengambil ulang semua data. */
  | { type: "resync" }
  | { type: "error"; code: "unauthenticated" | "invalid" | "forbidden" }
  | { type: "event"; t: RealtimeTable; e: DbEvent; tid?: string; nid?: string; subs: number[] };

export const MAX_SUBS_PER_CLIENT = 50;
export const MAX_TOKEN_LENGTH = 8192;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isTable = (v: unknown): v is RealtimeTable =>
  typeof v === "string" && (TABLES as readonly string[]).includes(v);
const isDbEvent = (v: unknown): v is DbEvent =>
  v === "INSERT" || v === "UPDATE" || v === "DELETE" || v === "TRUNCATE";
const isSubEvent = (v: unknown): v is SubEvent => v === "*" || (isDbEvent(v) && v !== "TRUNCATE");

/** Urai isi NOTIFY; null bila bukan bentuk yang dikenal (diabaikan, tidak pernah dilempar ke klien). */
export function parseNotifyPayload(raw: string | undefined): NotifyPayload | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!isTable(o.t) || !isDbEvent(o.e)) return null;
  const out: NotifyPayload = { t: o.t, e: o.e };
  if (typeof o.tid === "string" && UUID.test(o.tid)) out.tid = o.tid.toLowerCase();
  if (typeof o.nid === "string" && UUID.test(o.nid)) out.nid = o.nid.toLowerCase();
  return out;
}

/** Urai pesan dari browser; null bila tidak sah. */
export function parseClientMessage(raw: string): ClientMessage | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.type === "auth") {
    return typeof o.token === "string" && o.token.length > 0 && o.token.length <= MAX_TOKEN_LENGTH
      ? { type: "auth", token: o.token }
      : null;
  }
  if (o.type === "sub" && Array.isArray(o.subs) && o.subs.length <= MAX_SUBS_PER_CLIENT) {
    const subs: Subscription[] = [];
    for (const s of o.subs) {
      if (!s || typeof s !== "object") return null;
      const x = s as Record<string, unknown>;
      if (!Number.isSafeInteger(x.id) || !isTable(x.table) || !isSubEvent(x.event)) return null;
      let teamId: string | undefined;
      if (x.teamId !== undefined) {
        if (typeof x.teamId !== "string" || !UUID.test(x.teamId)) return null;
        teamId = x.teamId.toLowerCase();
      }
      subs.push({ id: x.id as number, table: x.table, event: x.event, ...(teamId ? { teamId } : {}) });
    }
    return { type: "sub", subs };
  }
  return null;
}

/** Filter gaya PostgREST yang dipakai halaman (`team_id=eq.<uuid>`) → id tim; undefined bila tanpa filter; "invalid" bila lain. */
export function parseTeamFilter(filter: string | undefined): string | undefined | "invalid" {
  if (!filter) return undefined;
  const m = /^team_id=eq\.([0-9a-f-]{36})$/i.exec(filter);
  return m && UUID.test(m[1]) ? m[1].toLowerCase() : "invalid";
}

/** Apakah notifikasi ini cocok dengan langganan (tabel, jenis event, dan penyaring tim). */
export function eventMatches(sub: Subscription, p: NotifyPayload): boolean {
  if (sub.table !== p.t) return false;
  if (sub.event !== "*" && sub.event !== p.e) return false;
  if (sub.teamId !== undefined) {
    // TRUNCATE tidak membawa id tim: semua pendengar tabel itu perlu tahu.
    if (p.e === "TRUNCATE") return true;
    return p.tid === sub.teamId;
  }
  return true;
}

/**
 * Siapa boleh berlangganan apa (menggantikan RLS Supabase Realtime):
 *  - `payouts`: tim hanya dengan penyaring `team_id` miliknya; tanpa penyaring hanya admin, penjaga, dan PIC.
 *  - tabel lain (assets, news_feed, game_settings, posts, gamble): RLS-nya terbuka (gamble hanya sinyal tanpa isi) untuk semua yang sudah masuk, jadi semua peran boleh.
 */
export function canSubscribe(role: Role, userId: string, sub: Subscription): boolean {
  if (sub.table !== "payouts") return sub.teamId === undefined;
  if (role === "admin" || role === "guard" || role === "pic") return true;
  if (role === "team") return sub.teamId !== undefined && sub.teamId === userId.toLowerCase();
  return false;
}
