"use client";

import { ExternalLink, FileUp } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { importChallenges, type ImportChallengesSummary } from "@/app/admin/ctf/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  importHasErrors,
  parseChallenges,
  TEMPLATE_SHEET_URL,
  titleKey,
  type ImportParse,
} from "@/lib/ctf/import";
import { CATEGORY_LABEL, DIFFICULTY_LABEL, KIND_LABEL, type CtfPhaseInfo } from "@/lib/ctf/view";
import { cn } from "@/lib/utils";

const MAX_FILE_BYTES = 1_000_000;

/**
 * Impor challenge dari CSV (format di `lib/ctf/import.ts`, mirip templat Bank Soal dengan kolom tambahan khas CTF). Tiga
 * langkah: pilih berkas atau tempel → PRATINJAU (tidak menyimpan apa pun; galat per baris, judul yang sudah ada akan dilewati)
 * → impor. Challenge baru berstatus Draft kecuali admin mencentang Terbitkan. Berkas diurai di peramban; database memvalidasi ulang.
 */
export function CtfImportDialog({
  open,
  onOpenChange,
  onDone,
  phases,
  existingTitles,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
  phases: CtfPhaseInfo[];
  existingTitles: string[];
}) {
  const uid = useId();
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ImportParse | null>(null);
  const [publish, setPublish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ImportChallengesSummary | null>(null);

  const reset = () => {
    setText("");
    setFileName(null);
    setParsed(null);
    setPublish(false);
    setBusy(false);
    setError(null);
    setSummary(null);
  };

  const close = () => {
    if (busy) return;
    onOpenChange(false);
    if (summary) onDone();
    window.setTimeout(reset, 200);
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.size > MAX_FILE_BYTES) {
      setError("Berkas terlalu besar (maksimal 1 MB). Bagi menjadi beberapa berkas.");
      return;
    }
    try {
      setText(await file.text());
      setFileName(file.name);
    } catch {
      setError("Berkas tidak bisa dibaca.");
    }
  };

  const existing = useMemo(() => new Set(existingTitles.map(titleKey)), [existingTitles]);
  const plan = useMemo(
    () => (parsed ? parsed.rows.map((r) => ({ ...r, exists: existing.has(titleKey(r.input.title)) })) : []),
    [parsed, existing],
  );
  const fresh = plan.filter((p) => !p.exists);
  const skipped = plan.length - fresh.length;
  const blocked = !parsed || importHasErrors(parsed) || fresh.length === 0;

  const run = async () => {
    if (!parsed || blocked || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await importChallenges({
        rows: fresh.map((p) => ({ ...p.input, requiresTitles: p.requiresTitles })),
        publish,
      });
      if (res.ok) setSummary(res.data);
      else setError(res.message);
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="w-[min(820px,94vw)]">
        {summary ? (
          <div className="flex flex-col gap-4">
            <DialogTitle className="text-ink pr-12 text-2xl leading-tight font-semibold">
              Challenge diimpor
            </DialogTitle>
            <DialogDescription className="text-ink-muted text-base">
              <strong className="text-ink">{summary.created}</strong> challenge dibuat
              {summary.published > 0 ? (
                <>
                  , <strong className="text-ink">{summary.published}</strong> langsung diterbitkan
                </>
              ) : (
                " sebagai draft. Periksa lalu terbitkan dari daftar"
              )}
              {summary.skipped > 0 ? (
                <>
                  ; <strong className="text-ink">{summary.skipped}</strong> dilewati karena judulnya sudah ada
                </>
              ) : null}
              .
            </DialogDescription>
            <Button onClick={close}>Selesai</Button>
          </div>
        ) : parsed ? (
          <div className="flex flex-col gap-4">
            <DialogTitle className="text-ink pr-12 text-2xl leading-tight font-semibold">
              Pratinjau impor
            </DialogTitle>
            <DialogDescription className="text-ink-muted text-base">
              Belum ada yang disimpan. Periksa hasil di bawah, lalu impor.
            </DialogDescription>

            <p className="text-ink text-base font-semibold">
              {fresh.length} challenge baru
              {skipped > 0 ? `, ${skipped} dilewati (judul sudah ada)` : ""}
              {parsed.dataRows > parsed.rows.length
                ? `, ${parsed.dataRows - parsed.rows.length} baris bergalat`
                : ""}
              .
            </p>

            {plan.length > 0 ? (
              <ul
                aria-label="Challenge di berkas"
                className="flex max-h-[32dvh] flex-col gap-2 overflow-y-auto"
              >
                {plan.map((p) => (
                  <li
                    key={p.line}
                    className="rounded-row border-line bg-field flex flex-wrap items-center justify-between gap-2 border px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-ink text-base font-semibold">{p.input.title}</p>
                      <p className="text-ink-muted text-sm">
                        {CATEGORY_LABEL[p.input.category]} · {DIFFICULTY_LABEL[p.input.difficulty]} ·{" "}
                        {p.input.points} poin · {KIND_LABEL[p.input.kind]}
                        {p.input.hints.length > 0 ? ` · ${p.input.hints.length} hint` : ""}
                        {p.input.phaseId
                          ? ` · ${phases.find((x) => x.id === p.input.phaseId)?.name ?? "fase"}`
                          : ""}
                      </p>
                      {p.input.terminal ? (
                        <p className="text-ink-muted text-sm">
                          Terminal: {p.input.terminal.files.filter((f) => !f.isDir).length} file,{" "}
                          {p.input.terminal.scripts.length} perintah skrip, perintah:{" "}
                          {p.input.terminal.allowed.join(", ")}
                        </p>
                      ) : null}
                      {p.requiresTitles.length > 0 ? (
                        <p className="text-ink-muted text-sm">Butuh dulu: {p.requiresTitles.join(", ")}</p>
                      ) : null}
                    </div>
                    {p.exists ? <Chip tone="accent">Sudah ada, dilewati</Chip> : <Chip tone="ok">Baru</Chip>}
                  </li>
                ))}
              </ul>
            ) : null}

            {parsed.issues.length > 0 ? (
              <ul
                aria-label="Catatan pada berkas"
                className="border-line rounded-row flex max-h-[22dvh] flex-col gap-1 overflow-y-auto border px-4 py-3"
              >
                {parsed.issues.map((i, k) => (
                  <li
                    key={k}
                    className={cn(
                      "text-sm",
                      i.level === "error" ? "text-bad-text font-semibold" : "text-ink-muted",
                    )}
                  >
                    {i.level === "error" ? "Galat" : "Peringatan"}, baris {i.line}: {i.message}
                  </li>
                ))}
              </ul>
            ) : null}

            {importHasErrors(parsed) ? (
              <p role="alert" className="text-bad-text text-sm font-semibold">
                Perbaiki baris bergalat di berkas, lalu pilih berkas lagi. Tidak ada yang diimpor selama masih
                ada galat.
              </p>
            ) : null}

            {!blocked ? (
              <label className="text-ink flex items-start gap-3 text-base font-medium">
                <input
                  type="checkbox"
                  checked={publish}
                  onChange={(e) => setPublish(e.target.checked)}
                  className="mt-1 size-5"
                />
                <span>
                  Terbitkan langsung (tampil ke peserta sesuai fase). Bila tidak dicentang, challenge
                  berstatus Draft.
                </span>
              </label>
            ) : null}

            {error ? (
              <p role="alert" className="text-bad-text text-base font-semibold">
                {error}
              </p>
            ) : null}

            <div className="flex justify-end gap-3">
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setParsed(null);
                  setError(null);
                }}
              >
                Kembali
              </Button>
              <Button loading={busy} loadingText="Mengimpor…" disabled={blocked} onClick={() => void run()}>
                Impor {fresh.length} challenge
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim() !== "") setParsed(parseChallenges(text, phases, existingTitles));
            }}
          >
            <DialogTitle className="text-ink pr-12 text-2xl leading-tight font-semibold">
              Impor challenge dari CSV
            </DialogTitle>
            <DialogDescription className="text-ink-muted text-base">
              Satu baris satu challenge, baris pertama judul kolom. Buka templat Google Sheets lalu buat
              salinannya, isi soal, dan unduh sebagai CSV: File, Download, Comma Separated Values (.csv).
              Judul yang sudah ada dilewati, tidak ditimpa.
            </DialogDescription>

            <div className="bg-field rounded-control text-ink-muted px-4 py-3 text-sm">
              <p className="text-ink font-semibold">Kolom</p>
              <p>
                <strong>Wajib:</strong> judul, kategori, kesulitan, dan flag (soal isian) atau A, B, C, D +
                kunci (pilihan ganda). <strong>Opsional:</strong> poin, tipe, deskripsi, instruksi, hint1-3
                dan biaya1-3, fase, buka, urutan, gambar, keterangan_gambar, prasyarat (judul challenge lain
                yang harus selesai dulu, dipisah |). Soal terminal (tipe terminal) memakai berkas (===
                /path/file lalu isinya), perintah (ls|cat|grep), intro, dan mulai (folder awal). Beberapa flag
                yang sama-sama benar dipisah tanda |. Nama fase harus sama dengan di Ringkasan
                {phases.length > 0 ? ` (${phases.map((p) => p.name).join(", ")})` : ""}.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label
                htmlFor={`${uid}-file`}
                className="rounded-control border-brand-text bg-card text-brand-text hover:bg-soft inline-flex min-h-11 cursor-pointer items-center gap-2 border-2 px-4 text-base font-semibold"
              >
                <FileUp className="size-5" aria-hidden /> Pilih berkas CSV
              </label>
              <input
                id={`${uid}-file`}
                type="file"
                accept=".csv,.tsv,.txt,text/csv,text/plain"
                className="sr-only"
                onChange={(e) => {
                  void pickFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <a
                href={TEMPLATE_SHEET_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ variant: "ghost" })}
              >
                <ExternalLink className="size-5" aria-hidden /> Buka templat Google Sheets
              </a>
              {fileName ? <span className="text-ink-muted text-sm">{fileName}</span> : null}
            </div>

            <label htmlFor={`${uid}-teks`} className="text-ink-muted text-base font-medium">
              Atau tempel dari spreadsheet
            </label>
            <textarea
              id={`${uid}-teks`}
              rows={8}
              spellCheck={false}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setFileName(null);
              }}
              className="rounded-control border-line bg-field text-ink focus:border-brand-text w-full border px-3 py-2 font-mono text-sm"
              placeholder="judul,kategori,kesulitan,..."
            />

            {error ? (
              <p role="alert" className="text-bad-text text-base font-semibold">
                {error}
              </p>
            ) : null}

            <div className="flex justify-end gap-3">
              <Button type="button" variant="ghost" onClick={close}>
                Batal
              </Button>
              <Button type="submit" disabled={text.trim() === ""}>
                Periksa
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
