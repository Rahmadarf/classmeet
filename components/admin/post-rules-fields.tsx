"use client";

import { Minus, Plus } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { digitsOnly, MAX_PRIZES, type RulesDraft } from "@/lib/admin/post-rules";
import { formatRupiah } from "@/lib/money";

const field =
  "rounded-control border-line bg-field text-ink min-h-12 w-full border px-4 text-lg focus:border-brand-text disabled:opacity-60";

/**
 * Bagian "Aturan permainan" di form pos rally: kuota tim, batas waktu (menit), dan hadiah per juara (Juara 1..n; tambah/hapus, maks. 4).
 * Terkendali penuh oleh pemanggil (`draft` + `onChange`). `locked`: game sudah keluar dari Setup dan pos sudah punya aturan, jadi semua
 * kolom dikunci (database menolak perubahan dengan `game_not_setup`).
 */
export function PostRulesFields({
  draft,
  onChange,
  locked = false,
  disabled = false,
}: {
  draft: RulesDraft;
  onChange: (next: RulesDraft) => void;
  locked?: boolean;
  disabled?: boolean;
}) {
  const uid = useId();
  const off = locked || disabled;
  const setPrize = (i: number, v: string) =>
    onChange({ ...draft, prizes: draft.prizes.map((p, idx) => (idx === i ? digitsOnly(v) : p)) });

  return (
    <fieldset className="border-line flex flex-col gap-4 rounded-[12px] border p-4" disabled={off}>
      <legend className="text-ink px-2 text-lg font-semibold">Aturan permainan</legend>
      {locked ? (
        <p role="status" className="text-ink-muted text-base">
          Terkunci: kuota, batas waktu, dan hadiah hanya bisa diubah saat status game Setup. Reset game dari halaman Status
          Game untuk mengubahnya.
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-2">
          <label htmlFor={`${uid}-kuota`} className="text-ink-muted text-base font-medium">
            Kuota tim
          </label>
          <input
            id={`${uid}-kuota`}
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            value={draft.maxTeams}
            onChange={(e) => onChange({ ...draft, maxTeams: digitsOnly(e.target.value) })}
            placeholder="mis. 4"
            className={field}
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor={`${uid}-waktu`} className="text-ink-muted text-base font-medium">
            Batas waktu (menit)
          </label>
          <input
            id={`${uid}-waktu`}
            inputMode="numeric"
            autoComplete="off"
            maxLength={3}
            value={draft.timer ? draft.minutes : ""}
            disabled={!draft.timer}
            onChange={(e) => onChange({ ...draft, minutes: digitsOnly(e.target.value) })}
            placeholder={draft.timer ? "mis. 5" : "tanpa timer"}
            className={field}
          />
        </div>
      </div>
      <label htmlFor={`${uid}-timer`} className="flex min-h-11 cursor-pointer items-start gap-3">
        <input
          id={`${uid}-timer`}
          type="checkbox"
          checked={draft.timer}
          onChange={(e) => onChange({ ...draft, timer: e.target.checked })}
          className="accent-brand-text mt-1 size-5 shrink-0"
        />
        <span className="text-ink text-base">
          <span className="font-semibold">Pakai batas waktu</span>
          <span className="text-ink-muted block text-sm">
            Matikan untuk pos cepat-cepatan: tanpa timer, penjaga langsung mengetuk juara sesuai urutan finis.
          </span>
        </span>
      </label>
      <div className="flex flex-col gap-2">
        <p className="text-ink-muted text-base font-medium">Hadiah per juara (Rp)</p>
        <ul className="flex flex-col gap-2">
          {draft.prizes.map((p, i) => (
            <li key={i} className="flex items-center gap-2">
              <label htmlFor={`${uid}-hadiah-${i}`} className="text-ink w-20 shrink-0 text-base font-semibold">
                Juara {i + 1}
              </label>
              <input
                id={`${uid}-hadiah-${i}`}
                inputMode="numeric"
                autoComplete="off"
                maxLength={13}
                value={p}
                onChange={(e) => setPrize(i, e.target.value)}
                placeholder="mis. 50000"
                aria-describedby={p ? `${uid}-hadiah-${i}-fmt` : undefined}
                className={field}
              />
              <span id={`${uid}-hadiah-${i}-fmt`} className="text-ink-muted hidden w-28 shrink-0 text-sm sm:block">
                {p ? formatRupiah(Number(p)) : ""}
              </span>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="soft"
            size="sm"
            disabled={off || draft.prizes.length >= MAX_PRIZES}
            onClick={() => onChange({ ...draft, prizes: [...draft.prizes, ""] })}
          >
            <Plus className="size-4" aria-hidden /> Tambah juara
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={off || draft.prizes.length <= 1}
            onClick={() => onChange({ ...draft, prizes: draft.prizes.slice(0, -1) })}
          >
            <Minus className="size-4" aria-hidden /> Hapus juara terakhir
          </Button>
        </div>
        <p className="text-ink-muted text-sm">
          Maksimal {MAX_PRIZES} juara dan tidak boleh melebihi kuota tim. Hadiah masuk ke saldo tim juara saat tim itu memindai ulang
          kartunya di pos.
        </p>
      </div>
    </fieldset>
  );
}
