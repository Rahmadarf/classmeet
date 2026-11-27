"use client";

import { ArrowLeft, CheckCircle2, Lightbulb, Lock } from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { submitFlag, unlockHint } from "@/app/ctf/actions";
import { CtfTimer } from "@/components/ctf/ctf-timer";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { fetchCtfChallenge, type CtfChallengePage } from "@/lib/ctf/data";
import {
  CATEGORY_LABEL,
  DIFFICULTY_LABEL,
  hintConfirmText,
  outcomeMessage,
  type HintView,
} from "@/lib/ctf/view";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const POLL_MS = 10_000;

const field =
  "rounded-control border-line bg-field text-ink min-h-12 w-full border px-4 text-lg focus:border-brand-text disabled:opacity-60";

/** Alasan submit/hint ditutup, dari jam server. */
function closedReason(state: string): string | null {
  if (state === "setup") return "Kompetisi belum dimulai.";
  if (state === "paused") return "Kompetisi sedang dijeda. Pengiriman ditutup sementara.";
  if (state === "finished") return "Kompetisi sudah selesai. Pengiriman ditutup.";
  return null;
}

/**
 * Detail satu challenge: deskripsi, instruksi, lampiran, hint bertahap (konsekuensi poin tampil sebelum dibuka), dan form
 * jawaban. Browser tidak pernah menilai jawaban: hasilnya datang dari database lewat `submitFlag`.
 */
