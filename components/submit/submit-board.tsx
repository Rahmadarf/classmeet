"use client";

import { CheckCircle2, Lock } from "lucide-react";
import { useId, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { submitLink } from "@/app/submit/actions";
import { LinkList } from "@/components/submit/link-list";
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
  DESCRIPTION_MAX,
  INVALID_DESCRIPTION_MESSAGE,
  INVALID_LINK_MESSAGE,
  INVALID_TITLE_MESSAGE,
  MAX_LINK_LENGTH,
  TITLE_MAX,
  isValidLinks,
  isValidDescription,
  isValidTitle,
  normalizeLinks,
  tidyDescription,
  tidyTitle,
  type ContestKey,
  type SubmitPageData,
} from "@/lib/submit/view";

const POLL_MS = 10_000;

const field =
  "border-line bg-field text-ink placeholder:text-ink-dim min-h-[54px] w-full rounded-[12px] border px-4 text-base focus:border-brand-text disabled:opacity-60";

const area = `${field} min-h-[150px] flex-1 resize-y py-3.5 leading-normal`;

const label = "text-ink text-[15px] font-semibold";

/**
 * Form kirim karya untuk satu lomba: Judul, Deskripsi, dan Link (satu atau lebih, satu per baris, tanpa validasi bentuk). Boleh kirim ulang: kiriman terakhir yang
 * dipakai (kolom terisi nilai terakhir). Status buka/tutup (saklar admin) diambil ulang tiap 10 dtk, jadi tombol ikut mati
 * bila lomba ditutup saat tim sedang mengisi. Kiriman lama tanpa judul/deskripsi (sebelum kolomnya ada) diminta dilengkapi.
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

  const [title, setTitle] = useState(initial.submission?.title ?? "");
  const [description, setDescription] = useState(initial.submission?.description ?? "");
  const [link, setLink] = useState(initial.submission?.url ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const closed = !data.isOpen;
  const cleanTitle = tidyTitle(title);
  const cleanDescription = tidyDescription(description);
  const clean = normalizeLinks(link);
  const last = data.submission;
  const unchanged =
    last !== null &&
    last.title !== null &&
    last.description !== null &&
    cleanTitle === last.title &&
    cleanDescription === last.description &&
    clean === last.url;
  const incomplete = cleanTitle.length === 0 || cleanDescription.length === 0 || clean.length === 0;

  function submit() {
    if (!isValidTitle(title)) {
      setError(INVALID_TITLE_MESSAGE);
      return;
    }
    if (!isValidDescription(description)) {
      setError(INVALID_DESCRIPTION_MESSAGE);
      return;
    }
    if (!isValidLinks(link)) {
      setError(INVALID_LINK_MESSAGE);
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await submitLink({ contest, title, description, url: clean });
      if (!res.ok) {
        setError(res.message);
        // Lomba ditutup saat mengisi: perbarui status supaya tombol ikut mati.
        if (res.code === "submission_closed") await refresh();
        return;
      }
      setTitle(res.data.title ?? "");
      setDescription(res.data.description ?? "");
      setLink(res.data.url);
      toast.success(res.data.submitCount > 1 ? "Kiriman diperbarui." : "Kiriman terkirim.");
      await refresh();
    });
  }

  return (
    <div className="flex flex-col gap-[22px]">
      <Card className="flex flex-col gap-[22px] rounded-[18px] px-6 py-7 min-[1100px]:px-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-brand-text text-xs font-bold tracking-[0.16em] uppercase">{info.label}</p>
            <h2 className="text-ink mt-[3px] text-2xl leading-[1.15] font-extrabold">Karya timmu</h2>
          </div>
          {data.isOpen ? (
            <StatusPill tone="ok">Dibuka</StatusPill>
          ) : (
            <StatusPill tone="bad">Ditutup</StatusPill>
          )}
        </div>

        <form
          className="flex flex-col gap-[22px]"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {last && (last.title === null || last.description === null) ? (
            <p
              role="status"
              className="text-warn-text bg-warn/16 rounded-control px-4 py-3 text-base font-medium"
            >
              Kirimanmu sebelumnya belum punya judul dan deskripsi. Lengkapi lalu kirim ulang.
            </p>
          ) : null}

          <div className="flex flex-wrap gap-x-8 gap-y-[22px]">
            <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-5">
              <div className="flex flex-col gap-2">
                <label htmlFor={`${uid}-judul`} className={label}>
                  Judul proyek
                </label>
                <input
                  id={`${uid}-judul`}
                  autoComplete="off"
                  maxLength={TITLE_MAX + 20}
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={
                    contest === "scratch"
                      ? "mis. Petualangan Kucing Luar Angkasa"
                      : "mis. Toko Online Batik Nusantara"
                  }
                  className={field}
                  disabled={closed || pending}
                />
              </div>
              <div className="flex flex-1 flex-col gap-2">
                <div className="flex items-baseline justify-between gap-3">
                  <label htmlFor={`${uid}-deskripsi`} className={label}>
                    Deskripsi proyek
                  </label>
                  <span
                    className={`tnum text-[13px] ${cleanDescription.length > DESCRIPTION_MAX ? "text-bad-text font-semibold" : "text-ink-muted"}`}
                    aria-live="polite"
                  >
                    {cleanDescription.length} / {DESCRIPTION_MAX}
                  </span>
                </div>
                <textarea
                  id={`${uid}-deskripsi`}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Ceritakan singkat: apa proyeknya, fitur utamanya, dan siapa yang mengerjakan apa."
                  className={area}
                  disabled={closed || pending}
                />
              </div>
            </div>

            <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-5">
              <div className="flex flex-1 flex-col gap-2">
                <label htmlFor={`${uid}-link`} className={label}>
                  Link karya
                </label>
                <textarea
                  id={`${uid}-link`}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={MAX_LINK_LENGTH + 200}
                  value={link}
                  onChange={(e) => {
                    setLink(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={
                    "Tempel link karyamu. Boleh lebih dari satu, satu link per baris:\nhttps://…\nhttps://…"
                  }
                  className={`${area} font-mono text-sm`}
                  disabled={closed || pending}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${uid}-err` : undefined}
                />
                <p className="text-ink-muted text-[13px]">
                  Satu link per baris. Tidak harus dari Google AI Studio.
                </p>
              </div>
            </div>
          </div>

          <div className="border-line flex flex-wrap items-center justify-between gap-x-6 gap-y-3.5 border-t pt-5">
            <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-2">
              {closed ? (
                <p className="text-ink flex items-center gap-3 text-[15px] leading-snug">
                  <Lock className="text-brand-text size-6 shrink-0" aria-hidden />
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
            </div>
            <Button
              type="submit"
              size="lg"
              loading={pending}
              loadingText="Mengirim…"
              disabled={closed || incomplete || unchanged}
              className="min-w-[132px] text-[17px] font-bold"
            >
              {data.submission ? "Kirim ulang" : "Kirim"}
            </Button>
          </div>
        </form>
      </Card>

      {data.submission ? (
        <Card aria-label="Kiriman terakhir" className="rounded-[18px] px-6 py-7 min-[1100px]:px-8">
          <CardHeader eyebrow="Tercatat" title="Kiriman terakhir" />
          <p className="text-ok-text mb-3 flex items-center gap-2 text-base font-semibold">
            <CheckCircle2 className="size-5 shrink-0" aria-hidden />
            Panitia sudah menerima kirimanmu.
          </p>
          {data.submission.title ? (
            <p className="text-ink mb-1 text-xl font-semibold break-words">{data.submission.title}</p>
          ) : (
            <p className="text-ink-muted mb-1 text-base">Judul belum diisi.</p>
          )}
          {data.submission.description ? (
            <p className="text-ink-muted mb-3 text-base leading-snug break-words whitespace-pre-wrap">
              {data.submission.description}
            </p>
          ) : null}
          <LinkList value={data.submission.url} className="text-lg" />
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
