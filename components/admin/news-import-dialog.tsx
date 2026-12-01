"use client";

import { Download, ExternalLink, FileUp } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { importNews, type ImportNewsSummary } from "@/app/admin/news/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { fetchNewsRules, type NewsAssetOption, type NewsRules } from "@/lib/admin/data";
import { downloadText } from "@/lib/admin/download";
import {
  EVENT_LABEL,
  IMPORT_CHUNK,
  KIND_LABEL,
  TEMPLATE_FILENAME,
  TEMPLATE_SHEET_URL,
  hasNewsErrors,
  parseNews,
  templateCsv,
  type NewsImportParse,
} from "@/lib/news/import";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const MAX_FILE_BYTES = 5_000_000;
const SHOWN = 200;

/**
 * Impor berita dari spreadsheet (format di `lib/news/import.ts`: judul, isi, efek, event, aset_event, nilai_event). Tiga langkah:
 * pilih berkas atau tempel → PRATINJAU (tidak menyimpan apa pun; galat per baris, judul yang sudah ada dilewati) → impor. Berkas
 * diurai di peramban dengan aturan yang dibaca dari database (jumlah aset, batas persen); pengiriman dipecah per `IMPORT_CHUNK`
 * berita, tiap batch atomik dan divalidasi ulang database, dan bisa diulang karena judul yang sudah masuk dilewati. Mode "Ganti
 * kumpulan" menghapus berita draf dan siap yang lama lebih dulu. Hanya bisa sebelum game dibuka.
 */
