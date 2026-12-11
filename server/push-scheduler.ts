/**
 * Pasang penjadwal push alarm timer pos (lib/push/scheduler.ts) pada proses server. Memakai kunci service role (hanya di server, seperti autentikator
 * WebSocket) untuk memanggil `pos_alarm_due` dan membaca langganan push; tanpa kunci VAPID atau kunci service, ia dimatikan dan aplikasi tetap jalan.
 */
import { createClient } from "@supabase/supabase-js";
import { PushScheduler } from "../lib/push/scheduler";
import { configureWebPush, sendPush } from "../lib/push/send";
import type { DueAlarm } from "../lib/push/payload";
import type { Database } from "../lib/supabase/database.types";

export function createPushScheduler(opts: { url: string; serviceKey: string; log: (msg: string) => void }): PushScheduler | null {
  if (!opts.url || !opts.serviceKey) {
    opts.log("alarm push nonaktif: SUPABASE URL/SERVICE_ROLE_KEY belum lengkap.");
    return null;
  }
  if (!configureWebPush()) {
    opts.log("alarm push nonaktif: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY belum diisi di .env.local.");
    return null;
  }
  const db = createClient<Database>(opts.url, opts.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return new PushScheduler(
    {
      fetchDue: async () => {
        const { data, error } = await db.rpc("pos_alarm_due");
        if (error) throw new Error(error.message);
        return (data ?? []).map(
          (r): DueAlarm => ({
            roundId: r.round_id,
            postId: r.post_id,
            guardId: r.guard_id,
            postName: r.post_name,
            kind: r.kind === "prewarn" ? "prewarn" : "end",
            n: r.n,
          }),
        );
      },
      subscriptionsFor: async (userId) => {
        const { data, error } = await db.from("push_subscriptions").select("endpoint,p256dh,auth").eq("user_id", userId);
        if (error) throw new Error(error.message);
        return data ?? [];
      },
      send: (sub, payload, roundId) => sendPush(sub, payload, roundId),
      drop: async (endpoint) => {
        await db.from("push_subscriptions").delete().eq("endpoint", endpoint);
      },
      log: (m) => opts.log(m),
    },
    5000,
  );
}
