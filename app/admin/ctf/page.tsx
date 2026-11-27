import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminCtfTabs } from "@/components/admin/ctf-tabs";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { CtfOverview } from "@/components/admin/ctf-overview";
import { PageHeader } from "@/components/shell/page-header";
import { fetchAdminCtfOverview } from "@/lib/ctf/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "CTF" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton title="CTF" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const page = await fetchAdminCtfOverview(supabase);
  return (
    <>
      <PageHeader eyebrow="CTF" title="CTF" subtitle="Kontrol kompetisi, fase, pengumuman, dan koreksi skor." />
      <AdminCtfTabs />
      {page ? (
        <CtfOverview initial={page} />
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Data CTF belum bisa dimuat. Pastikan scripts/sql/ctf.sql sudah dimuat, lalu muat ulang halaman ini.
        </p>
      )}
    </>
  );
}
