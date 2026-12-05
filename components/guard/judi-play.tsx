"use client";

import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SLOT_COUNT } from "@/lib/judi/cards";
import { cn } from "@/lib/utils";

export type ActiveTeam = { teamId: string; name: string };
export type PickOutcome = { teamName: string; pair: boolean; a: number; b: number; nextName: string | null };

/**
 * Tebakan kartu untuk SATU tim aktif (dipilih dengan memindai kartunya atau mengeklik namanya). Tanpa kolom isian: penjaga memilih
 * dua kartu di papan nomor lalu menekan **Tebak** atau Enter di laptop. Mengeklik kartu ketiga mengganti kartu
 * KEDUA dan mempertahankan yang pertama; mengeklik kartu yang sudah terpilih membatalkannya. Enter dan Esc ditangani `JudiBoardView`.
 * Database tetap penegak aturan (waktu, kartu terpasang, tim ikut ronde).
 */
export function PickPanel({
  team,
  nextName,
  selected,
  busy,
  disabled,
  onSubmit,
}: {
  /** Tim yang sedang mendapat giliran (dari server); null bila giliran belum ditentukan. */
  team: ActiveTeam | null;
  /** Tim berikutnya sesudah tebakan ini (urutan daftar, berputar). */
  nextName: string | null;
  /** Nomor kartu terpilih (0..2), urut klik. */
  selected: readonly number[];
  busy: boolean;
  /** Waktu habis atau ronde tidak berjalan. */
  disabled: boolean;
  onSubmit: () => void;
}) {
  if (!team) {
    return (
      <div className="rounded-panel border-line text-ink-muted border-2 border-dashed px-4 py-6 text-center text-base font-medium">
        Giliran belum ditentukan. Klik nama tim yang menebak di daftar tim.
      </div>
    );
  }
  const ready = selected.length === 2;
  return (
    <section
      aria-label={`Tebakan ${team.name}`}
      className="rounded-panel bg-card shadow-card border-cyan-text flex flex-col gap-2 border-2 px-3 py-2.5 lg:py-3"
    >
      <div className="min-w-0">
        <p className="text-brand-text text-[11px] font-semibold tracking-[0.12em] uppercase">Giliran menebak</p>
        <p className="text-ink truncate text-xl leading-tight font-bold">{team.name}</p>
        {nextName ? <p className="text-ink-muted truncate text-sm font-medium">Berikutnya: {nextName}</p> : null}
      </div>

      {/* Dua nomor terpilih dan tombol Tebak dalam satu baris: tetap terlihat di ponsel saat papan nomor digulir. */}
      <div className="flex items-center gap-2.5" aria-live="polite">
        {[0, 1].map((i) => (
          <span
            key={i}
            className={cn(
              "tnum grid h-12 w-12 shrink-0 place-items-center rounded-[8px] border-2 text-[22px] font-bold",
              selected[i] !== undefined
                ? "border-cyan-text bg-primary text-on-primary"
                : "border-line text-ink-muted/50 border-dashed",
            )}
          >
            {selected[i] ?? "?"}
          </span>
        ))}
        <Button
          size="md"
          disabled={!ready || disabled}
          loading={busy}
          onClick={onSubmit}
          className="min-h-12 flex-1 font-bold"
        >
          Tebak
        </Button>
      </div>

      <p className={cn("hidden text-sm font-medium lg:block", ready ? "text-ink" : "text-ink-muted")}>
        {ready
          ? "Tekan Tebak (atau Enter). Pilih kartu lain untuk mengganti kartu kedua."
          : selected.length === 1
            ? "Pilih satu kartu lagi di papan nomor."
            : "Pilih dua kartu di papan nomor."}
      </p>
    </section>
  );
}

/** Hasil tebakan terakhir ("Pair! +1" atau "Bukan pair"), tetap tampil sampai tebakan berikutnya. */
export function PickOutcomeBanner({ outcome }: { outcome: PickOutcome | null }) {
  if (!outcome) return null;
  return (
    <div
      role="status"
      className={cn(
        "rounded-panel flex items-center gap-3 border-2 px-3 py-2 lg:px-4 lg:py-3",
        outcome.pair ? "border-ok-text bg-ok/12" : "border-line bg-card",
      )}
    >
      {outcome.pair ? (
        <Check className="text-ok-text size-6 shrink-0" aria-hidden />
      ) : (
        <X className="text-ink-muted size-6 shrink-0" aria-hidden />
      )}
      <p className="text-ink min-w-0 text-base font-semibold lg:text-lg">
        {outcome.pair ? "Pair! +1" : "Bukan pair"}
        <span className="text-ink-muted ml-2 text-sm font-medium lg:text-base">
          {outcome.teamName} · {outcome.a} &amp; {outcome.b}
          {outcome.nextName ? ` · giliran ${outcome.nextName}` : ""}
        </span>
      </p>
    </div>
  );
}

/**
 * Papan nomor 1..52 (laptop 13 × 4; ponsel 6 kolom supaya tiap nomor cukup besar untuk jari), hanya angka (tanpa wajah kartu). Kartu yang sudah terpasang dipudarkan dan tidak bisa diklik;
 * nomor yang terpilih diberi warna. Aturan klik: `toggleSlot` di lib/judi/cards.ts.
 */
export function SlotBoard({
  taken,
  selected,
  disabled,
  onPick,
}: {
  taken: ReadonlySet<number>;
  selected: readonly number[];
  disabled: boolean;
  onPick: (slot: number) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Papan nomor kartu"
      className="grid grid-cols-6 gap-1.5 sm:grid-cols-9 lg:grid-cols-[repeat(13,minmax(0,1fr))] lg:gap-1"
    >
      {Array.from({ length: SLOT_COUNT }, (_, i) => i + 1).map((n) => {
        const isTaken = taken.has(n);
        const isSel = selected.includes(n);
        return (
          <button
            key={n}
            type="button"
            disabled={disabled || isTaken}
            aria-label={isTaken ? `Kartu ${n}, sudah terpasang` : `Kartu ${n}`}
            aria-pressed={isSel}
            // Klik tidak memindahkan fokus ke kartu: Enter setelahnya tetap menebak (bukan mengeklik ulang kartu yang terakhir ditekan).
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(n)}
            className={cn(
              "tnum rounded-control grid aspect-[5/4] place-items-center text-lg font-bold transition-colors lg:aspect-[4/5] lg:text-base",
              isTaken
                ? "bg-tint text-ink-muted/60 line-through"
                : isSel
                  ? "bg-primary text-on-primary"
                  : "bg-card border-line text-ink hover:bg-soft border",
              "disabled:cursor-not-allowed",
            )}
          >
            {n}
          </button>
        );
      })}
    </div>
  );
}
