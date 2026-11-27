import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminCtfTabs } from "@/components/admin/ctf-tabs";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { CtfResults } from "@/components/admin/ctf-results";
import { PageHeader } from "@/components/shell/page-header";
import { fetchAdminCtfResults } from "@/lib/ctf/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Hasil CTF" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton title="Hasil CTF" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const page = await fetchAdminCtfResults(supabase);
  return (
    <>
      <PageHeader eyebrow="CTF" title="Hasil CTF" subtitle="Peringkat akhir, rincian skor, dan ekspor CSV." />
      <AdminCtfTabs />
      {page ? (
        <CtfResults initial={page} />
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Hasil belum bisa dimuat. Muat ulang halaman ini.
        </p>
      )}
    </>
  );
}
