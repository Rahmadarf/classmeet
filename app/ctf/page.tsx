import { connection } from "next/server";
import { Suspense } from "react";
import { CtfGate } from "@/components/ctf/ctf-gate";
import { CtfHome } from "@/components/ctf/ctf-home";
import { CtfPageSkeleton } from "@/components/ctf/ctf-skeleton";
import { ErrorState } from "@/components/states";
import { fetchCtfHome } from "@/lib/ctf/data";

/** Masuk CTF: tanpa sesi tim tampil pemindai QR; dengan sesi tim tampil dashboard. */
export default function CtfPage() {
  // Membaca sesi memakai cookies() → di dalam <Suspense> (cacheComponents).
  return (
    <Suspense fallback={<CtfPageSkeleton />}>
      <CtfContent />
    </Suspense>
  );
}

async function CtfContent() {
  await connection();
  return (
    <CtfGate
      render={async (supabase) => {
        const initial = await fetchCtfHome(supabase);
        return initial ? <CtfHome initial={initial} /> : <ErrorState message="Halaman CTF belum bisa dimuat. Muat ulang halaman ini." />;
      }}
    />
  );
}
