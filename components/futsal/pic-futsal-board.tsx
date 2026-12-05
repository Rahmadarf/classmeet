"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { FutsalMatchDialog } from "@/components/admin/futsal-match-dialog";
import { MatchControlList } from "@/components/futsal/match-control";
import { StandingsTable } from "@/components/futsal/standings-table";
import { useFutsalBoard } from "@/components/futsal/use-futsal-board";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import type { FutsalBoard, TeamOption } from "@/lib/futsal/standings";

/**
 * Futsal untuk PIC (ponsel): pertandingan live (gol +/-, hasil, WO, kartu per pemain), pertandingan terjadwal (Mulai, atau hapus jadwal yang salah buat), lalu
 * klasemen per grup. PIC juga boleh MENAMBAH jadwal pertandingan sendiri (tombol Tambah pertandingan; sama dengan admin). Impor jadwal dari sheet, buka ulang,
 * lempar koin, sanksi, dan reset tetap di /admin/futsal. Berubah lewat sinyal realtime `futsal`.
 */
export function PicFutsalBoard({
  initial,
  teams = [],
  live = true,
}: {
  initial: FutsalBoard;
  /** Daftar tim + grup untuk pemilih lawan di dialog Tambah pertandingan. */
  teams?: TeamOption[];
  /** false hanya untuk pratinjau /dev. */
  live?: boolean;
}) {
  const { data: board, stale, refresh } = useFutsalBoard("pic-futsal", initial, live);
  const [creating, setCreating] = useState(false);
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-brand-text text-[13px] font-semibold tracking-[0.12em] uppercase">Lomba hari ke-4</p>
          <h1 className="text-ink text-[32px] leading-[1.15] font-bold tracking-tight">Futsal</h1>
        </div>
        {stale ? <Chip tone="bad">Data lama</Chip> : null}
      </header>
      <Button size="lg" variant="secondary" block onClick={() => setCreating(true)} disabled={teams.length < 2}>
        <Plus className="size-5" aria-hidden />
        Tambah pertandingan
      </Button>
      <MatchControlList matches={board.matches} onChanged={() => void refresh()} canDelete />
      <Card className="p-4">
        <CardHeader eyebrow="Real-time" title="Klasemen" />
        <StandingsTable groups={board.groups} />
      </Card>
      <FutsalMatchDialog
        open={creating}
        teams={teams}
        onOpenChange={setCreating}
        onDone={() => {
          toast.success("Pertandingan ditambahkan.");
          void refresh();
        }}
      />
    </div>
  );
}
