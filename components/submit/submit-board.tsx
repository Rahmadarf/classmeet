"use client";

import { CheckCircle2, ExternalLink, Lock } from "lucide-react";
import { useId, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { submitLink } from "@/app/team/submit/actions";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/chip";
import { formatDateWib, formatTimeSecondsWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import { fetchSubmitPage } from "@/lib/submit/data";
import {
  CONTESTS,
  INVALID_LINK_MESSAGE,
  MAX_LINK_LENGTH,
  isAiStudioLink,
  normalizeLink,
  type ContestKey,
  type SubmitPageData,
} from "@/lib/submit/view";

const POLL_MS = 10_000;

const field =
  "rounded-control border-line bg-field text-ink min-h-12 w-full border px-4 text-lg focus:border-brand-text disabled:opacity-60";

/**
 * Form kirim link Google AI Studio untuk satu lomba. Boleh kirim ulang: kiriman terakhir yang dipakai. Status buka/tutup
 * (saklar admin) diambil ulang tiap 10 dtk, jadi tombol ikut mati bila lomba ditutup saat tim sedang mengisi.
 */
export function SubmitBoard({
  teamId,
  contest,
  initial,
}: {
  teamId: string;
  contest: ContestKey;
  initial: SubmitPageData;
}) {
  const supabase = useMemo(() => createClient(), []);
  const uid = useId();
  const info = CONTESTS[contest];
  const { data, stale, refresh } = useLivePage({
    key: qk.submission(teamId, contest),
    label: "kiriman lomba",
    fetch: () => fetchSubmitPage(supabase, teamId, contest),
    pollMs: POLL_MS,
    initial,
  });

  const [link, setLink] = useState(initial.submission?.url ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const closed = !data.isOpen;
  const clean = normalizeLink(link);
  const unchanged = data.submission !== null && clean === data.submission.url;

  function submit() {
    if (!isAiStudioLink(clean)) {
      setError(INVALID_LINK_MESSAGE);
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await submitLink({ contest, url: clean });
      if (!res.ok) {
        setError(res.message);
        // Lomba ditutup saat mengisi: perbarui status supaya tombol ikut mati.
        if (res.code === "submission_closed") await refresh();
        return;
      }
      setLink(res.data.url);
      toast.success(res.data.submitCount > 1 ? "Link diperbarui." : "Link terkirim.");
      await refresh();
    });
  }

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Card>
        <CardHeader
          eyebrow={info.label}
          title="Link Google AI Studio"
          action={
            data.isOpen ? (
              <StatusPill tone="ok">Dibuka</StatusPill>
            ) : (
              <StatusPill tone="bad">Ditutup</StatusPill>
            )
          }
        />
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label htmlFor={`${uid}-link`} className="text-ink-muted text-lg font-medium">
            Tempel link karya timmu
          </label>
          <input
            id={`${uid}-link`}
            type="url"
            inputMode="url"
            autoComplete="off"
            maxLength={MAX_LINK_LENGTH + 50}
            value={link}
            onChange={(e) => {
              setLink(e.target.value);
              if (error) setError(null);
            }}
            placeholder="https://aistudio.google.com/apps/…"
            className={field}
            disabled={closed || pending}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${uid}-err` : undefined}
          />
          {closed ? (
            <p className="text-ink-muted flex items-center gap-2 text-base font-medium">
              <Lock className="size-5 shrink-0" aria-hidden />
              Pengumpulan ditutup panitia. Hubungi panitia bila kamu masih perlu mengirim.
            </p>
          ) : null}
          {error ? (
            <p id={`${uid}-err`} role="alert" className="text-bad-text text-base font-semibold">
              {error}
            </p>
          ) : null}
          {stale ? (
            <p role="status" className="text-ink-muted text-sm">
              Status terbaru belum bisa dimuat. Data di layar mungkin sudah lama.
            </p>
          ) : null}
          <div className="flex justify-end">
            <Button
              type="submit"
              size="lg"
              loading={pending}
              loadingText="Mengirim…"
              disabled={closed || clean.length === 0 || unchanged}
            >
              {data.submission ? "Kirim ulang" : "Kirim"}
            </Button>
          </div>
        </form>
      </Card>

      {data.submission ? (
        <Card aria-label="Kiriman terakhir">
          <CardHeader eyebrow="Tercatat" title="Kiriman terakhir" />
          <p className="text-ok-text mb-3 flex items-center gap-2 text-base font-semibold">
            <CheckCircle2 className="size-5 shrink-0" aria-hidden />
            Panitia sudah menerima linkmu.
          </p>
          <a
            href={data.submission.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand-text inline-flex max-w-full items-center gap-2 text-lg font-medium break-all underline underline-offset-4"
          >
            <span>{data.submission.url}</span>
            <ExternalLink className="size-4 shrink-0" aria-hidden />
          </a>
          <p className="text-ink-muted tnum mt-3 text-base">
            Terakhir dikirim {formatDateWib(data.submission.updatedAt)},{" "}
            {formatTimeSecondsWib(data.submission.updatedAt)} WIB
            {data.submission.submitCount > 1 ? ` · dikirim ${data.submission.submitCount} kali` : ""}
          </p>
        </Card>
      ) : null}
    </div>
  );
}
