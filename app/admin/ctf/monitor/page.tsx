import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminCtfTabs } from "@/components/admin/ctf-tabs";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { CtfMonitor } from "@/components/admin/ctf-monitor";
import { PageHeader } from "@/components/shell/page-header";
import { fetchAdminCtfMonitor } from "@/lib/ctf/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Monitor CTF" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton title="Monitor CTF" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const page = await fetchAdminCtfMonitor(supabase);
  return (
    <>
      <PageHeader eyebrow="CTF" title="Monitor CTF" subtitle="Skor tim dan riwayat submission benar/salah." />
      <AdminCtfTabs />
      {page ? (
        <CtfMonitor initial={page} />
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Data monitor belum bisa dimuat. Muat ulang halaman ini.
        </p>
      )}
    </>
  );
}
