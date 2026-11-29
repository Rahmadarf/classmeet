"use client";

import { Lock } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { colorizeCommand, colorizeOutput, colorizePrompt, type OutputKind, type Seg, type Tone } from "@/lib/ctf/colorize";
import { cn } from "@/lib/utils";

export type SurfaceTone = "ok" | "bad" | "info" | "feed";
/** Satu entri log. `prompt` kosong = baris sistem (tanpa baris perintah), mis. boot, pengumuman, feed. */
export type SurfaceEntry = { id: number; prompt: string; line: string; output: string; tone?: SurfaceTone; /** Tata letak khusus untuk pewarnaan (mis. `help`). */ kind?: OutputKind };

const TONE: Record<SurfaceTone, string> = {
  ok: "text-ok-text font-semibold ctf-pop",
  bad: "text-bad-text font-semibold ctf-pop",
  info: "text-ink-muted",
  feed: "text-accent-text",
};

/** Awalan bersama dari beberapa kandidat (untuk Tab). */
export function commonPrefix(words: string[]): string {
  if (words.length === 0) return "";
  let p = words[0];
  for (const w of words) while (!w.startsWith(p)) p = p.slice(0, -1);
  return p;
}

const SEG_TONE: Record<Tone, string> = {
  plain: "",
  dim: "text-ink-dim",
  green: "text-ok-text",
  red: "text-bad-text",
  yellow: "text-accent-text",
  blue: "text-brand-text",
  cyan: "text-cyan-text",
};

/** Potongan berwarna ala terminal; `plain` mewarisi warna induknya. Teksnya selalu persis sama dengan aslinya. */
function Segs({ segs }: { segs: Seg[] }) {
  return (
    <>
      {segs.map((g, i) => (
        <span key={i} className={cn(SEG_TONE[g.tone], g.bold && "font-semibold")}>
          {g.text}
        </span>
      ))}
    </>
  );
}

/**
 * Keluaran teks polos berwarna. Tiap baris diindentasi sebesar spasi di depannya (padding), sehingga baris yang terlipat di layar
 * sempit tetap sejajar dengan awal barisnya (indentasi gantung), mis. penjelasan perintah di `help`.
 */
function Output({ text, className, kind }: { text: string; className: string; kind?: OutputKind }) {
  return (
    <div className={className}>
      {colorizeOutput(text, kind).map((segs, i) => {
        const full = segs.map((g) => g.text).join("");
        const lead = full.length - full.trimStart().length;
        if (lead > 0) {
          // Spasi di depan diganti padding; potongan pertama dipangkas agar teksnya tidak ganda.
          let toTrim = lead;
          segs = segs
            .map((g) => {
              if (toTrim === 0) return g;
              const cut = Math.min(toTrim, g.text.length - g.text.trimStart().length);
              toTrim -= cut;
              return { ...g, text: g.text.slice(cut) };
            })
            .filter((g) => g.text !== "");
        }
        return (
          <p key={i} className="break-words whitespace-pre-wrap" style={lead > 0 ? { paddingLeft: `${lead}ch` } : undefined}>
            {segs.length === 0 ? "\u200b" : <Segs segs={segs} />}
          </p>
        );
      })}
    </div>
  );
}

/**
 * Permukaan terminal (presentasi saja): log keluaran, baris prompt, riwayat ↑/↓, Tab melengkapi nama perintah, Ctrl+L. Tidak tahu
 * apa pun tentang CTF: induknya yang menjalankan perintah dan menyimpan entri. Teks keluaran selalu TEKS polos (`whitespace-pre-wrap`).
 * `full` mengisi induknya (workspace /ctf); `embedded` tinggi terbatas (kotak coba admin).
 */
