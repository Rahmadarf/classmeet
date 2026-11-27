import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { SettingsBoard } from "@/components/admin/settings-board";
import { PageHeader } from "@/components/shell/page-header";
import { fetchAppSettings } from "@/lib/admin/settings";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Pengaturan" };

const SUBTITLE = "Saklar umum aplikasi. Perubahan berlaku segera dan tercatat di Audit.";

export default function SettingsPage() {
  return (
    <Suspense fallback={<ListSkeleton title="Pengaturan" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const supabase = await createClient();
  const settings = await fetchAppSettings(supabase);
  return (
    <>
      <PageHeader eyebrow="Pusat kendali" title="Pengaturan" subtitle={SUBTITLE} />
      {settings ? (
        <SettingsBoard initial={settings} />
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Pengaturan belum bisa dimuat. Muat ulang halaman ini. Bila terus gagal, pastikan skrip
          app-settings.sql sudah dijalankan di database.
        </p>
      )}
    </>
  );
}
