import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { JudiCardsScreen } from "@/components/display/judi-cards-screen";
import { fetchJudiDisplay } from "@/lib/judi/data";
import { QueryProvider } from "@/lib/query/provider";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Layar kartu" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Layar publik tebak kartu (akun display, hanya baca) untuk SATU pos judi: 52 kartu saja, tanpa teks atau tombol selain nomor kartu dan
 * sisa waktu kecil. Selama belum ada tim yang masuk layar memutar animasi kartu diacak berulang. Berdiri sendiri dan tidak ikut bergilir
 * di `/display`: tidak memakai `DisplayGate` milik trading. `?debug=1` menampilkan kotak keadaan kecil untuk mendiagnosis di mesin layar.
 */
export default function DisplayJudiPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<div className="fixed inset-0 bg-[#0011fd]" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const params = await searchParams;
  const debug = (Array.isArray(params.debug) ? params.debug[0] : params.debug) === "1";
  const supabase = await createClient();
  const initial = await fetchJudiDisplay(supabase);
  return (
    <QueryProvider>
      <div className="fixed inset-0">
        <JudiCardsScreen initial={initial} debug={debug} />
      </div>
    </QueryProvider>
  );
}
