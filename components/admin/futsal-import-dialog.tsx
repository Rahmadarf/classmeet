"use client";

import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { importSchedule, type ImportScheduleResult } from "@/app/admin/futsal/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { parseSchedule, summarizeSchedule } from "@/lib/futsal/schedule-import";

/**
 * Impor jadwal futsal dari Google Sheet: buka sheet `Jadwal Pertandingan`, blok baris tabel (kolom Match sampai Keterangan), salin (Ctrl+C), lalu
 * tempel di sini. Pratinjau menghitung baris sebelum dikirim. Tim dicocokkan dengan nama di halaman Tim (tanpa membedakan huruf besar/kecil); grup A/B diambil
 * dari kolom "Grup / Babak". Baris dengan tim yang belum diketahui (Juara Grup A, dst.) dilewati. Boleh diulang bila jadwal berubah: pertandingan yang belum
 * mulai diperbarui, yang sudah mulai tidak disentuh.
 */
export function FutsalImportDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const uid = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unknown, setUnknown] = useState<string[]>([]);
  const parsed = useMemo(() => parseSchedule(text), [text]);
  const summary = useMemo(() => summarizeSchedule(parsed.rows), [parsed.rows]);

  const close = () => {
    if (busy) return;
    onOpenChange(false);
    window.setTimeout(() => {
      setText("");
      setError(null);
      setUnknown([]);
    }, 200);
  };

  const submit = async () => {
    if (busy || parsed.rows.length === 0) return;
    setBusy(true);
    setError(null);
    setUnknown([]);
    try {
      const res = await importSchedule({ rows: parsed.rows });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      const r: ImportScheduleResult = res.data;
      if (!r.ok) {
        setUnknown(r.unknown);
        setError("Ada nama tim yang tidak ada di halaman Tim. Tidak ada yang diimpor.");
        return;
      }
      toast.success(`Jadwal diimpor: ${r.created} baru, ${r.updated} diperbarui${r.skipped ? `, ${r.skipped} dilewati (sudah mulai)` : ""}.`);
      onDone();
      close();
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[92dvh] w-[min(640px,94vw)] overflow-y-auto">
        <DialogTitle className="text-ink text-2xl font-bold">Impor jadwal dari Google Sheet</DialogTitle>
        <DialogDescription className="text-ink-muted text-base">
          Buka sheet <strong>Jadwal Pertandingan</strong>, blok tabel dari kolom Match sampai Keterangan, salin (Ctrl+C), lalu tempel di bawah. Skor dan kartu di sheet tidak
          diimpor; hasil dicatat di aplikasi.
        </DialogDescription>
        <label htmlFor={`${uid}-t`} className="mt-4 flex flex-col gap-1.5">
          <span className="text-ink text-base font-semibold">Tempel baris tabel</span>
          <textarea
            id={`${uid}-t`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            disabled={busy}
            spellCheck={false}
            placeholder={"1\t06.30 - 06.42\tGrup A\tAsli Lawu\t\tvs\t\tAir Panas"}
            className="rounded-control border-line bg-field text-ink min-h-40 w-full border px-3 py-2 font-mono text-sm focus:border-brand-text disabled:opacity-60"
          />
        </label>

        {text.trim() !== "" ? (
          <div className="bg-field rounded-row mt-3 flex flex-col gap-1 px-4 py-3 text-base" aria-live="polite">
            <p className="text-ink font-semibold">
              {parsed.rows.length} pertandingan terbaca: {summary.group} fase grup
              {summary.knockout > 0 ? `, ${summary.knockout} tahap gugur` : ""}
              {summary.placeholders > 0 ? `, ${summary.placeholders} menunggu tim (dilewati)` : ""}.
            </p>
            {parsed.skipped.length > 0 ? (
              <ul className="text-ink-muted list-disc pl-5 text-sm">
                {parsed.skipped.slice(0, 4).map((s) => (
                  <li key={s.line}>
                    Baris {s.line}: {s.reason}
                  </li>
                ))}
                {parsed.skipped.length > 4 ? <li>…dan {parsed.skipped.length - 4} baris lain.</li> : null}
              </ul>
            ) : null}
          </div>
        ) : null}

        {unknown.length > 0 ? (
          <div role="alert" className="border-bad-text/40 bg-bad/16 text-bad-text rounded-row mt-3 border px-4 py-3 text-base">
            <p className="font-semibold">Tim tidak ditemukan:</p>
            <ul className="list-disc pl-5">
              {unknown.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <p className="mt-1 text-sm">Samakan ejaannya dengan halaman Tim (atau tambah timnya), lalu impor lagi.</p>
          </div>
        ) : null}
        {error && unknown.length === 0 ? (
          <p role="alert" className="text-bad-text mt-3 text-base font-medium">
            {error}
          </p>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={close} disabled={busy}>
            Batal
          </Button>
          <Button onClick={() => void submit()} disabled={parsed.rows.length === 0} loading={busy} loadingText="Mengimpor…">
            Impor {parsed.rows.length > 0 ? `${parsed.rows.length} baris` : ""}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
