"use client";

import { X } from "lucide-react";
import { useMemo, useRef } from "react";
import { AccessBanner } from "@/components/ctf/console-panel";
import { Chip } from "@/components/ui/chip";
import { fetchCtfChallenge } from "@/lib/ctf/data";
import { CATEGORY_LABEL, DIFFICULTY_LABEL, type ChallengeDetail } from "@/lib/ctf/view";
import { clampRect, type Bounds, type Rect } from "@/lib/ctf/window";
import { qk } from "@/lib/query/keys";
import { useLivePageMaybe } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const STEP = 16;
const BIG_STEP = 64;

/**
 * Window melayang. `float` (desktop): digeser lewat bilah judul (Pointer Events), diubah ukurannya dari sudut kanan-bawah, selalu
 * dijepit di dalam stage; keyboard: bilah judul bisa difokus, panah menggeser (Shift = lompat besar). Satu-satunya cara menutup: tombol X.
 * `panel` (layar sempit): mengisi stage penuh tanpa geser (sentuh tak praktis). Isinya bebas (`children`).
 */
export function FloatingWindow({
  title,
  prompt,
  rect,
  bounds,
  z,
  focused,
  mode,
  onFocus,
  onChange,
  onCommit,
  onClose,
  children,
}: {
  title: string;
  prompt: string;
  rect: Rect;
  bounds: Bounds;
  z: number;
  focused: boolean;
  mode: "float" | "panel";
  onFocus: () => void;
  onChange: (r: Rect) => void;
  /** Dipanggil saat geser/ubah ukuran selesai (untuk menyimpan posisi). */
  onCommit: (r: Rect) => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const shown = clampRect(rect, bounds);
  const drag = useRef<{ kind: "move" | "resize"; px: number; py: number; start: Rect } | null>(null);

  function down(kind: "move" | "resize", e: React.PointerEvent<HTMLElement>) {
    if (mode !== "float") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { kind, px: e.clientX, py: e.clientY, start: shown };
    onFocus();
  }
  function move(e: React.PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.px;
    const dy = e.clientY - d.py;
    onChange(clampRect(d.kind === "move" ? { ...d.start, x: d.start.x + dx, y: d.start.y + dy } : { ...d.start, w: d.start.w + dx, h: d.start.h + dy }, bounds));
  }
  function up() {
    if (!drag.current) return;
    drag.current = null;
    onCommit(shown);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLElement>) {
    if (e.target !== e.currentTarget) return; // hanya saat bilah judul sendiri yang fokus, bukan tombolnya
    if (mode !== "float") return;
    const s = e.shiftKey ? BIG_STEP : STEP;
    const d = e.key === "ArrowLeft" ? [-s, 0] : e.key === "ArrowRight" ? [s, 0] : e.key === "ArrowUp" ? [0, -s] : e.key === "ArrowDown" ? [0, s] : null;
    if (!d) return;
    e.preventDefault();
    const next = clampRect({ ...shown, x: shown.x + d[0], y: shown.y + d[1] }, bounds);
    onChange(next);
    onCommit(next);
  }

  return (
    <section
      role="dialog"
      aria-label={title}
      onPointerDown={onFocus}
      style={mode === "float" ? { left: shown.x, top: shown.y, width: shown.w, height: shown.h, zIndex: z } : undefined}
      className={cn(
        "bg-card flex flex-col overflow-hidden border",
        mode === "float" ? "rounded-panel shadow-card absolute" : "h-full w-full",
        focused ? "border-brand-text" : "border-line-strong",
      )}
    >
      <div
        tabIndex={0}
        role="group"
        aria-label={`Bilah judul ${title}. ${mode === "float" ? "Panah menggeser window." : ""}`}
        onPointerDown={(e) => down("move", e)}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={onKeyDown}
        className={cn(
          "border-line bg-soft flex shrink-0 items-center gap-3 border-b px-3 py-1 select-none",
          mode === "float" && "cursor-grab touch-none active:cursor-grabbing",
        )}
      >
        <span aria-hidden className="flex shrink-0 gap-1.5">
          <span className="bg-bad size-2.5 rounded-full" />
          <span className="bg-accent-2 size-2.5 rounded-full" />
          <span className="bg-ok size-2.5 rounded-full" />
        </span>
        <p aria-hidden className="text-ink-muted min-w-0 flex-1 truncate font-mono text-sm font-medium">
          <span className="text-brand-text">$ </span>
          {prompt}
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Tutup ${title}`}
          className="text-ink-muted hover:bg-card focus-visible:border-brand-text rounded-control grid size-10 shrink-0 place-items-center border border-transparent"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      {mode === "float" ? (
        <div
          aria-hidden
          onPointerDown={(e) => down("resize", e)}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          className="absolute right-0 bottom-0 size-5 cursor-nwse-resize touch-none"
        >
          <svg viewBox="0 0 20 20" className="text-line-strong size-5">
            <path d="M18 8 8 18M18 13l-5 5" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
          </svg>
        </div>
      ) : null}
    </section>
  );
}

/** Isi window soal: judul, deskripsi, instruksi, lampiran, dan cara menjawab. Tidak ada form: jawaban lewat perintah di terminal. */
export function ChallengeWindowBody({ id }: { id: string }) {
  const supabase = useMemo(() => createClient(), []);
  const { data, stale } = useLivePageMaybe({
    key: qk.ctf.challenge(id),
    label: "challenge CTF",
    initial: null,
    pollMs: 10_000,
    fetch: () => fetchCtfChallenge(supabase, id),
  });
  if (!data) {
    return stale ? (
      <p role="alert" className="text-bad-text text-base font-semibold">
        Challenge ini belum dibuka, tidak ada, atau belum bisa dimuat.
      </p>
    ) : (
      <p role="status" className="text-ink-muted font-mono text-base">
        Memuat soal…
      </p>
    );
  }
  return <ChallengeContent detail={data.detail} />;
}

export function ChallengeContent({ detail }: { detail: ChallengeDetail }) {
  const decayed = !detail.solved && detail.pointsNow < detail.points;
  const firstBlood = detail.solved && detail.solveRank === 1;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Chip>{CATEGORY_LABEL[detail.category]}</Chip>
        <Chip>{DIFFICULTY_LABEL[detail.difficulty]}</Chip>
        <Chip tone="brand">{detail.solved ? (detail.pointsAwarded ?? detail.points) : detail.pointsNow} poin</Chip>
        {decayed ? <Chip>dasar {detail.points}</Chip> : null}
        {detail.solveCount > 0 ? <Chip>{detail.solveCount} tim solved</Chip> : null}
        {!detail.solved && detail.solveCount === 0 ? <Chip tone="accent">Belum ada First Blood</Chip> : null}
      </div>
      <h1 className="text-ink text-2xl leading-tight font-bold">{detail.title}</h1>

      {detail.solved ? (
        <AccessBanner kind="granted" className="mt-4">
          {firstBlood ? "FIRST BLOOD! " : ""}Challenge selesai
          {detail.pointsAwarded !== null ? ` · +${detail.pointsAwarded} poin` : ""}
          {firstBlood && detail.bonusPoints > 0 ? ` (termasuk bonus ${detail.bonusPoints})` : ""}
        </AccessBanner>
      ) : null}

      {/* Teks polos: baris baru dipertahankan, tanpa HTML dari admin. */}
      {detail.description ? <p className="text-ink mt-4 text-base leading-[1.6] whitespace-pre-wrap">{detail.description}</p> : null}
      {detail.instructions ? (
        <div className="bg-field rounded-control mt-4 px-4 py-3">
          <p className="text-ink-muted font-mono text-[13px] font-semibold tracking-[0.12em] uppercase">Instruksi</p>
          <p className="text-ink mt-1 text-base whitespace-pre-wrap">{detail.instructions}</p>
        </div>
      ) : null}
      {detail.attachments.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-3">
          {detail.attachments.map((a) => (
            <li key={a.url}>
              {/* eslint-disable-next-line @next/next/no-img-element -- lampiran admin: berkas /ctf/... atau https, ukuran tak diketahui */}
              <img src={a.url} alt={a.label || "Lampiran challenge"} className="rounded-control border-line max-h-[320px] max-w-full border" />
              {a.label ? <p className="text-ink-muted mt-1 text-sm">{a.label}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {detail.kind === "terminal" ? (
        <div className="bg-field rounded-control mt-4 px-4 py-3">
          <p className="text-ink-muted font-mono text-[13px] font-semibold tracking-[0.12em] uppercase">Terminal</p>
          <p className="text-ink mt-1 text-base">
            Terminal di belakang window ini tersambung ke server soal. Ketik <code className="font-mono font-semibold">help</code> untuk perintahnya, temukan flag, lalu
            kirim dengan <code className="font-mono font-semibold">flag &lt;jawaban&gt;</code>.
          </p>
        </div>
      ) : null}

      {!detail.solved ? (
        <div className="bg-field rounded-control mt-4 px-4 py-3">
          <p className="text-ink-muted font-mono text-[13px] font-semibold tracking-[0.12em] uppercase">Cara menjawab</p>
          {detail.kind === "choice" ? (
            <>
              <ol className="mt-2 flex flex-col gap-1.5" aria-label="Pilihan jawaban">
                {detail.options.map((o, i) => (
                  <li key={o} className="text-ink flex gap-3 text-base">
                    <span className="text-brand-text tnum w-6 shrink-0 font-mono font-semibold">{i + 1})</span>
                    <span className="min-w-0 break-words">{o}</span>
                  </li>
                ))}
              </ol>
              <p className="text-ink-muted mt-2 text-sm">
                Ketik di terminal: <code className="font-mono font-semibold">choose &lt;no&gt;</code>
              </p>
            </>
          ) : (
            <p className="text-ink mt-1 text-base">
              Ketik di terminal: <code className="font-mono font-semibold">flag &lt;jawaban&gt;</code>
            </p>
          )}
          {detail.attempts > 0 ? <p className="text-ink-muted tnum mt-2 font-mono text-sm">{detail.attempts} percobaan</p> : null}
        </div>
      ) : null}
    </div>
  );
}
