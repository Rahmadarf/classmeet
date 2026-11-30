"use client";

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { RealtimeClient, wsUrlFor, type RealtimeEvent } from "@/lib/realtime/client";
import { parseTeamFilter, type RealtimeTable, type SubEvent } from "@/lib/realtime/protocol";
import { createClient } from "@/lib/supabase/client";

export type { RealtimeEvent };

export type RealtimeListener = {
  event: SubEvent;
  table: RealtimeTable;
  /** Penyaring gaya PostgREST yang didukung: hanya `team_id=eq.<id>` (untuk `payouts`). */
  filter?: string;
  onEvent: (event: RealtimeEvent) => void | Promise<void>;
};

// Satu koneksi WebSocket bersama per tab (modul), bukan satu per komponen. `onResync` memakai QueryClient terbaru yang terpasang.
let shared: RealtimeClient | null = null;
let latestQueryClient: QueryClient | null = null;

function getClient(): RealtimeClient {
  if (shared) return shared;
  const supabase = createClient();
  shared = new RealtimeClient({
    url: () => wsUrlFor(window.location),
    getToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
    // Tersambung KEMBALI sesudah putus, atau server melapor notifikasi mungkin terlewat: ambil ulang semua data aktif.
    onResync: () => void latestQueryClient?.invalidateQueries(),
  });
  // Token diperbarui (atau masuk/keluar): kirim ulang ke server.
  supabase.auth.onAuthStateChange((event) => {
    if (event === "TOKEN_REFRESHED" || event === "SIGNED_IN") void shared?.refreshAuth();
  });
  return shared;
}

/**
 * Pendengar perubahan data lewat WebSocket `/ws` (server/index.ts; sumbernya LISTEN/NOTIFY Postgres, menggantikan Supabase Realtime).
 * Hanya PEMBERITAHUAN: isi `onEvent` biasanya cukup `queryClient.invalidateQueries(...)`; sumber kebenaran tetap hasil RPC/PostgREST
 * dengan JWT + RLS. Bila koneksi putus lalu tersambung ulang, seluruh query aktif diambil ulang (notifikasi yang terlewat tidak
 * boleh dipercaya). Polling TanStack Query tetap jadi cadangan bila WebSocket tidak tersedia.
 *
 * `enabled: false` (mis. pratinjau tanpa data langsung) tidak berlangganan. `listeners` boleh dibuat ulang tiap render: langganan hanya
 * dibuat ulang saat `name` atau bentuk daftarnya (event/table/filter) berubah, dan `onEvent` terbaru selalu yang dipakai.
 */
export function useRealtime(name: string, listeners: RealtimeListener[], enabled = true) {
  const queryClient = useQueryClient();
  const latest = useRef(listeners);
  useEffect(() => {
    latest.current = listeners;
  });
  const shape = JSON.stringify(listeners.map(({ event, table, filter }) => [event, table, filter ?? null]));

  useEffect(() => {
    if (!enabled) return;
    latestQueryClient = queryClient;
    const client = getClient();
    const unsubs: (() => void)[] = [];
    latest.current.forEach((l, i) => {
      const teamId = parseTeamFilter(l.filter);
      if (teamId === "invalid") {
        console.warn(`[realtime:${name}] filter tidak didukung: ${l.filter}`);
        return;
      }
      unsubs.push(
        client.subscribe({ table: l.table, event: l.event, ...(teamId ? { teamId } : {}) }, (e) => {
          void latest.current[i]?.onEvent(e);
        }),
      );
    });
    return () => unsubs.forEach((u) => u());
  }, [queryClient, name, shape, enabled]);
}
