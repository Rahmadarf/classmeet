import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminCtfTabs } from "@/components/admin/ctf-tabs";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { CtfChallenges } from "@/components/admin/ctf-challenges";
import { PageHeader } from "@/components/shell/page-header";
import { fetchAdminCtfChallenges } from "@/lib/ctf/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Challenge CTF" };

export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton title="Challenge CTF" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const page = await fetchAdminCtfChallenges(supabase);
  return (
    <>
      <PageHeader eyebrow="CTF" title="Challenge CTF" subtitle="Buat, ubah, uji, terbitkan, sembunyikan, dan arsipkan challenge." />
      <AdminCtfTabs />
      {page ? (
        <CtfChallenges initial={page} />
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Daftar challenge belum bisa dimuat. Muat ulang halaman ini.
        </p>
      )}
    </>
  );
}
