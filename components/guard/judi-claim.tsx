"use client";

import { Check, Hourglass, X } from "lucide-react";
import { AnimatedRupiah } from "@/components/guard/animated-rupiah";
import { Button } from "@/components/ui/button";
import {
  formatPercent,
  netOf,
  type JudiClaim,
  type JudiEntry,
  type JudiRound,
  type JudiUnclaimed,
} from "@/lib/judi/view";
import { formatRupiah } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * Hasil pencairan satu tim yang baru memindai kartunya: jumlah yang masuk berhitung naik, plus rincian bid → kembali per ronde.
 * Saldo sudah masuk di database sebelum panel ini tampil; panel hanya memberi tahu tim.
 */
export function ClaimResult({ claim, onClose }: { claim: JudiClaim; onClose: () => void }) {
  const bid = claim.items.reduce((n, i) => n + i.amount, 0);
  const net = claim.total - bid;
  return (
    <section
      role="status"
      aria-label={`Saldo diterima ${claim.teamName}`}
      className="rounded-panel bg-card shadow-card border-ok-text flex flex-col gap-3 border-[3px] px-4 py-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-ok-text flex items-center gap-1.5 text-[13px] font-semibold tracking-[0.12em] uppercase">
            <Check className="size-4" aria-hidden /> Saldo diterima
          </p>
          <p className="text-ink truncate text-[28px] leading-tight font-bold">{claim.teamName}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup"
          className="rounded-control bg-tint text-ink hover:bg-soft grid size-10 shrink-0 place-items-center"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <AnimatedRupiah from={0} to={claim.total} className="text-ink text-[44px] leading-none font-bold" />
      <p className="sr-only">{`Diterima ${formatRupiah(claim.total)}`}</p>
      <ul className="flex flex-col gap-1">
        {claim.items.map((i, idx) => (
          <li
            key={`${i.roundId}-${idx}`}
            className="text-ink-muted flex items-baseline justify-between gap-3 text-base"
          >
            <span>
              Bid {formatRupiah(i.amount)} · {i.correctCount} benar · {formatPercent(i.pctBps)}
            </span>
            <span className="money text-ink font-semibold">{formatRupiah(i.payout)}</span>
          </li>
        ))}
      </ul>
      <p className={cn("text-base font-semibold", net < 0 ? "text-bad-text" : "text-ok-text")}>
        {net === 0 ? "Impas" : net > 0 ? `Untung ${formatRupiah(net)}` : `Rugi ${formatRupiah(-net)}`}
        <span className="text-ink-muted money ml-2 font-medium">
          · saldo sekarang {formatRupiah(claim.cash)}
        </span>
      </p>
      <Button variant="secondary" size="lg" block onClick={onClose}>
        Tutup
      </Button>
    </section>
  );
}

/**
 * Pencairan: ronde terakhir yang selesai, tiap tim ditandai "Menunggu scan" atau "Diterima". Hasil dari ronde yang lebih lama yang
 * belum diambil (`unclaimed`) tetap tampil di bawahnya. `onNew` menutup ringkasan (ronde baru tidak ditahan oleh yang belum diambil).
 */
export function SettlementBoard({
  round,
  unclaimed,
  onNew,
}: {
  round: JudiRound | null;
  unclaimed: readonly JudiUnclaimed[];
  onNew: () => void;
}) {
  const entries: JudiEntry[] = round ? round.entries.filter((e) => e.status === "settled") : [];
  const olderPending = unclaimed.filter((u) => u.roundId !== round?.id);
  const waiting = entries.filter((e) => e.claimedAt === null).length;
  if (entries.length === 0 && olderPending.length === 0) return null;
  return (
    <section
      aria-labelledby="pencairan"
      className="rounded-panel bg-card shadow-card border-ok-text flex flex-col gap-3 border-2 px-4 py-4"
    >
      <div>
        <h2 id="pencairan" className="text-ink text-xl font-bold">
          {entries.length > 0 ? "Ronde selesai: pencairan" : "Hasil belum diambil"}
        </h2>
        <p className="text-ink-muted text-base font-medium">
          {waiting + olderPending.length > 0
            ? "Saldo belum masuk. Tiap tim memindai kartunya di kamera untuk menerima."
            : "Semua tim sudah menerima hasilnya."}
        </p>
      </div>
      {entries.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {entries.map((e) => {
            const net = netOf(e);
            const done = e.claimedAt !== null;
            return (
              <li key={e.teamId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-base">
                <span className="text-ink min-w-0 flex-1 basis-40 font-semibold break-words">
                  {e.teamName} <span className="text-ink-muted font-medium">· {e.correctCount} benar</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {done ? (
                    <span className="money text-ok-text font-semibold">
                      {formatRupiah(e.payout)}
                      <span className="text-ink-muted ml-1 text-sm font-medium">
                        ({net === 0 ? "impas" : `${net < 0 ? "−" : "+"}${formatRupiah(Math.abs(net))}`})
                      </span>
                    </span>
                  ) : (
                    <span className="text-accent-text bg-accent/15 rounded-full px-2.5 py-1 text-sm font-semibold">
                      Menunggu scan
                    </span>
                  )}
                  {done ? (
                    <Check className="text-ok-text size-5" aria-label="Diterima" />
                  ) : (
                    <Hourglass className="text-accent-text size-5" aria-hidden />
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {olderPending.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-ink-muted text-sm font-semibold">Dari ronde sebelumnya, belum diambil</p>
          <ul className="flex flex-col gap-1.5">
            {olderPending.map((u) => (
              <li
                key={`${u.roundId}-${u.teamId}`}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-base"
              >
                <span className="text-ink min-w-0 flex-1 basis-40 font-semibold break-words">{u.teamName}</span>
                <span className="text-accent-text bg-accent/15 shrink-0 rounded-full px-2.5 py-1 text-sm font-semibold">
                  Menunggu scan
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {entries.length > 0 ? (
        <Button size="lg" block onClick={onNew} className="min-h-14">
          Ronde baru
        </Button>
      ) : null}
    </section>
  );
}
