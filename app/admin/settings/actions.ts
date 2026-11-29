"use server";

import { mapRpcError } from "@/lib/errors";
import { qrPasteSchema } from "@/lib/schemas/admin";
import type { ActionResult } from "@/lib/schemas/common";
import { createClient } from "@/lib/supabase/server";

/**
 * Nyalakan atau matikan masuk tanpa kamera (`admin_set_qr_paste`): kotak tempel (⌘V) atau seret gambar QR di /kiosk, /ctf, dan layar pindai penjaga/PIC.
 * Boleh di status game apa pun; tercatat di audit (`set_qr_paste`). Mengembalikan nilai yang tersimpan.
 */
export async function setQrPaste(input: unknown): Promise<ActionResult<{ enabled: boolean }>> {
  const parsed = qrPasteSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_set_qr_paste", { p_enabled: parsed.data.enabled });
  if (error) {
    const mapped = mapRpcError(error);
    if (!mapped.code && !mapped.retryable)
      console.error("[admin_set_qr_paste] galat tak terduga:", error.message);
    return { ok: false, ...mapped };
  }
  return { ok: true, data: { enabled: data === true } };
}
