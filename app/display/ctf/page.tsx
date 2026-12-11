import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CtfScreen } from "@/components/display/ctf-screen";
import { fetchCtfDisplay } from "@/lib/ctf/data";
import { QueryProvider } from "@/lib/query/provider";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "CTF: papan skor" };

/**
 * Layar publik CTF (akun display, hanya baca). Bisa dibuka sendiri di sini, dan ikut bergilir di `/display` sesudah CTF dimulai. Jam dan skor CTF terpisah
 * dari game trading, jadi halaman ini tidak memakai `DisplayGate` milik trading. Tiap pengambilan data dibatasi RPC (`ctf_*` mengizinkan peran
 * display) dan mengikuti pembekuan papan skor.
 */
export default function DisplayCtfPage() {
  return (
    <Suspense fallback={<div className="fixed inset-0 bg-[#0011fd]" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const initial = await fetchCtfDisplay(supabase);
  return (
    <QueryProvider>
      <div className="fixed inset-0">
        <CtfScreen initial={initial} />
      </div>
    </QueryProvider>
  );
}
