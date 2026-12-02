import { notFound } from "next/navigation";
import { Suspense } from "react";
import { JudiCardsScreen } from "@/components/display/judi-cards-screen";
import { PREVIEW_STATES, buildPreviewDisplay, type PreviewState } from "@/lib/judi/preview";
import { QueryProvider } from "@/lib/query/provider";
import { ShuffleDriver } from "./driver";

// Pratinjau layar kartu dengan data contoh (hanya pengembangan, tanpa database): /dev/display-remember-card?state=running
// &auto=shuffle: tiap 6 dtk meniru penjaga menekan Acak (tiap kocokan ketiga = ronde baru).
// state: idle | lobby (lobi kosong = menunggu) | joined (lobi berisi) | memorize | running | pick | pick-pair | timeup | ended; &pairs=5 (jumlah pasangan terpasang).
export default function DevDisplayJudi({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; pairs?: string; auto?: string; debug?: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Suspense>
      <Preview searchParams={searchParams} />
    </Suspense>
  );
}

async function Preview({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; pairs?: string; auto?: string; debug?: string }>;
}) {
  const q = await searchParams;
  const state: PreviewState = PREVIEW_STATES.find((s) => s === q.state) ?? "running";
  const pairs = Math.min(Math.max(Number(q.pairs) || 5, 0), 26);
  // Jam contoh tetap; layar menghitung mundur dari saat data dimuat di browser, jadi hitung mundur berjalan di pratinjau.
  const display = buildPreviewDisplay(state, { matchedPairs: pairs });
  return (
    <div className="fixed inset-0">
      <QueryProvider>
        <JudiCardsScreen initial={display} live={false} debug={q.debug === "1"} />
        {q.auto === "shuffle" ? <ShuffleDriver base={display} /> : null}
      </QueryProvider>
    </div>
  );
}
