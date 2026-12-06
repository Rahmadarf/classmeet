"use client";

import { MatchControlList } from "@/components/futsal/match-control";
import { StandingsTable } from "@/components/futsal/standings-table";
import { useFutsalBoard } from "@/components/futsal/use-futsal-board";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import type { FutsalBoard } from "@/lib/futsal/standings";

/**
 * Futsal untuk PIC (ponsel): pertandingan live (gol +/-, hasil, WO, kartu per pemain), pertandingan terjadwal berikutnya (Mulai), lalu klasemen per grup.
 * Menambah/menghapus jadwal ada di halaman terpisah "Jadwal" (/pic/futsal/jadwal, menu di laci PIC). Berubah lewat sinyal realtime `futsal`.
 */
export function PicFutsalBoard({ initial, live = true }: { initial: FutsalBoard; /** false hanya untuk pratinjau /dev. */ live?: boolean }) {
  const { data: board, stale, refresh } = useFutsalBoard("pic-futsal", initial, live);
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-brand-text text-[13px] font-semibold tracking-[0.12em] uppercase">Lomba hari ke-4</p>
          <h1 className="text-ink text-[32px] leading-[1.15] font-bold tracking-tight">Futsal</h1>
        </div>
        {stale ? <Chip tone="bad">Data lama</Chip> : null}
      </header>
      <MatchControlList matches={board.matches} onChanged={() => void refresh()} />
      <Card className="p-4">
        <CardHeader eyebrow="Real-time" title="Klasemen" />
        <StandingsTable groups={board.groups} />
      </Card>
    </div>
  );
}
