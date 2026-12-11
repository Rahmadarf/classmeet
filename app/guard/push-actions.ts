"use server";

import { headers } from "next/headers";
import { mapRpcError } from "@/lib/errors";
import { buildTestPayload } from "@/lib/push/payload";
import { sendPush } from "@/lib/push/send";
import type { ActionResult } from "@/lib/schemas/common";
import { pushEndpointSchema, pushSubscriptionSchema } from "@/lib/schemas/guard";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

/**
 * Aksi alarm timer pos untuk penjaga (scripts/sql/pos-alarm.sql). Langganan didaftarkan lewat RPC dengan sesi penjaga sendiri (peran dan batas
 * jumlah ditegakkan database); push tes memakai kunci service HANYA sesudah peran guard dipastikan dan hanya mengirim ke langganan milik pemanggil.
 */
const INVALID: ActionResult<never> = { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };

function fail(label: string, error: { message?: string }): ActionResult<never> {
  const mapped = mapRpcError(error);
  if (!mapped.code && !mapped.retryable) console.error(`[${label}] galat tak terduga:`, error.message);
  return { ok: false, ...mapped };
}

/** Daftarkan (atau perbarui) langganan push HP ini. */
export async function savePushSubscription(input: unknown): Promise<ActionResult> {
  const parsed = pushSubscriptionSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const ua = (await headers()).get("user-agent")?.slice(0, 300) ?? undefined;
  const supabase = await createClient();
  const { error } = await supabase.rpc("push_subscribe", {
    p_endpoint: parsed.data.endpoint,
    p_p256dh: parsed.data.p256dh,
    p_auth: parsed.data.auth,
    p_ua: ua,
  });
  return error ? fail("push_subscribe", error) : { ok: true, data: undefined };
}

/** Lepas langganan push HP ini. */
export async function removePushSubscription(input: unknown): Promise<ActionResult> {
  const parsed = pushEndpointSchema.safeParse(input);
  if (!parsed.success) return INVALID;
  const supabase = await createClient();
  const { error } = await supabase.rpc("push_unsubscribe", { p_endpoint: parsed.data.endpoint });
  return error ? fail("push_unsubscribe", error) : { ok: true, data: undefined };
}

/** Guard merespons alarm (halaman disentuh/dibuka, notifikasi diketuk): hentikan push berulang. Hanya berlaku sesudah waktu habis. */
export async function ackAlarm(): Promise<ActionResult<boolean>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pos_round_ack_alarm");
  return error ? fail("pos_round_ack_alarm", error) : { ok: true, data: data === true };
}

const lastTest = new Map<string, number>();
const TEST_GAP_MS = 10_000;

/** Kirim push tes ke semua HP milik guard ini (batas 1 kali per 10 detik). */
export async function sendTestPush(): Promise<ActionResult<{ sent: number; total: number }>> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const uid = claims?.claims.sub;
  if (!uid) return { ok: false, message: "Kamu belum masuk.", code: "forbidden", retryable: false };
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", uid).maybeSingle();
  if (profile?.role !== "guard") return { ok: false, message: "Hanya penjaga.", code: "forbidden", retryable: false };

  const now = Date.now();
  if (now - (lastTest.get(uid) ?? 0) < TEST_GAP_MS)
    return { ok: false, message: "Tunggu 10 detik sebelum tes lagi.", code: "rate_limited", retryable: false };
  lastTest.set(uid, now);

  let svc: ReturnType<typeof createServiceClient>;
  try {
    svc = createServiceClient();
  } catch {
    return { ok: false, message: "Alarm belum dikonfigurasi di server.", code: null, retryable: false };
  }
  const { data: subs, error } = await svc.from("push_subscriptions").select("endpoint,p256dh,auth").eq("user_id", uid);
  if (error) return fail("push_test", error);
  let sent = 0;
  for (const sub of subs ?? []) {
    const res = await sendPush(sub, buildTestPayload());
    if (res === "ok") sent++;
    else if (res === "gone") await svc.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  }
  return { ok: true, data: { sent, total: (subs ?? []).length } };
}
