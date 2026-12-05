import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { GuardShell } from "@/components/guard/guard-shell";
import { JudiBoardView } from "@/components/guard/judi-board";
import { GUARD_PREVIEW_STATES, buildGuardPreview, type GuardPreviewState } from "@/lib/judi/guard-preview";
import { QueryProvider } from "@/lib/query/provider";

// Pratinjau halaman penjaga Remember Card dengan data contoh (hanya pengembangan, tanpa database; aksi tidak berfungsi):
// /dev/guard-remember-card?state=empty|lobby|running|settled. Dipakai untuk memeriksa tata letak ponsel (lebar 375) dan laptop.
// Jam server contoh tetap (jam ronde dihitung relatif terhadapnya, jadi hitung mundur tetap berjalan di pratinjau).
const PREVIEW_NOW_MS = Date.UTC(2026, 11, 5, 3, 0, 0);

export default function DevGuardRememberCard({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Suspense>
      <Preview searchParams={searchParams} />
    </Suspense>
  );
}

async function Preview({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  await connection();
  const q = await searchParams;
  const state: GuardPreviewState = GUARD_PREVIEW_STATES.find((s) => s === q.state) ?? "running";
  const board = buildGuardPreview(state, PREVIEW_NOW_MS);
  return (
    <QueryProvider>
      <GuardShell name="Penjaga contoh" postLabel="Pos 4" scanHref="/guard/remember-card" scanLabel="Remember Card">
        <JudiBoardView initial={board} initialState="open" />
      </GuardShell>
    </QueryProvider>
  );
}
