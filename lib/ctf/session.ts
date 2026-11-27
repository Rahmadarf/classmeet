import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

export type CtfIdentity =
  /** Sesi tim yang sah: lanjut ke halaman CTF. */
  | { kind: "team"; teamId: string; teamName: string }
  /** Sudah masuk, tetapi bukan tim (admin, penjaga, PIC, tampilan): CTF hanya untuk tim. */
  | { kind: "other"; role: Database["public"]["Enums"]["app_role"] }
  /** Belum masuk: tampilkan pemindai QR. */
  | { kind: "anonymous" };

/**
 * Siapa yang membuka halaman /ctf. `/ctf` adalah rute publik di proxy (agar pemindai QR bisa tampil tanpa sesi),
 * jadi peran diperiksa di sini. Ini hanya untuk tampilan: data CTF tetap dijaga RPC database (`app_role()`).
 */
export async function getCtfIdentity(supabase: SupabaseClient<Database>): Promise<CtfIdentity> {
  const { data } = await supabase.auth.getClaims();
  const uid = data?.claims?.sub;
  if (!uid) return { kind: "anonymous" };
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", uid).maybeSingle();
  if (!profile) return { kind: "anonymous" };
  if (profile.role !== "team") return { kind: "other", role: profile.role };
  const { data: team } = await supabase.from("teams").select("name").eq("id", uid).maybeSingle();
  return { kind: "team", teamId: uid, teamName: team?.name ?? "Tim" };
}
