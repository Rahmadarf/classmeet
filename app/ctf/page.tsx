import { connection } from "next/server";
import { Suspense } from "react";
import { CtfGate } from "@/components/ctf/ctf-gate";
import { CtfWorkspace } from "@/components/ctf/ctf-workspace";
import { CtfWorkspaceSkeleton } from "@/components/ctf/ctf-skeleton";
import { ErrorState } from "@/components/states";
import { fetchCtfHome } from "@/lib/ctf/data";

const UUID = /^[0-9a-f-]{36}$/i;

/** Masuk CTF: tanpa sesi tim tampil pemindai QR; dengan sesi tim tampil workspace terminal. `?open=<id>` membuka satu soal. */
export default function CtfPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  // Membaca sesi memakai cookies() → di dalam <Suspense> (cacheComponents).
  return (
    <Suspense fallback={<CtfWorkspaceSkeleton />}>
      <CtfContent searchParams={searchParams} />
    </Suspense>
  );
}

async function CtfContent({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  await connection();
  const open = (await searchParams).open;
  const openId = typeof open === "string" && UUID.test(open) ? open : null;
  return (
    <CtfGate
      bleed
      render={async (supabase, teamName) => {
        const initial = await fetchCtfHome(supabase);
        return initial ? (
          <CtfWorkspace initial={initial} teamName={teamName} openId={openId} />
        ) : (
          <div className="p-6">
            <ErrorState message="Halaman CTF belum bisa dimuat. Muat ulang halaman ini." />
          </div>
        );
      }}
    />
  );
}
