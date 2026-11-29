"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { SubmissionCard } from "@/components/admin/submission-card";
import { fetchSubmissionsPage } from "@/lib/admin/data";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import type { SubmissionsPage } from "@/lib/submit/admin";
import type { ContestKey } from "@/lib/submit/view";

/**
 * Detail kiriman satu tim di SATU lomba (dibuka dengan menekan sel lomba di tabel): kartu besar dengan judul, deskripsi, link,
 * jumlah kirim, dan waktu. Memakai kunci query yang sama dengan papan `/admin/submissions`, jadi data ikut diperbarui tiap 10 dtk.
 */
export function SubmissionDetail({
  teamId,
  contest,
  initial,
}: {
  teamId: string;
  contest: ContestKey;
  initial: SubmissionsPage;
}) {
  const supabase = useMemo(() => createClient(), []);
  const { data: page, stale } = useLivePage({
    key: qk.admin("submissions"),
    label: "submissions",
    initial,
    pollMs: 10_000,
    fetch: () => fetchSubmissionsPage(supabase),
  });
  const team = page.teams.find((t) => t.teamId === teamId);

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/admin/submissions"
        className="text-brand-text inline-flex min-h-11 items-center gap-2 self-start text-base font-semibold underline-offset-4 hover:underline"
      >
        <ArrowLeft className="size-5" aria-hidden />
        Semua kiriman
      </Link>
      {stale ? (
        <p role="status" className="text-ink-muted text-sm">
          Data terbaru belum bisa dimuat. Yang tampil mungkin sudah lama.
        </p>
      ) : null}
      {!team ? (
        <p role="alert" className="text-bad-text text-lg font-medium">
          Tim tidak ditemukan. Mungkin sudah dihapus.
        </p>
      ) : (
        <SubmissionCard
          contest={contest}
          row={team.entries[contest]}
          isOpen={page.contests.find((c) => c.contest === contest)?.isOpen ?? false}
          size="lg"
        />
      )}
    </div>
  );
}
