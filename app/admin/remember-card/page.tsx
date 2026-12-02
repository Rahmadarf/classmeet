import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { JudiAdmin } from "@/components/admin/judi-admin";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { PageHeader } from "@/components/shell/page-header";
import { fetchAdminJudi } from "@/lib/judi/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Remember Card" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton title="Remember Card" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const page = await fetchAdminJudi(supabase);
  return (
    <>
      <PageHeader
        eyebrow="Stasiun aktivitas"
        title="Remember Card"
        subtitle="Pos Remember Card, aturan permainan (bid, hasil, waktu, maks. pemain, waktu mengingat), dan riwayat ronde."
      />
      {page ? (
        <JudiAdmin initial={page} />
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Data Remember Card belum bisa dimuat. Pastikan scripts/sql/judi.sql dan judi-cards.sql sudah dimuat, lalu muat ulang halaman ini.
        </p>
      )}
    </>
  );
}
