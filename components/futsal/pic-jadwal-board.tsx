"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { FutsalMatchDialog } from "@/components/admin/futsal-match-dialog";
import { useFutsalBoard } from "@/components/futsal/use-futsal-board";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { deleteMatch } from "@/lib/futsal/actions";
import { matchTitle, type FutsalBoard, type FutsalMatch, type TeamOption } from "@/lib/futsal/standings";
import type { ActionResult } from "@/lib/schemas/common";

/**
 * Halaman Jadwal untuk PIC (ponsel, menu "Jadwal" di laci PIC): tambah pertandingan sendiri (tahap, grup, nomor, jam sesi; grup otomatis mengikuti grup tim),
 * lihat seluruh jadwal (terjadwal, berlangsung, selesai) dan hapus jadwal yang BELUM mulai bila salah buat. Memulai dan mencatat skor ada di halaman Futsal.
 * Berubah lewat sinyal realtime `futsal`.
 */
export function PicJadwalBoard({
  initial,
  teams,
  live = true,
}: {
  initial: FutsalBoard;
  teams: TeamOption[];
  /** false hanya untuk pratinjau /dev. */
  live?: boolean;
}) {
  const { data: board, stale, refresh } = useFutsalBoard("pic-jadwal", initial, live);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<FutsalMatch | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scheduled = board.matches.filter((m) => m.status === "scheduled");
  const running = board.matches.filter((m) => m.status === "live");
  const finished = board.matches.filter((m) => m.status === "finished");

  const runDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    setError(null);
    const res = await deleteMatch({ matchId: deleting.id }).catch((): ActionResult => ({
      ok: false,
      message: "Koneksi bermasalah. Coba lagi.",
      code: null,
      retryable: true,
    }));
    setBusy(false);
    if (res.ok) {
      toast.success("Jadwal dihapus.");
      setDeleting(null);
    } else {
      setError(res.message);
    }
    void refresh();
  };

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-brand-text text-[13px] font-semibold tracking-[0.12em] uppercase">Lomba hari ke-4</p>
          <h1 className="text-ink text-[32px] leading-[1.15] font-bold tracking-tight">Jadwal</h1>
        </div>
        {stale ? <Chip tone="bad">Data lama</Chip> : null}
      </header>

      <Button size="lg" block onClick={() => setCreating(true)} disabled={teams.length < 2}>
        <Plus className="size-5" aria-hidden />
        Tambah pertandingan
      </Button>

      <Card className="p-4">
        <CardHeader eyebrow="Belum mulai" title={`Terjadwal (${scheduled.length})`} />
        {scheduled.length === 0 ? (
          <p className="text-ink-muted text-base">Belum ada jadwal. Tambahkan dengan tombol di atas.</p>
        ) : (
          <ul className="flex flex-col gap-2" aria-label="Pertandingan terjadwal">
            {scheduled.map((m) => (
              <li key={m.id} className="bg-field rounded-row flex items-center gap-3 px-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-ink text-base font-semibold break-words">
                    {m.teamA.name} <span className="text-ink-muted font-medium">vs</span> {m.teamB.name}
                  </p>
                  <p className="text-ink-muted text-sm">
                    {matchTitle(m)}
                    {m.matchNo ? ` · #${m.matchNo}` : ""}
                    {m.slot ? ` · ${m.slot}` : ""}
                  </p>
                </div>
                <Button
                  size="icon"
                  variant="danger"
                  aria-label={`Hapus jadwal ${m.teamA.name} vs ${m.teamB.name}`}
                  onClick={() => {
                    setError(null);
                    setDeleting(m);
                  }}
                >
                  <Trash2 className="size-5" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {running.length > 0 ? (
        <Card className="p-4">
          <CardHeader eyebrow="Sekarang" title={`Berlangsung (${running.length})`} />
          <ul className="flex flex-col gap-2">
            {running.map((m) => (
              <MatchLine key={m.id} match={m} />
            ))}
          </ul>
        </Card>
      ) : null}

      {finished.length > 0 ? (
        <Card className="p-4">
          <CardHeader eyebrow="Selesai" title={`Hasil (${finished.length})`} />
          <ul className="flex flex-col gap-2">
            {finished.map((m) => (
              <MatchLine key={m.id} match={m} />
            ))}
          </ul>
        </Card>
      ) : null}

      <FutsalMatchDialog
        open={creating}
        teams={teams}
        onOpenChange={setCreating}
        onDone={() => {
          toast.success("Pertandingan ditambahkan.");
          void refresh();
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => {
          if (!o) {
            setDeleting(null);
            setError(null);
          }
        }}
        title="Hapus jadwal pertandingan?"
        description={
          deleting ? (
            <>
              {deleting.teamA.name} vs {deleting.teamB.name} dihapus dari jadwal. Hanya bisa untuk pertandingan yang belum dimulai.
            </>
          ) : null
        }
        confirmLabel="Hapus"
        tone="danger"
        loading={busy}
        error={error}
        onConfirm={() => void runDelete()}
      />
    </div>
  );
}

function MatchLine({ match }: { match: FutsalMatch }) {
  return (
    <li className="bg-field rounded-row px-3 py-3">
      <p className="text-ink text-base font-semibold break-words">
        {match.teamA.name} {match.status === "scheduled" ? "vs" : `${match.goalsA}–${match.goalsB}`} {match.teamB.name}
        {match.woSide ? <span className="text-bad-text ml-2 text-xs font-semibold">WO</span> : null}
      </p>
      <p className="text-ink-muted text-sm">
        {matchTitle(match)}
        {match.matchNo ? ` · #${match.matchNo}` : ""}
        {match.slot ? ` · ${match.slot}` : ""}
      </p>
    </li>
  );
}
