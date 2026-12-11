"use client";

import { Coins, History } from "lucide-react";
import { useMemo } from "react";
import { EmptyState } from "@/components/states";
import { Card } from "@/components/ui/card";
import { fetchPayoutHistory, type PayoutHistory } from "@/lib/guard/payout-history";
import { dayKeyWib, formatDateWib, formatRupiah, formatTimeWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { useRealtime } from "@/lib/query/use-realtime";
import { createClient } from "@/lib/supabase/client";

const POLL_MS = 10_000;

/**
 * Riwayat pemberian saldo (hadiah) pos ini ke tiap tim (scripts/sql/pos-payout-history.sql): total, ringkasan per tim, lalu daftar terbaru dulu
 * dengan tim, jumlah, waktu (WIB), dan keterangan ("Juara N" / catatan). Hanya baca. Data awal dari server, diperbarui oleh event WebSocket
 * `payouts` (pemberitahuan saja) dengan polling 10 dtk sebagai cadangan.
 */
export function RiwayatBoard({ initial }: { initial: PayoutHistory }) {
  const supabase = useMemo(() => createClient(), []);
  const {
    data: h,
    stale,
    refresh,
  } = useLivePage({
    key: qk.payoutHistory,
    label: "payout-history",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchPayoutHistory(supabase),
  });
  useRealtime("guard-payout-history", [{ event: "INSERT", table: "payouts", onEvent: () => void refresh() }]);

  // Kelompokkan per hari WIB; urutan baris sudah terbaru dulu dari server.
  const days = useMemo(() => {
    const out: { key: string; label: string; rows: PayoutHistory["rows"] }[] = [];
    for (const r of h.rows) {
      const key = dayKeyWib(r.createdAt);
      const last = out[out.length - 1];
      if (last && last.key === key) last.rows.push(r);
      else out.push({ key, label: formatDateWib(r.createdAt), rows: [r] });
    }
    return out;
  }, [h.rows]);

  return (
    <>
      <header className="mb-5">
        <p className="text-brand-text mb-1 text-[13px] font-semibold tracking-[0.12em] uppercase">Pos</p>
        <h1 className="text-ink text-[32px] leading-[1.15] font-bold tracking-tight">Riwayat saldo</h1>
        <p className="text-ink-muted mt-1.5 text-lg">Hadiah yang sudah diberikan pos ini ke tiap tim.</p>
      </header>
      {stale ? (
        <p role="status" className="text-ink-muted mb-4 text-sm">
          Data belum bisa diperbarui, mencoba lagi…
        </p>
      ) : null}

      {h.count === 0 ? (
        <Card>
          <EmptyState
            icon={<History />}
            title="Belum ada hadiah"
            description="Hadiah yang kamu berikan ke tim akan muncul di sini."
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-5">
          <Card className="flex items-center gap-4">
            <span aria-hidden className="bg-nav-active text-brand-text grid size-12 shrink-0 place-items-center rounded-full">
              <Coins className="size-6" />
            </span>
            <div className="min-w-0">
              <p className="text-ink-muted text-sm font-medium">Total diberikan</p>
              <p className="text-ink text-[28px] leading-tight font-bold tabular-nums">{formatRupiah(h.grandTotal)}</p>
              <p className="text-ink-muted text-sm">
                {h.count} hadiah · {h.totals.length} tim
              </p>
            </div>
          </Card>

          <Card aria-labelledby="riwayat-per-tim" className="flex flex-col gap-1">
            <h2 id="riwayat-per-tim" className="text-ink mb-1 text-xl font-bold">
              Per tim
            </h2>
            <ul className="divide-line divide-y">
              {h.totals.map((t) => (
                <li key={t.teamId} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-ink truncate text-base font-semibold">{t.teamName}</p>
                    <p className="text-ink-muted text-sm">{t.count}× hadiah</p>
                  </div>
                  <p className="text-ink shrink-0 text-base font-bold tabular-nums">{formatRupiah(t.total)}</p>
                </li>
              ))}
            </ul>
          </Card>

          <section aria-labelledby="riwayat-terbaru" className="flex flex-col gap-3">
            <h2 id="riwayat-terbaru" className="text-ink text-xl font-bold">
              Terbaru
            </h2>
            {days.map((d) => (
              <Card key={d.key} className="flex flex-col gap-1">
                <p className="text-ink-muted text-sm font-semibold">{d.label}</p>
                <ul className="divide-line divide-y">
                  {d.rows.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-ink truncate text-base font-semibold">{r.teamName}</p>
                        <p className="text-ink-muted text-sm">
                          {formatTimeWib(r.createdAt)} WIB{r.note ? ` · ${r.note}` : ""}
                        </p>
                      </div>
                      <p className="text-ok-text shrink-0 text-base font-bold tabular-nums">+{formatRupiah(r.amount)}</p>
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
            {h.count > h.rows.length ? (
              <p className="text-ink-muted text-center text-sm">
                Menampilkan {h.rows.length} hadiah terbaru dari {h.count}. Total di atas mencakup semuanya.
              </p>
            ) : null}
          </section>
        </div>
      )}
    </>
  );
}
