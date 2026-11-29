import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { ContestKey, SubmitPageData } from "./view";

type Db = SupabaseClient<Database>;

/**
 * Status buka/tutup satu lomba dan kiriman tim ini (RLS membatasi `submissions` ke baris tim sendiri). Dipakai di server
 * (data awal) dan di browser (polling). null bila gagal dimuat.
 */
export async function fetchSubmitPage(
  supabase: Db,
  teamId: string,
  contest: ContestKey,
): Promise<SubmitPageData | null> {
  const [gate, mine] = await Promise.all([
    supabase.from("submission_contests").select("is_open").eq("contest", contest).maybeSingle(),
    supabase
      .from("submissions")
      .select("title,description,url,submit_count,first_submitted_at,updated_at")
      .eq("team_id", teamId)
      .eq("contest", contest)
      .maybeSingle(),
  ]);
  if (gate.error || !gate.data || mine.error) return null;
  return {
    isOpen: gate.data.is_open,
    submission: mine.data
      ? {
          title: mine.data.title,
          description: mine.data.description,
          url: mine.data.url,
          submitCount: mine.data.submit_count,
          firstSubmittedAt: mine.data.first_submitted_at,
          updatedAt: mine.data.updated_at,
        }
      : null,
  };
}
