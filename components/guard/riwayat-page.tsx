import { connection } from "next/server";
import { Suspense } from "react";
import { RiwayatBoard } from "@/components/guard/riwayat-board";
import { Skeleton } from "@/components/states";
import { fetchPayoutHistory } from "@/lib/guard/payout-history";
import { createClient } from "@/lib/supabase/server";

/** Isi halaman Riwayat saldo yang dipakai bersama oleh /guard/riwayat dan /pic/riwayat (RPC `get_post_payout_history` menentukan pos dari akun). */
export function RiwayatPage() {
  return (
    <Suspense fallback={<RiwayatSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const history = await fetchPayoutHistory(supabase);
  if (!history) {
    return (
      <>
        <h1 className="text-ink text-[32px] leading-[1.15] font-bold tracking-tight">Riwayat saldo</h1>
        <p role="alert" className="text-bad-text mt-4 text-lg font-medium">
          Riwayat belum bisa dimuat. Pastikan akunmu terhubung ke sebuah pos, lalu muat ulang halaman ini.
        </p>
      </>
    );
  }
  return <RiwayatBoard initial={history} />;
}

function RiwayatSkeleton() {
  return (
    <div role="status" aria-label="Memuat">
      <div className="mb-5 flex flex-col gap-2">
        <Skeleton className="h-3.5 w-16" />
        <Skeleton className="h-9 w-56" />
      </div>
      <Skeleton className="mb-5 h-24 w-full" />
      <Skeleton className="h-48 w-full" />
      <span className="sr-only">Memuat…</span>
    </div>
  );
}
