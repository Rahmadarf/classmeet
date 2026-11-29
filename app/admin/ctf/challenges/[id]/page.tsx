import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminCtfTabs } from "@/components/admin/ctf-tabs";
import { CtfBuilder } from "@/components/admin/ctf-builder";
import { ListSkeleton } from "@/components/admin/list-skeleton";
import { PageHeader } from "@/components/shell/page-header";
import { fetchAdminCtfChallenge, fetchAdminCtfChallenges } from "@/lib/ctf/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Ubah challenge CTF" };

/** `/admin/ctf/challenges/baru` membuat challenge baru; selain itu id challenge yang diubah. */
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<ListSkeleton title="Challenge CTF" />}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const isNew = id === "baru";
  const supabase = await createClient();
  const valid = isNew || /^[0-9a-f-]{36}$/i.test(id);
  const [list, detail] = await Promise.all([
    fetchAdminCtfChallenges(supabase),
    isNew || !valid ? Promise.resolve(null) : fetchAdminCtfChallenge(supabase, id),
  ]);
  const ok = list && valid && (isNew || detail);
  return (
    <>
      <PageHeader eyebrow="CTF" title={isNew ? "Challenge baru" : "Ubah challenge"} subtitle="Soal, flag, hint, dan lampiran dalam satu form." />
      <AdminCtfTabs />
      {ok && list ? (
        <CtfBuilder
          initial={detail}
          phases={list.clock.phases}
          started={list.clock.rawState !== "setup"}
          scoring={list.clock.scoring}
          others={list.rows.filter((r) => r.id !== detail?.id).map((r) => ({ id: r.id, title: r.title, status: r.status }))}
        />
      ) : (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Challenge belum bisa dimuat atau tidak ditemukan.
        </p>
      )}
    </>
  );
}
