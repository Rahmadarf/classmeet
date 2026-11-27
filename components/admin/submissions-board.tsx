"use client";

import { DoorClosed, DoorOpen, Download, ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { setSubmissionOpen } from "@/app/admin/submissions/actions";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/chip";
import { DataTable } from "@/components/ui/data-table";
import { fetchSubmissionsPage } from "@/lib/admin/data";
import { downloadText } from "@/lib/admin/download";
import { formatDateWib, formatTimeSecondsWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import {
  submissionsCsv,
  submissionsFilename,
  type ContestBoard,
  type SubmissionsPage,
} from "@/lib/submit/admin";
import { CONTESTS, type ContestKey } from "@/lib/submit/view";

const POLL_MS = 10_000;

/**
 * Kiriman lomba (Scratch dan Website): per lomba ada saklar buka/tutup, ringkasan tim yang sudah mengirim, dan tabel link
 * terakhir tiap tim (link dibuka di tab baru). Unduh CSV memuat semua tim, termasuk yang belum mengirim.
 */
export function SubmissionsBoard({ initial }: { initial: SubmissionsPage }) {
  const supabase = useMemo(() => createClient(), []);
  const {
    data: page,
    stale,
    refresh,
  } = useLivePage({
    key: qk.admin("submissions"),
    label: "submissions",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchSubmissionsPage(supabase),
  });
  const [busy, setBusy] = useState<ContestKey | null>(null);

  const toggle = async (b: ContestBoard) => {
    if (busy) return;
    setBusy(b.contest);
    try {
      const res = await setSubmissionOpen({ contest: b.contest, open: !b.isOpen });
      if (res.ok)
        toast.success(`Pengumpulan ${CONTESTS[b.contest].label} ${b.isOpen ? "ditutup" : "dibuka"}.`);
      else toast.error(res.message);
      void refresh();
    } catch {
      toast.error("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {stale ? (
        <p role="status" className="text-ink-muted text-sm">
          Data terbaru belum bisa dimuat. Yang tampil mungkin sudah lama.
        </p>
      ) : null}
      {page.contests.map((b) => (
        <Card key={b.contest} aria-label={`Kiriman ${CONTESTS[b.contest].label}`}>
          <CardHeader
            eyebrow={`${b.sent} dari ${page.totalTeams} tim sudah mengirim`}
            title={CONTESTS[b.contest].label}
            action={
              <div className="flex flex-wrap items-center justify-end gap-3">
                {b.isOpen ? (
                  <StatusPill tone="ok">Dibuka</StatusPill>
                ) : (
                  <StatusPill tone="bad">Ditutup</StatusPill>
                )}
                <Button
                  variant="secondary"
                  onClick={() => downloadText(submissionsFilename(b.contest), submissionsCsv(b))}
                  disabled={b.rows.length === 0}
                >
                  <Download className="size-5" aria-hidden />
                  Unduh CSV
                </Button>
                <Button
                  variant={b.isOpen ? "danger" : "primary"}
                  onClick={() => void toggle(b)}
                  loading={busy === b.contest}
                  loadingText="Menyimpan…"
                  disabled={busy !== null}
                >
                  {b.isOpen ? (
                    <DoorClosed className="size-5" aria-hidden />
                  ) : (
                    <DoorOpen className="size-5" aria-hidden />
                  )}
                  {b.isOpen ? "Tutup pengumpulan" : "Buka pengumpulan"}
                </Button>
              </div>
            }
          />
          {b.rows.length === 0 ? (
            <p className="text-ink-muted text-base">Belum ada tim terdaftar.</p>
          ) : (
            <DataTable
              caption={`Kiriman lomba ${CONTESTS[b.contest].label}`}
              head={["Tim", "Link", "Terakhir dikirim", "Kali"]}
              widths={[220, 0, 200, 70]}
              minWidth={760}
              align={["left", "left", "left", "right"]}
            >
              {b.rows.map((r) => (
                <tr key={r.teamId}>
                  <td className="text-lg font-semibold">{r.teamName}</td>
                  <td className="min-w-0">
                    {r.url ? (
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={r.url}
                        className="text-brand-text inline-flex max-w-full items-center gap-2 font-medium underline underline-offset-4"
                      >
                        <span className="truncate">{r.url}</span>
                        <ExternalLink className="size-4 shrink-0" aria-hidden />
                      </a>
                    ) : (
                      <span className="text-ink-muted">Belum mengirim</span>
                    )}
                  </td>
                  <td className="tnum text-ink-muted">
                    {r.updatedAt
                      ? `${formatDateWib(r.updatedAt)}, ${formatTimeSecondsWib(r.updatedAt)}`
                      : "–"}
                  </td>
                  <td className="tnum text-right">{r.submitCount || "–"}</td>
                </tr>
              ))}
            </DataTable>
          )}
        </Card>
      ))}
    </div>
  );
}
