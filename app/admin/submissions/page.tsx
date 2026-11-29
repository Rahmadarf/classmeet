import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { SubmissionsBoard } from "@/components/admin/submissions-board";
import { PageHeader } from "@/components/shell/page-header";
import { fetchSubmissionsPage } from "@/lib/admin/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Kiriman" };

const SUBTITLE =
  "Judul, deskripsi, dan link Google AI Studio dari lomba Scratch dan Website. Satu tombol membuka atau menutup pengumpulan kedua lomba; menekan judul membuka detail lomba itu, tombol mata membuka kiriman terbaru di kedua lomba.";

export default function SubmissionsPage() {
  return (
    <Suspense fallback={<ListSkeleton title="Kiriman" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const page = await fetchSubmissionsPage(supabase);
  return (
    <>
      <PageHeader eyebrow="Lomba hari pertama" title="Kiriman" subtitle={SUBTITLE} />
      {page ? (
        <SubmissionsBoard initial={page} />
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Data kiriman belum bisa dimuat. Muat ulang halaman ini.
        </p>
      )}
    </>
  );
}
