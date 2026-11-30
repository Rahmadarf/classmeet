"use server";

import { cookies } from "next/headers";
import { getCtfIdentity } from "@/lib/ctf/session";
import { mapRpcError } from "@/lib/errors";
import type { ActionResult } from "@/lib/schemas/common";
import { contestSchema, submitSchema } from "@/lib/schemas/submit";
import { createClient } from "@/lib/supabase/server";
import { SUBMIT_PASS_COOKIE, SUBMIT_PASS_MAX_AGE, passValue } from "@/lib/submit/pass";
import type { SubmissionView } from "@/lib/submit/view";

/**
 * Kirim (atau kirim ulang) karya satu lomba: judul, deskripsi, dan SATU ATAU LEBIH link (`team_submit`; tanpa validasi bentuk). Memakai sesi pengguna,
 * bukan service role, jadi `auth.uid()` di database adalah tim yang sedang masuk. Lomba harus dibuka admin, link tidak kosong dan
 * maks 2000 karakter (tanpa validasi bentuk; boleh beberapa link, satu per baris), judul 2-100 dan deskripsi 10-1000 huruf; semuanya
 * ditegakkan database, validasi di sini hanya memberi pesan lebih cepat.
 */
export async function submitLink(input: unknown): Promise<ActionResult<SubmissionView>> {
  const parsed = submitSchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    const code =
      field === "url"
        ? "invalid_link"
        : field === "title"
          ? "invalid_title"
          : field === "description"
            ? "invalid_description"
            : null;
    return code
      ? { ok: false, ...mapRpcError({ message: code }) }
      : { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  }
  const { contest, url, title, description } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("team_submit", {
    p_contest: contest,
    p_url: url,
    p_title: title,
    p_description: description,
  });
  if (error || !data) {
    const mapped = mapRpcError(error ?? { message: "empty" });
    if (!mapped.code && !mapped.retryable) console.error("[team_submit] galat tak terduga:", error?.message);
    return { ok: false, ...mapped };
  }
  return {
    ok: true,
    data: {
      title: data.title,
      description: data.description,
      url: data.url,
      submitCount: data.submit_count,
      firstSubmittedAt: data.first_submitted_at,
      updatedAt: data.updated_at,
    },
  };
}

/**
 * Pasang izin submit untuk SATU lomba sesudah pemindai QR berhasil masuk (dipanggil dari browser tepat setelah
 * `signInWithPassword`). Hanya sesi tim yang sah yang mendapat izin; izin berisi id tim dan lomba itu, menggantikan izin lomba
 * lain, dan dihapus saat Keluar. Jadi pindah lomba berarti scan ulang.
 */
export async function grantSubmitPass(contest: unknown): Promise<ActionResult> {
  const parsedContest = contestSchema.safeParse(contest);
  if (!parsedContest.success)
    return { ok: false, message: "Input tidak valid.", code: "invalid_input", retryable: false };
  const supabase = await createClient();
  const who = await getCtfIdentity(supabase);
  if (who.kind !== "team")
    return { ok: false, message: "Masuk dengan kartu tim dulu.", code: "forbidden", retryable: true };
  (await cookies()).set(SUBMIT_PASS_COOKIE, passValue(who.teamId, parsedContest.data), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SUBMIT_PASS_MAX_AGE,
  });
  return { ok: true, data: undefined };
}

/** Hapus izin submit (tombol Keluar). */
export async function clearSubmitPass(): Promise<ActionResult> {
  (await cookies()).delete(SUBMIT_PASS_COOKIE);
  return { ok: true, data: undefined };
}
