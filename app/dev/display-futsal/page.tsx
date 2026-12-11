import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FutsalView } from "@/components/display/futsal-screen";
import { buildFutsalDisplayPreview } from "@/lib/futsal/preview";

// Pratinjau layar publik futsal dengan data contoh (hanya pengembangan, tanpa database): /dev/display-futsal?stage=grup|kosong|semifinal|final
// Layar bergilir tiap 10 detik (Klasemen → Bracket → Pertandingan).
export default function DevDisplayFutsal({ searchParams }: { searchParams: Promise<{ stage?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Suspense>
      <Preview searchParams={searchParams} />
    </Suspense>
  );
}

async function Preview({ searchParams }: { searchParams: Promise<{ stage?: string }> }) {
  const { stage } = await searchParams;
  const s = stage === "kosong" || stage === "semifinal" || stage === "final" ? stage : "grup";
  return (
    <div className="fixed inset-0">
      <FutsalView board={buildFutsalDisplayPreview(s)} stale={false} />
    </div>
  );
}
