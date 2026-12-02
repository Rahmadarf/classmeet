"use client";

import { Timer } from "lucide-react";
import { useTick } from "@/lib/hooks/use-tick";
import { formatClock, remainingMs } from "@/lib/judi/cards";
import { cn } from "@/lib/utils";

/**
 * Sisa waktu ronde kartu, besar, untuk penjaga. Dihitung dari jam SERVER (`ends_at` dan `server_now_ms` pada saat data diambil,
 * `fetchedAt` = jam peramban saat itu), jadi tidak terpengaruh jam laptop yang salah. Berhenti di 00:00.
 */
export function JudiClock({
  endsAt,
  serverNowMs,
  fetchedAt,
  className,
  compact = false,
  caption = "sisa waktu",
  overCaption = "Waktu habis, tebakan ditutup",
}: {
  endsAt: string | null;
  serverNowMs: number;
  fetchedAt: number;
  className?: string;
  /** Satu baris kecil (angka + keterangan sebaris), untuk bilah di atas papan nomor. */
  compact?: boolean;
  /** Keterangan di samping angka dan saat habis (bawaan untuk jam ronde; Waktu Mengingat memakai teks sendiri). */
  caption?: string;
  overCaption?: string;
}) {
  const now = useTick(250);
  const ms = remainingMs(endsAt, serverNowMs, fetchedAt, now ?? fetchedAt);
  if (ms === null) return null;
  const urgent = ms > 0 && ms <= 10_000;
  const over = ms === 0;
  return (
    <div
      role="timer"
      aria-label="Sisa waktu ronde"
      className={cn("flex items-center", compact ? "gap-2" : "gap-3", className)}
    >
      <Timer
        className={cn(
          compact ? "size-6" : "size-9",
          "shrink-0",
          over || urgent ? "text-bad-text" : "text-brand-text",
        )}
        aria-hidden
      />
      <div className={compact ? "flex items-baseline gap-2" : undefined}>
        <p
          className={cn(
            "tnum font-mono leading-none font-bold tracking-tight",
            compact ? "text-[32px]" : "text-[56px]",
            over || urgent ? "text-bad-text" : "text-ink",
          )}
        >
          {formatClock(ms)}
        </p>
        <p className="text-ink-muted text-sm font-medium">{over ? overCaption : caption}</p>
      </div>
    </div>
  );
}
