/**
 * Server aplikasi Classmeet: Next.js + WebSocket `/ws` dalam SATU proses Node.js di port yang sama (mengganti Supabase Realtime).
 *
 *   npm run dev          NODE_ENV=development, HMR Next tetap jalan (upgrade HMR diteruskan ke Next; hanya `/ws` ditangani di sini)
 *   npm run start:next   NODE_ENV=production tanpa menyalakan stack Supabase (dipakai kontainer `app`); `-p <port>` didukung
 *
 * Aliran: database --NOTIFY classmeet_events--> satu koneksi `pg` LISTEN --> RealtimeHub --> browser (WebSocket /ws). Notifikasi
 * hanyalah sinyal; browser mengambil datanya lewat PostgREST/RPC dengan JWT + RLS. Pada akhir berkas: bila database belum nyala,
 * aplikasi tetap berjalan (pendengar mencoba lagi dengan backoff) dan klien memakai polling.
 *
 * Variabel lingkungan: PORT, HOSTNAME, SUPABASE_INTERNAL_URL (atau NEXT_PUBLIC_SUPABASE_URL), NEXT_PUBLIC_SUPABASE_ANON_KEY,
 * SUPABASE_SERVICE_ROLE_KEY (hanya untuk membaca peran), REALTIME_DB_URL (postgres://classmeet_listener:...@host:5432/postgres).
 */
import { createServer } from "node:http";
import { loadEnvConfig } from "@next/env";
import next from "next";
import { Client } from "pg";
import { WebSocketServer, type WebSocket } from "ws";
import { createAuthenticator } from "../lib/realtime/auth";
import { RealtimeHub, type HubSocket } from "../lib/realtime/hub";
import { PgListener } from "../lib/realtime/pg-listener";
import { CHANNEL, WS_PATH, parseNotifyPayload } from "../lib/realtime/protocol";
import { createPushScheduler } from "./push-scheduler";

const dev = process.env.NODE_ENV !== "production";
loadEnvConfig(process.cwd(), dev);

/** Argumen gaya `next start`: `-p/--port <n>` dan `-H/--hostname <host>` (mis. `npm start -- -p 3001`). */
function argValue(names: string[]): string | undefined {
  const i = process.argv.findIndex((a) => names.includes(a));
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const port = Number.parseInt(argValue(["-p", "--port"]) ?? process.env.PORT ?? "3000", 10);
// Dev: dengarkan semua antarmuka (seperti `next dev`) supaya perangkat lain di LAN bisa membuka http://<IP laptop>:3000; HOSTNAME dari shell
// (nama mesin) sengaja diabaikan. Produksi: HOSTNAME dari lingkungan (kontainer mengisinya 0.0.0.0).
const hostname = argValue(["-H", "--hostname"]) ?? (dev ? "0.0.0.0" : (process.env.HOSTNAME ?? "0.0.0.0"));
const log = (msg: string) => console.log(`[realtime] ${msg}`);

const supabaseUrl =
  process.env.SUPABASE_INTERNAL_URL?.trim() || process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || "";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
const listenUrl = process.env.REALTIME_DB_URL?.trim() || "";

const authenticate =
  supabaseUrl && anonKey && serviceKey
    ? createAuthenticator({ url: supabaseUrl, anonKey, serviceKey })
    : async () => null;
if (!supabaseUrl || !anonKey || !serviceKey)
  log(
    "PERINGATAN: SUPABASE_*_URL/ANON_KEY/SERVICE_ROLE_KEY belum lengkap; semua koneksi /ws akan ditolak (klien memakai polling).",
  );

const hub = new RealtimeHub({ authenticate });
// Alarm timer pos (Web Push): memeriksa tiap 5 dtk ronde yang waktunya habis lalu mengirim push ke HP guard (lib/push, scripts/sql/pos-alarm.sql).
const pushScheduler = createPushScheduler({ url: supabaseUrl, serviceKey, log: (m) => console.log(`[push] ${m}`) });
const listener = listenUrl
  ? new PgListener({
      channel: CHANNEL,
      createClient: () =>
        new Client({
          connectionString: listenUrl,
          application_name: "classmeet-realtime",
          connectionTimeoutMillis: 5000,
        }),
      onNotify: (raw) => {
        const p = parseNotifyPayload(raw);
        if (p) hub.ingest(p);
      },
      onConnected: ({ reconnected }) => {
        log(reconnected ? "tersambung ulang ke database (LISTEN)" : "tersambung ke database (LISTEN)");
        // Notifikasi selama putus tidak terkirim: klien mengambil ulang datanya.
        if (reconnected) hub.resync();
      },
      onError: (err) =>
        log(`galat koneksi database: ${err instanceof Error ? err.message : String(err)} (mencoba lagi)`),
    })
  : null;
if (!listener)
  log(
    "PERINGATAN: REALTIME_DB_URL belum diisi; pemberitahuan LISTEN/NOTIFY nonaktif (klien memakai polling).",
  );

/** Adaptor `ws` → HubSocket. */
function adapt(ws: WebSocket): HubSocket {
  return {
    get open() {
      return ws.readyState === ws.OPEN;
    },
    send: (data) => ws.send(data),
    close: (code, reason) => ws.close(code, reason),
    ping: () => ws.ping(),
  };
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
wss.on("connection", (ws) => {
  const conn = hub.attach(adapt(ws));
  ws.on("message", (data, isBinary) => {
    if (isBinary) return ws.close(1003, "text only");
    conn.onMessage(data.toString());
  });
  ws.on("pong", () => conn.onPong());
  ws.on("close", () => conn.onClose());
  ws.on("error", () => conn.onClose());
});

// `httpServer`: Next memasang penangan upgrade-nya (HMR di dev) pada server yang sama; hanya `/ws` yang ditangani di bawah.
const server = createServer((req, res) => void handle(req, res));
// Next memakai `hostname` untuk memeriksa asal permintaan dev (allowedDevOrigins): di dev beri `localhost`, bukan alamat dengar.
const app = next({ dev, hostname: dev ? "localhost" : hostname, port, httpServer: server });
const handle = app.getRequestHandler();

server.on("upgrade", (req, socket, head) => {
  const path = (req.url ?? "").split("?", 1)[0];
  if (path !== WS_PATH) return;
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

async function main() {
  await app.prepare();
  hub.start();
  listener?.start();
  pushScheduler?.start();
  server.listen(port, hostname, () => {
    log(`siap di http://${hostname}:${port} (${dev ? "development" : "production"}), WebSocket ${WS_PATH}`);
  });

  const shutdown = (signal: string) => {
    log(`${signal}: menghentikan server`);
    hub.stop();
    pushScheduler?.stop();
    void listener?.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("[server] gagal mulai:", err);
  process.exit(1);
});