export function TerminalSurface({
  entries,
  prompt,
  history,
  busy,
  disabledReason,
  onSubmit,
  onClear,
  completions = [],
  variant,
  intro,
  autoFocus = false,
}: {
  entries: SurfaceEntry[];
  prompt: string;
  history: string[];
  busy: boolean;
  disabledReason: string | null;
  onSubmit: (line: string) => void;
  onClear: () => void;
  completions?: string[];
  variant: "full" | "embedded";
  intro?: string;
  autoFocus?: boolean;
}) {
  const uid = useId();
  const [input, setInput] = useState("");
  const [histPos, setHistPos] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Kolom ketik tetap aktif saat perintah berjalan (ketikan tidak hilang); Enter baru diterima setelah selesai.
  const disabled = disabledReason !== null;

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries, busy]);

  useEffect(() => {
    // Di layar sentuh jangan membuka papan ketik sendiri.
    if (autoFocus && !window.matchMedia("(pointer: coarse)").matches) inputRef.current?.focus();
  }, [autoFocus]);

  // Setelah perintah selesai, fokus kembali ke kolom ketik (input sempat dimatikan selama `busy`).
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) inputRef.current?.focus();
    wasBusy.current = busy;
  }, [busy]);

  function submit() {
    if (disabled || busy) return;
    const line = input.trim();
    setInput("");
    setHistPos(null);
    onSubmit(line);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowUp") {
      if (history.length === 0) return;
      e.preventDefault();
      if (histPos === null) {
        setDraft(input);
        setHistPos(history.length - 1);
        setInput(history[history.length - 1]);
      } else {
        const p = Math.max(0, histPos - 1);
        setHistPos(p);
        setInput(history[p]);
      }
    } else if (e.key === "ArrowDown") {
      if (histPos === null) return;
      e.preventDefault();
      if (histPos >= history.length - 1) {
        setHistPos(null);
        setInput(draft);
      } else {
        setHistPos(histPos + 1);
        setInput(history[histPos + 1]);
      }
    } else if (e.key === "l" && e.ctrlKey) {
      e.preventDefault();
      onClear();
    } else if (e.key === "Tab" && !e.shiftKey && input !== "" && !/\s/.test(input)) {
      const hits = completions.filter((c) => c.startsWith(input));
      if (hits.length === 0) return; // tidak ada kandidat: Tab tetap memindahkan fokus seperti biasa
      e.preventDefault();
      const next = hits.length === 1 ? `${hits[0]} ` : commonPrefix(hits);
      if (next.length > input.length) setInput(next);
    }
  }

  return (
    <div className={cn("flex min-h-0 flex-col", variant === "full" ? "h-full" : "")}>
      <div
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-label="Keluaran terminal"
        onClick={() => {
          if (window.getSelection()?.toString()) return; // jangan merebut fokus saat peserta menyalin teks
          inputRef.current?.focus();
        }}
        className={cn(
          "bg-field overflow-y-auto font-mono leading-relaxed",
          variant === "full" ? "text-xs" : "text-sm",
          variant === "full" ? "min-h-0 flex-1 p-4" : "border-line rounded-control max-h-[420px] min-h-[200px] border p-4",
        )}
      >
        {intro ? <p className="text-ink-muted mb-3 break-words whitespace-pre-wrap">{intro}</p> : null}
        {entries.map((e) => (
          <div key={e.id} className="mb-2">
            {e.prompt !== "" ? (
              <p className="text-ink break-words whitespace-pre-wrap">
                <Segs segs={colorizePrompt(e.prompt)} /> <Segs segs={colorizeCommand(e.line)} />
              </p>
            ) : null}
            {e.output !== "" ? <Output text={e.output} kind={e.kind} className={e.tone ? TONE[e.tone] : "text-ink"} /> : null}
          </div>
        ))}
        <form
          className="flex items-baseline gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            submit();
          }}
        >
          <label htmlFor={`${uid}-cmd`} className="shrink-0 break-all">
            <Segs segs={colorizePrompt(prompt)} />
          </label>
          <input
            id={`${uid}-cmd`}
            ref={inputRef}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setHistPos(null);
            }}
            onKeyDown={onKeyDown}
            disabled={disabled}
            type="text"
            inputMode="text"
            enterKeyHint="send"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={200}
            aria-label="Perintah terminal"
            className={cn("text-ink min-h-9 min-w-0 flex-1 bg-transparent py-1.5 font-mono outline-none disabled:opacity-60", variant === "full" ? "text-xs" : "text-sm")}
          />
        </form>
      </div>
      {disabledReason ? (
        <p className="text-ink-muted flex items-center gap-2 px-4 py-2 text-base font-medium">
          <Lock className="size-5 shrink-0" aria-hidden />
          {disabledReason}
        </p>
      ) : busy ? (
        <p role="status" className="text-ink-muted px-4 py-2 font-mono text-sm">
          Menjalankan…
        </p>
      ) : null}
    </div>
  );
}