export function CtfChallenge({ initial }: { initial: CtfChallengePage }) {
  const supabase = useMemo(() => createClient(), []);
  const uid = useId();
  const id = initial.detail.id;
  const { data, stale, refresh, updatedAt } = useLivePage({
    key: qk.ctf.challenge(id),
    label: "challenge CTF",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchCtfChallenge(supabase, id),
  });
  const { clock, detail } = data;

  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [hintTarget, setHintTarget] = useState<HintView | null>(null);
  const [hintError, setHintError] = useState<string | null>(null);
  const [hintBusy, startHint] = useTransition();

  const closed = closedReason(clock.state);
  const disabled = Boolean(closed) || detail.solved || pending;

  function submit() {
    if (answer.trim() === "") return;
    setError(null);
    startTransition(async () => {
      const res = await submitFlag({ challengeId: id, answer });
      if (!res.ok) {
        setError(res.message);
        await refresh();
        return;
      }
      if (res.data.result === "correct") {
        toast.success(outcomeMessage(res.data));
        setAnswer("");
      } else if (res.data.result === "incorrect") {
        setError(outcomeMessage(res.data));
      } else {
        toast.info(outcomeMessage(res.data));
      }
      await refresh();
    });
  }

  function confirmHint() {
    if (!hintTarget) return;
    setHintError(null);
    startHint(async () => {
      const res = await unlockHint({ challengeId: id, level: hintTarget.level });
      if (!res.ok) {
        setHintError(res.message);
        return;
      }
      setHintTarget(null);
      await refresh();
    });
  }

  // Hint hanya bisa dibuka berurutan: yang pertama belum terbuka.
  const nextLevel = detail.hints.find((h) => !h.unlocked)?.level ?? null;

  return (
    <div className="flex flex-col gap-6">
      <Link href="/ctf" className="text-brand-text inline-flex items-center gap-2 text-base font-semibold underline-offset-4 hover:underline">
        <ArrowLeft className="size-5" aria-hidden />
        Semua challenge
      </Link>

      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="flex flex-col gap-6">
          <Card>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Chip>{CATEGORY_LABEL[detail.category]}</Chip>
              <Chip>{DIFFICULTY_LABEL[detail.difficulty]}</Chip>
              <Chip tone="brand">{detail.points} poin</Chip>
              {detail.solved ? <Chip tone="ok">Selesai</Chip> : null}
            </div>
            <h1 className="text-ink text-[32px] leading-[1.15] font-bold">{detail.title}</h1>
            {/* Teks polos: baris baru dipertahankan, tanpa HTML dari admin. */}
            {detail.description ? (
              <p className="text-ink mt-4 text-lg leading-[1.6] whitespace-pre-wrap">{detail.description}</p>
            ) : null}
            {detail.instructions ? (
              <div className="bg-field rounded-control mt-4 px-4 py-3">
                <p className="text-ink-muted text-[13px] font-semibold tracking-[0.12em] uppercase">Instruksi</p>
                <p className="text-ink mt-1 text-lg whitespace-pre-wrap">{detail.instructions}</p>
              </div>
            ) : null}
            {detail.attachments.length > 0 ? (
              <ul className="mt-4 flex flex-col gap-3">
                {detail.attachments.map((a) => (
                  <li key={a.url}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- lampiran admin: berkas /ctf/... atau https, ukuran tak diketahui */}
                    <img src={a.url} alt={a.label || "Lampiran challenge"} className="rounded-control border-line max-h-[420px] max-w-full border" />
                    {a.label ? <p className="text-ink-muted mt-1 text-sm">{a.label}</p> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>

          <Card>
            <CardHeader eyebrow="Jawaban" title="Kirim flag" />
            {detail.solved ? (
              <p className="text-ok-text flex items-center gap-2 text-lg font-semibold">
                <CheckCircle2 className="size-6 shrink-0" aria-hidden />
                Challenge selesai{detail.pointsAwarded !== null ? ` · +${detail.pointsAwarded} poin` : ""}.
              </p>
            ) : (
              <form
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
              >
                <label htmlFor={`${uid}-ans`} className="text-ink-muted text-lg font-medium">
                  {detail.kind === "choice" ? "Pilih satu jawaban" : "Tulis jawaban atau flag, mis. FLAG{...}"}
                </label>
                {detail.kind === "choice" ? (
                  <div role="radiogroup" aria-label="Pilihan jawaban" className="flex flex-col gap-2">
                    {detail.options.map((o) => (
                      <label
                        key={o}
                        className={cn(
                          "rounded-control border-line bg-field flex min-h-12 cursor-pointer items-center gap-3 border px-4 text-lg",
                          answer === o && "border-brand-text bg-tint",
                          disabled && "opacity-60",
                        )}
                      >
                        <input
                          type="radio"
                          name={`${uid}-choice`}
                          value={o}
                          checked={answer === o}
                          disabled={disabled}
                          onChange={() => {
                            setAnswer(o);
                            if (error) setError(null);
                          }}
                        />
                        <span>{o}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <input
                    id={`${uid}-ans`}
                    type="text"
                    inputMode={detail.kind === "number" ? "decimal" : "text"}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    maxLength={200}
                    value={answer}
                    onChange={(e) => {
                      setAnswer(e.target.value);
                      if (error) setError(null);
                    }}
                    className={field}
                    disabled={disabled}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${uid}-err` : undefined}
                  />
                )}
                {closed ? (
                  <p className="text-ink-muted flex items-center gap-2 text-base font-medium">
                    <Lock className="size-5 shrink-0" aria-hidden />
                    {closed}
                  </p>
                ) : null}
                {error ? (
                  <p id={`${uid}-err`} role="alert" className="text-bad-text text-base font-semibold">
                    {error}
                  </p>
                ) : null}
                <div className="flex items-center justify-between gap-4">
                  <p className="text-ink-muted tnum text-sm">{detail.attempts > 0 ? `${detail.attempts} percobaan` : ""}</p>
                  <Button type="submit" size="lg" loading={pending} loadingText="Memeriksa…" disabled={disabled || answer.trim() === ""}>
                    Kirim
                  </Button>
                </div>
              </form>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <CtfTimer clock={clock} receivedAt={updatedAt} />
          </Card>
          <Card>
            <CardHeader eyebrow="Bantuan" title="Hint" />
            {detail.hints.length === 0 ? (
              <p className="text-ink-muted text-base">Challenge ini tidak punya hint.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {detail.hints.map((h) => (
                  <li key={h.level} className="bg-field rounded-control px-4 py-3">
                    <p className="text-ink-muted text-sm font-semibold">Hint {h.level}</p>
                    {h.unlocked ? (
                      <p className="text-ink mt-1 text-lg whitespace-pre-wrap">{h.body}</p>
                    ) : (
                      <div className="mt-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={disabled || h.level !== nextLevel}
                          onClick={() => {
                            setHintError(null);
                            setHintTarget(h);
                          }}
                        >
                          <Lightbulb className="size-4" aria-hidden />
                          {h.cost > 0 ? `Buka · -${h.cost} poin` : "Buka · gratis"}
                        </Button>
                        {h.level !== nextLevel ? <p className="text-ink-muted mt-1 text-sm">Buka hint sebelumnya dulu.</p> : null}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {stale ? (
            <p role="status" className="text-ink-muted text-sm">
              Status terbaru belum bisa dimuat. Progress kalian tetap tersimpan.
            </p>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        open={hintTarget !== null}
        onOpenChange={(o) => !o && setHintTarget(null)}
        title={hintTarget ? `Buka hint ${hintTarget.level}?` : "Buka hint?"}
        description={hintTarget ? hintConfirmText(hintTarget.level, hintTarget.cost) : ""}
        confirmLabel="Buka hint"
        loading={hintBusy}
        error={hintError}
        onConfirm={confirmHint}
      />
    </div>
  );
}
