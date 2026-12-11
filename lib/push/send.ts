import { sendNotification, setVapidDetails } from "web-push";
import { vapidFromEnv } from "./config";
import { pushTopic, type AlarmPayload } from "./payload";

/** Satu langganan push HP (dari `push_subscriptions`). */
export type PushSub = { endpoint: string; p256dh: string; auth: string };
export type SendResult = "ok" | "gone" | "error";

let configured = false;

/** Pasang kunci VAPID sekali; false bila belum diisi (kirim dinonaktifkan). */
export function configureWebPush(): boolean {
  if (configured) return true;
  const cfg = vapidFromEnv();
  if (!cfg) return false;
  setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
  configured = true;
  return true;
}

/**
 * Kirim satu push. `gone` = langganan sudah tidak berlaku (404/410: HP mencabut izin atau browser dihapus) dan harus dibuang.
 * TTL 60 dtk: pesan yang tidak sempat terkirim (HP mati) tidak muncul terlambat; urgensi tinggi supaya HP yang sedang hemat daya tetap dibangunkan.
 */
export async function sendPush(sub: PushSub, payload: AlarmPayload, roundId?: string): Promise<SendResult> {
  if (!configureWebPush()) return "error";
  try {
    await sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), {
      TTL: 60,
      urgency: "high",
      ...(roundId ? { topic: pushTopic(roundId) } : {}),
    });
    return "ok";
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    return status === 404 || status === 410 ? "gone" : "error";
  }
}
