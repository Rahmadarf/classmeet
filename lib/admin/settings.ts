import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

type Db = SupabaseClient<Database>;

/** Pengaturan aplikasi yang diatur admin di /admin/settings (`admin_get_app_settings`). */
export type AppSettings = { qrPaste: boolean };

/** null bila gagal dimuat. */
export async function fetchAppSettings(supabase: Db): Promise<AppSettings | null> {
  const { data, error } = await supabase.rpc("admin_get_app_settings");
  const row = data?.[0];
  if (error || !row) return null;
  return { qrPaste: row.qr_paste_enabled };
}
