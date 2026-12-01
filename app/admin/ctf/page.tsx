import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminCtfTabs } from "@/components/admin/ctf-tabs";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { CtfIntegrityCard } from "@/components/admin/ctf-integrity";
import { CtfOverview } from "@/components/admin/ctf-overview";
import { PageHeader } from "@/components/shell/page-header";
import { fetchAdminCtfIntegrity, fetchAdminCtfOverview } from "@/lib/ctf/data";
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
  const [page, integrity] = await Promise.all([
    fetchAdminCtfOverview(supabase),
    fetchAdminCtfIntegrity(supabase),
  ]);
  return (
    <>
      <PageHeader
        eyebrow="CTF"
        title="CTF"
        subtitle="Kontrol kompetisi, fase, pengumuman, dan koreksi skor."
      />
      <AdminCtfTabs />
      {page ? (
        <div className="flex flex-col gap-6">
          <CtfOverview initial={page} />
          {/* Null bila scripts/sql/ctf-integrity.sql belum dimuat: kartu disembunyikan, halaman lain tetap jalan. */}
          {integrity ? <CtfIntegrityCard initial={integrity} /> : null}
        </div>
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Data CTF belum bisa dimuat. Pastikan scripts/sql/ctf.sql sudah dimuat, lalu muat ulang halaman ini.
        </p>
      )}
    </>
  );
}