export function NewsImportDialog({
  open,
  onOpenChange,
  onDone,
  assets,
  existingTitles,
  bankruptSymbols,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
  assets: NewsAssetOption[];
  existingTitles: string[];
  bankruptSymbols: string[];
}) {
  const uid = useId();
  const supabase = useMemo(() => createClient(), []);
  const [rules, setRules] = useState<NewsRules | null>(null);
  const [rulesError, setRulesError] = useState(false);
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);
  const [parsed, setParsed] = useState<NewsImportParse | null>(null);
  const [ready, setReady] = useState(true);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ImportNewsSummary | null>(null);

  useEffect(() => {
    if (!open || rules) return;
    let cancelled = false;
    fetchNewsRules(supabase)
      .catch(() => null)
      .then((r) => {
        if (cancelled) return;
        setRules(r);
        setRulesError(r === null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, rules, supabase]);

  const reset = () => {
    setText("");
    setFileName(null);
    setReplace(false);
    setParsed(null);
    setReady(true);
    setConfirmReplace(false);
    setBusy(false);
    setProgress(null);
    setError(null);
    setSummary(null);
  };

  const close = () => {
    if (busy) return;
    onOpenChange(false);
    if (summary || (progress && progress.done > 0)) onDone();
    window.setTimeout(reset, 200);
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.size > MAX_FILE_BYTES) {
      setError("Berkas terlalu besar (maksimal 5 MB). Bagi menjadi beberapa berkas.");
      return;
    }
    try {
      setText(await file.text());
      setFileName(file.name);
    } catch {
      setError("Berkas tidak bisa dibaca.");
    }
  };

  const preview = () => {
    if (!rules || text.trim() === "") return;
    setError(null);
    setConfirmReplace(false);
    setParsed(
      parseNews(text, {
        assets: Object.fromEntries(assets.map((a) => [a.symbol, a.name])),
        minAssets: rules.minAssets,
        maxAssets: rules.maxAssets,
        maxEffectBps: rules.maxEffectBps,
        existingTitles,
        bankruptSymbols,
        replace,
      }),
    );
  };

  const items = parsed?.items ?? [];
  const blocked =
    !parsed || hasNewsErrors(parsed) || items.length === 0 || (replace && !confirmReplace) || busy;

  const run = async () => {
    if (!parsed || blocked) return;
    setBusy(true);
    setError(null);
    const total = { added: 0, skipped: 0, removed: 0 };
    let sent = 0;
    try {
      for (let i = 0; i < items.length; i += IMPORT_CHUNK) {
        const chunk = items.slice(i, i + IMPORT_CHUNK);
        const res = await importNews({
          replace: replace && i === 0,
          ready,
          items: chunk.map((n) => ({
            title: n.title,
            body: n.body,
            effects: n.effects,
            event: n.event,
            analysis: n.analysis,
          })),
        });
        if (!res.ok) {
          setProgress({ done: sent, total: items.length });
          setError(
            `${res.message}${sent > 0 ? ` ${sent} dari ${items.length} berita sudah masuk; impor ulang berkas yang sama (judul yang sudah ada dilewati).` : ""}`,
          );
          return;
        }
        total.added += res.data.added;
        total.skipped += res.data.skipped;
        total.removed += res.data.removed;
        sent += chunk.length;
        setProgress({ done: sent, total: items.length });
      }
      setSummary(total);
    } catch {
      setProgress({ done: sent, total: items.length });
      setError("Koneksi bermasalah. Coba lagi (judul yang sudah masuk dilewati).");
    } finally {
      setBusy(false);
    }
  };

  const kindCounts = parsed
    ? (Object.keys(parsed.counts) as (keyof typeof parsed.counts)[]).filter((k) => parsed.counts[k] > 0)
    : [];

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="w-[min(860px,94vw)]">
        {summary ? (
          <div className="flex flex-col gap-4">
            <DialogTitle className="text-ink pr-12 text-2xl leading-tight font-semibold">
              Berita diimpor
            </DialogTitle>
            <DialogDescription className="text-ink-muted text-base">
              <strong className="text-ink">{summary.added}</strong> berita ditambahkan
              {ready ? " dan ditandai siap" : " sebagai draf"}
              {summary.removed > 0 ? (
                <>
                  ; <strong className="text-ink">{summary.removed}</strong> berita lama diganti
                </>
              ) : null}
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
              {items.length} berita baru
              {kindCounts.length > 0
                ? ` (${kindCounts.map((k) => `${KIND_LABEL[k]} ${parsed.counts[k]}`).join(", ")})`
                : ""}
              {parsed.skipped > 0 ? `, ${parsed.skipped} dilewati (judul sudah ada)` : ""}
              {parsed.dataRows - items.length - parsed.skipped > 0
                ? `, ${parsed.dataRows - items.length - parsed.skipped} baris bergalat`
                : ""}
              .
            </p>

            {items.length > 0 ? (
              <ul aria-label="Berita di berkas" className="flex max-h-[30dvh] flex-col gap-2 overflow-y-auto">
                {items.slice(0, SHOWN).map((n) => (
                  <li
                    key={n.line}
                    className="rounded-row border-line bg-field flex flex-wrap items-center justify-between gap-2 border px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-ink text-base font-semibold">{n.title}</p>
                      <p className="text-ink-muted text-sm">
                        {n.effects.length} aset berubah
                        {n.event ? ` · ${EVENT_LABEL[n.event.kind]} ${n.event.symbol}` : ""}
                      </p>
                    </div>
                    <Chip tone={n.event ? "accent" : "ok"}>{KIND_LABEL[n.kind]}</Chip>
                  </li>
                ))}
                {items.length > SHOWN ? (
                  <li className="text-ink-muted px-2 text-sm">
                    … dan {items.length - SHOWN} berita lainnya.
                  </li>
                ) : null}
              </ul>
            ) : null}

            {parsed.issues.length > 0 ? (
              <ul
                aria-label="Catatan pada berkas"
                className="border-line rounded-row flex max-h-[22dvh] flex-col gap-1 overflow-y-auto border px-4 py-3"
              >
                {parsed.issues.slice(0, 300).map((i, k) => (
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
                {parsed.issues.length > 300 ? (
                  <li className="text-ink-muted text-sm">
                    … dan {parsed.issues.length - 300} catatan lainnya.
                  </li>
                ) : null}
              </ul>
            ) : null}

            {hasNewsErrors(parsed) ? (
              <p role="alert" className="text-bad-text text-sm font-semibold">
                Perbaiki baris bergalat di spreadsheet, lalu pilih berkas lagi. Tidak ada yang diimpor selama
                masih ada galat.
              </p>
            ) : null}

            {items.length > 0 && !hasNewsErrors(parsed) ? (
              <div className="flex flex-col gap-2">
                <label className="text-ink flex items-start gap-3 text-base font-medium">
                  <input
                    type="checkbox"
                    checked={ready}
                    onChange={(e) => setReady(e.target.checked)}
                    className="mt-1 size-5"
                    disabled={busy}
                  />
                  <span>
                    Langsung tandai siap (masuk kumpulan yang diterbitkan mesin berita). Bila tidak dicentang,
                    berita berstatus draf dan harus ditandai satu per satu.
                  </span>
                </label>
                {replace ? (
                  <label className="text-bad-text flex items-start gap-3 text-base font-semibold">
                    <input
                      type="checkbox"
                      checked={confirmReplace}
                      onChange={(e) => setConfirmReplace(e.target.checked)}
                      className="mt-1 size-5"
                      disabled={busy}
                    />
                    <span>
                      Saya mengerti: SEMUA berita draf dan siap yang sekarang ada ({existingTitles.length})
                      akan dihapus dan diganti isi berkas ini. Tidak bisa dibatalkan.
                    </span>
                  </label>
                ) : null}
              </div>
            ) : null}

            {progress ? (
              <p role="status" className="text-ink-muted tnum text-sm">
                Terkirim {progress.done} dari {progress.total} berita…
              </p>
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
                  setProgress(null);
                }}
              >
                Kembali
              </Button>
              <Button loading={busy} loadingText="Mengimpor…" disabled={blocked} onClick={() => void run()}>
                Impor {items.length} berita
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              preview();
            }}
          >
            <DialogTitle className="text-ink pr-12 text-2xl leading-tight font-semibold">
              Impor berita dari spreadsheet
            </DialogTitle>
            <DialogDescription className="text-ink-muted text-base">
              Satu baris satu berita, baris pertama judul kolom. Buka templat Google Sheets, buat salinannya,
              isi berita, lalu unduh sebagai CSV: File, Download, Comma Separated Values (.csv). Judul yang
              sudah ada dilewati, tidak ditimpa. Hanya bisa sebelum game dibuka.
            </DialogDescription>

            <div className="bg-field rounded-control text-ink-muted px-4 py-3 text-sm">
              <p className="text-ink font-semibold">Kolom</p>
              <p>
                <strong>judul</strong> dan <strong>isi</strong> berita. <strong>efek</strong>: aset yang
                harganya berubah dalam satu sel, mis. <code>CV +10,8; GA -11,2; MI +3</code> (kode aset, tanda
                + atau −, persen).
                {rules
                  ? ` Jumlah aset ${rules.minAssets}-${rules.maxAssets} per berita, tiap efek maksimal ±${rules.maxEffectBps / 100} %.`
                  : ""}{" "}
                <strong>Opsional</strong>, satu event per berita: <strong>event</strong> (Dividen, Suspensi,
                atau Bangkrut), <strong>aset_event</strong> (kode aset), dan <strong>nilai_event</strong>{" "}
                (dividen: % dari harga 0,1-10; suspensi: menit 1-30; bangkrut: % sisa harga 0-50). Satu aset
                hanya bisa bangkrut di satu berita. <strong>Wajib</strong>, laporan Analisa Pasar yang dibeli
                pemain: <strong>analisa_1</strong> sampai <strong>analisa_4</strong> (ringkasan, ciri naik,
                ciri turun, catatan). Dipakai apa adanya dan tidak dibuat otomatis; <code>{"{waktu}"}</code>{" "}
                diganti perkiraan sisa waktu saat dibeli.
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
              {TEMPLATE_SHEET_URL ? (
                <a
                  href={TEMPLATE_SHEET_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants({ variant: "ghost" })}
                >
                  <ExternalLink className="size-5" aria-hidden /> Buka templat Google Sheets
                </a>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                onClick={() => downloadText(TEMPLATE_FILENAME, templateCsv())}
              >
                <Download className="size-5" aria-hidden /> Unduh templat CSV
              </Button>
              {fileName ? <span className="text-ink-muted text-sm">{fileName}</span> : null}
            </div>

            <label htmlFor={`${uid}-teks`} className="text-ink-muted text-base font-medium">
              Atau tempel dari spreadsheet
            </label>
            <textarea
              id={`${uid}-teks`}
              rows={7}
              spellCheck={false}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setFileName(null);
              }}
              className="rounded-control border-line bg-field text-ink focus:border-brand-text w-full border px-3 py-2 font-mono text-sm"
              placeholder="judul,isi,efek,event,aset_event,nilai_event"
            />

            <label className="text-ink flex items-start gap-3 text-base font-medium">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => setReplace(e.target.checked)}
                className="mt-1 size-5"
              />
              <span>
                Ganti kumpulan: hapus dulu semua berita draf dan siap yang sekarang ada (
                {existingTitles.length}), lalu isi dari berkas ini. Tanpa dicentang, berita ditambahkan ke
                kumpulan yang ada.
              </span>
            </label>

            {rulesError ? (
              <p role="alert" className="text-bad-text text-base font-semibold">
                Aturan berita belum bisa dimuat. Tutup dan buka lagi dialog ini.
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-bad-text text-base font-semibold">
                {error}
              </p>
            ) : null}

            <div className="flex justify-end gap-3">
              <Button type="button" variant="ghost" onClick={close}>
                Batal
              </Button>
              <Button type="submit" disabled={text.trim() === "" || !rules}>
                Pratinjau
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
