import { cookies } from "next/headers";
import { SubmitFrame } from "@/components/submit/submit-frame";
import { SubmitNotTeam } from "@/components/submit/submit-not-team";
import { SubmitScanner } from "@/components/submit/submit-scanner";
import { ROLE_HOME } from "@/lib/auth/routes";
import { getCtfIdentity } from "@/lib/ctf/session";
import { createClient } from "@/lib/supabase/server";
import { SUBMIT_PASS_COOKIE, passMatches } from "@/lib/submit/pass";
import type { ContestKey } from "@/lib/submit/view";

/**
 * Pintu halaman /submit/<lomba> (rute publik di proxy). Form baru terbuka bila sesi tim DAN izin submit untuk LOMBA INI cocok (izin
 * dipasang sesudah scan QR dan berlaku per lomba, lib/submit/pass.ts). Tanpa sesi, atau sesi ada tetapi belum memindai di /submit: pemindai QR. Peran lain:
 * pesan. Penjagaan data sesungguhnya tetap di RPC database (peran `team`) dan RLS, bukan di sini.
 */
export async function SubmitGate({
  contest,
  render,
}: {
  contest: ContestKey;
  render: (supabase: Awaited<ReturnType<typeof createClient>>, teamId: string) => Promise<React.ReactNode>;
}) {
  const supabase = await createClient();
  const who = await getCtfIdentity(supabase);
  if (who.kind === "anonymous") return <SubmitScanner contest={contest} />;
  if (who.kind === "other") return <SubmitNotTeam homeHref={ROLE_HOME[who.role]} />;
  const pass = (await cookies()).get(SUBMIT_PASS_COOKIE)?.value;
  if (!passMatches(pass, who.teamId, contest)) return <SubmitScanner contest={contest} />;
  const content = await render(supabase, who.teamId);
  return <SubmitFrame teamName={who.teamName}>{content}</SubmitFrame>;
}
