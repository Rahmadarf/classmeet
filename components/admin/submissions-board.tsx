"use client";

import { CheckCircle2, DoorClosed, DoorOpen, Download, Eye, Trash2 } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { resetSubmissions, setSubmissionsOpen } from "@/app/admin/submissions/actions";
import { SubmissionDetailDialog } from "@/components/admin/submission-detail-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip, StatusPill } from "@/components/ui/chip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable } from "@/components/ui/data-table";
import { IconButton } from "@/components/ui/icon-button";
import { fetchSubmissionsPage } from "@/lib/admin/data";
import { downloadText } from "@/lib/admin/download";
import { formatDateWib, formatTimeSecondsWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import {
  submissionsCsv,
  submissionsFilename,
  type SubmissionRow,
  type SubmissionsPage,
} from "@/lib/submit/admin";
import { CONTEST_KEYS, CONTESTS, type ContestKey } from "@/lib/submit/view";

const POLL_MS = 10_000;

/** Alamat halaman detail kiriman satu tim di satu lomba. */
export const submissionDetailHref = (teamId: string, contest: ContestKey) =>
  `/admin/submissions/${teamId}/${contest}`;

/**
 * Kiriman lomba (Scratch dan Website) dalam SATU tabel: satu baris per tim dengan judul kiriman di tiap lomba. Di atas tabel ada
 * SATU tombol buka/tutup untuk kedua lomba (`admin_set_submissions_open`), hitungan per lomba, dan unduh CSV per lomba. Menekan sel
 * lomba membuka halaman detail lomba itu; tombol mata membuka pop up berisi kiriman terbaru tim di kedua lomba.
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
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<{ id: string; name: string } | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetText, setResetText] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const openCount = page.contests.filter((c) => c.isOpen).length;
  const allOpen = openCount === page.contests.length;
  const status: "open" | "closed" | "partial" = allOpen ? "open" : openCount === 0 ? "closed" : "partial";

  /** Semua dibuka kalau belum semua terbuka (termasuk keadaan campuran); semua ditutup kalau keduanya sudah terbuka. */
  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await setSubmissionsOpen({ open: !allOpen });
      if (res.ok) toast.success(`Pengumpulan ${allOpen ? "ditutup" : "dibuka"}.`);
      else toast.error(res.message);
      void refresh();
    } catch {
      toast.error("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  const closeReset = () => {
    setResetOpen(false);
    setResetText("");
    setResetError(null);
  };

  /** Hapus semua kiriman semua tim (`admin_reset_submissions`); dialog tetap terbuka dengan pesan galat bila gagal. */
  const runReset = async () => {
    if (resetBusy) return;
    setResetBusy(true);
    setResetError(null);
    try {
      const res = await resetSubmissions();
      if (res.ok) {
        toast.success(
          `Semua kiriman dihapus: ${res.data.scratch} Scratch, ${res.data.website} Website.`,
        );
        closeReset();
      } else {
        setResetError(res.message);
      }
    } catch {
      setResetError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setResetBusy(false);
      void refresh();
    }
  };

  const totalSent = page.contests.reduce((n, c) => n + c.sent, 0);
  const sentAny = page.teams.filter((t) => t.lastUpdatedAt !== null).length;

  return (
    <div className="flex flex-col gap-6">
      {stale ? (
        <p role="status" className="text-ink-muted text-sm">
          Data terbaru belum bisa dimuat. Yang tampil mungkin sudah lama.
        </p>
      ) : null}

      <Card aria-label="Pengumpulan lomba">
        <CardHeader
          eyebrow={`${sentAny} dari ${page.totalTeams} tim sudah mengirim`}
          title="Pengumpulan lomba"
        />

        <section
          aria-label="Kontrol pengumpulan"
          className="rounded-row border-line bg-field mb-5 flex flex-wrap items-center justify-between gap-3 border p-4"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-ink text-lg font-semibold">Status pengumpulan</h3>
              {status === "open" ? (
                <StatusPill tone="ok">Dibuka</StatusPill>
              ) : status === "closed" ? (
                <StatusPill tone="bad">Ditutup</StatusPill>
              ) : (
                <Chip tone="accent">
                  Sebagian dibuka (
                  {page.contests
                    .filter((c) => c.isOpen)
                    .map((c) => CONTESTS[c.contest].label)
                    .join(", ")}
                  )
                </Chip>
              )}
            </div>
            <p className="text-ink-muted tnum text-sm">
              {page.contests
                .map((c) => `${CONTESTS[c.contest].label} ${c.sent} dari ${page.totalTeams} tim`)
                .join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {page.contests.map((b) => (
              <IconButton
                key={b.contest}
                variant="secondary"
                icon={Download}
                label={`Unduh CSV ${CONTESTS[b.contest].label}`}
                tooltip={`Unduh CSV ${CONTESTS[b.contest].label} (semua tim)`}
                onClick={() => downloadText(submissionsFilename(b.contest), submissionsCsv(b))}
                disabled={b.rows.length === 0}
              />
            ))}
            <Button
              variant="secondary"
              onClick={() => setResetOpen(true)}
              disabled={busy || totalSent === 0}
            >
              <Trash2 className="size-5" aria-hidden />
              Reset kiriman
            </Button>
            <Button
              variant={allOpen ? "danger" : "primary"}
              onClick={() => void toggle()}
              loading={busy}
              loadingText="Menyimpan…"
              disabled={busy}
            >
              {allOpen ? (
                <DoorClosed className="size-5" aria-hidden />
              ) : (
                <DoorOpen className="size-5" aria-hidden />
              )}
              {allOpen ? "Tutup pengumpulan" : "Buka pengumpulan"}
            </Button>
          </div>
        </section>

        {page.teams.length === 0 ? (
          <p className="text-ink-muted text-base">Belum ada tim terdaftar.</p>
        ) : (
          <DataTable
            caption="Kiriman semua tim"
            head={["Tim", "Scratch", "Website", "Terakhir dikirim", ""]}
            widths={[220, 0, 0, 190, 72]}
            minWidth={900}
            align={["left", "left", "left", "left", "right"]}
          >
            {page.teams.map((t) => (
              <tr key={t.teamId}>
                <td className="text-lg font-semibold">{t.teamName}</td>
                {CONTEST_KEYS.map((k) => (
                  <td key={k} className="min-w-0">
                    <Entry
                      row={t.entries[k]}
                      href={t.entries[k] ? submissionDetailHref(t.teamId, k) : null}
                    />
                  </td>
                ))}
                <td className="tnum text-ink-muted">
                  {t.lastUpdatedAt
                    ? `${formatDateWib(t.lastUpdatedAt)}, ${formatTimeSecondsWib(t.lastUpdatedAt)}`
                    : "–"}
                </td>
                <td className="text-right">
                  <IconButton
                    variant="secondary"
                    icon={Eye}
                    label={`Detail kiriman ${t.teamName}`}
                    tooltip="Lihat kiriman terbaru kedua lomba"
                    onClick={() => setDetail({ id: t.teamId, name: t.teamName })}
                  />
                </td>
              </tr>
            ))}
          </DataTable>
        )}
      </Card>
      <ConfirmDialog
        open={resetOpen}
        onOpenChange={(o) => !o && closeReset()}
        title="Reset semua kiriman?"
        description={
          <>
            Semua kiriman (judul, deskripsi, dan link) dari{" "}
            <strong className="text-ink">{sentAny} tim</strong> di lomba Scratch dan Website dihapus
            ({page.contests.map((c) => `${CONTESTS[c.contest].label} ${c.sent}`).join(", ")}). Tim bisa
            mengirim lagi dari awal selama pengumpulan dibuka; status buka/tutup tidak berubah. Ini tidak
            bisa dibatalkan.
          </>
        }
        confirmLabel="Hapus semua kiriman"
        tone="danger"
        loading={resetBusy}
        error={resetError}
        confirmDisabled={resetText.trim().toUpperCase() !== "RESET"}
        onConfirm={() => void runReset()}
      >
        <label className="mt-3 flex flex-col gap-1.5">
          <span className="text-ink text-base font-semibold">
            Ketik <strong>RESET</strong> untuk melanjutkan
          </span>
          <input
            value={resetText}
            onChange={(e) => setResetText(e.target.value)}
            autoComplete="off"
            disabled={resetBusy}
            className="rounded-control border-line bg-field text-ink focus:border-brand-text min-h-12 w-full border px-4 text-lg"
          />
        </label>
      </ConfirmDialog>
      <SubmissionDetailDialog team={detail} page={page} onOpenChange={(o) => !o && setDetail(null)} />
    </div>
  );
}

/**
 * Isi sel satu lomba: judul kiriman (atau penanda kiriman lama tanpa judul) sebagai tautan ke halaman detail lomba itu, atau
 * "Belum mengirim" (tidak bisa ditekan: belum ada yang dilihat).
 */
function Entry({ row, href }: { row: SubmissionRow | null; href: string | null }) {
  if (!row || !href) return <span className="text-ink-muted">Belum mengirim</span>;
  return (
    <Link
      href={href}
      className="hover:text-brand-text focus-visible:text-brand-text flex min-w-0 items-center gap-2 underline-offset-4 hover:underline"
    >
      <CheckCircle2 className="text-ok-text size-5 shrink-0" aria-label="Sudah mengirim" />
      <span className="text-ink truncate font-medium" title={row.title ?? undefined}>
        {row.title ?? "Belum ada judul"}
      </span>
    </Link>
  );
}
