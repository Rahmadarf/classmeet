"use client";

import { useMemo } from "react";
import { fetchFutsalBoard } from "@/lib/futsal/data";
import type { FutsalBoard } from "@/lib/futsal/standings";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { useRealtime } from "@/lib/query/use-realtime";
import { createClient } from "@/lib/supabase/client";

/**
 * Papan futsal untuk admin dan PIC: data awal dari server, polling cadangan 10 detik, dan ambil ulang seketika saat ada sinyal realtime
 * `futsal` (gol, kartu, mulai/selesai dari perangkat mana pun). `refresh` dipanggil juga sesudah aksi sendiri. `live=false` hanya untuk pratinjau /dev (data contoh, tanpa polling).
 */
export function useFutsalBoard(name: string, initial: FutsalBoard, live = true) {
  const supabase = useMemo(() => createClient(), []);
  const page = useLivePage({
    key: qk.futsal.board,
    label: "futsal",
    initial,
    pollMs: 10_000,
    fetch: () => fetchFutsalBoard(supabase),
    enabled: live,
  });
  const { refresh } = page;
  useRealtime(name, [{ event: "*", table: "futsal", onEvent: () => void refresh() }], live);
  return page;
}
