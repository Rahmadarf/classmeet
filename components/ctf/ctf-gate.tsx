import { CtfFrame } from "@/components/ctf/ctf-frame";
import { CtfGuard } from "@/components/ctf/ctf-guard";
import { CtfNotTeam } from "@/components/ctf/ctf-not-team";
import { CtfScanner } from "@/components/ctf/ctf-scanner";
import { fetchCtfIntegrity } from "@/lib/ctf/data";
import { getCtfIdentity } from "@/lib/ctf/session";
import { ROLE_HOME } from "@/lib/auth/routes";
import { createClient } from "@/lib/supabase/server";

/**
 * Pintu semua halaman /ctf (rute publik di proxy). Tanpa sesi: pemindai QR. Peran lain: pesan. Tim: cangkang CTF dan
 * isi halaman. Penjagaan data sesungguhnya tetap di RPC database (peran `team`), bukan di sini.
 * `render` menerima klien Supabase tim agar halaman memuat datanya; null berarti gagal dimuat.
 */
export async function CtfGate({
  render,
  bleed = false,
}: {
  render: (supabase: Awaited<ReturnType<typeof createClient>>, teamName: string) => Promise<React.ReactNode>;
  /** Isi mengisi seluruh layar di bawah bilah atas (workspace terminal), tanpa lebar maksimum dan padding. */
  bleed?: boolean;
}) {
  const supabase = await createClient();
  const who = await getCtfIdentity(supabase);
  if (who.kind === "anonymous") return <CtfScanner />;
  if (who.kind === "other") return <CtfNotTeam homeHref={ROLE_HOME[who.role]} />;
  const [content, integrity] = await Promise.all([
    render(supabase, who.teamName),
    fetchCtfIntegrity(supabase),
  ]);
  // Penjaga integritas (mode ujian) membungkus semua halaman CTF tim; mode off atau SQL belum dimuat membuatnya tidak aktif.
  return (
    <CtfGuard initial={integrity}>
      <CtfFrame teamName={who.teamName} bleed={bleed}>
        {content}
      </CtfFrame>
    </CtfGuard>
  );
}
