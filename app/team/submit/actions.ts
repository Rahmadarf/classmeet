"use server";

import { mapRpcError } from "@/lib/errors";
import type { ActionResult } from "@/lib/schemas/common";
import { submitLinkSchema } from "@/lib/schemas/submit";
import { createClient } from "@/lib/supabase/server";
import type { SubmissionView } from "@/lib/submit/view";

/**
 * Kirim (atau kirim ulang) link Google AI Studio untuk satu lomba (`team_submit`). Memakai sesi pengguna, bukan service
 * role, jadi `auth.uid()` di database adalah tim yang sedang masuk. Lomba harus dibuka admin dan link harus berasal dari
 * Google AI Studio; keduanya ditegakkan database, validasi di sini hanya memberi pesan lebih cepat.
 */
export async function submitLink(input: unknown): Promise<ActionResult<SubmissionView>> {
  const parsed = submitLinkSchema.safeParse(input);
  if (!parsed.success) {
    const invalidLink = parsed.error.issues.some((i) => i.path[0] === "url");
    return invalidLink
      ? { ok: false, ...mapRpcError({ message: "invalid_link" }) }
      : { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  }
  const { contest, url } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("team_submit", { p_contest: contest, p_url: url });
  if (error || !data) {
    const mapped = mapRpcError(error ?? { message: "empty" });
    if (!mapped.code && !mapped.retryable) console.error("[team_submit] galat tak terduga:", error?.message);
    return { ok: false, ...mapped };
  }
  return {
    ok: true,
    data: {
      url: data.url,
      submitCount: data.submit_count,
      firstSubmittedAt: data.first_submitted_at,
      updatedAt: data.updated_at,
    },
  };
}
