/**
 * Impor jadwal futsal dari Google Sheet (sheet `Jadwal Pertandingan`): admin menyalin baris tabel (Ctrl+C, hasilnya dipisah tab) dan menempelkannya;
 * modul ini murni (tanpa jaringan) dan menguraikannya menjadi baris untuk `admin_futsal_import_schedule`. Skor, kartu, dan keterangan di sheet
 * TIDAK diimpor (hasil dicatat langsung di aplikasi). Kolom sheet: Match | Waktu (WIB) | Grup / Babak | Tim Home | Skor Home | vs | Skor Away | Tim Away | ...
 */

export type ScheduleRow = { no: number; slot: string | null; stage: string; home: string; away: string };

export type ParsedSchedule = {
  rows: ScheduleRow[];
  /** Baris tidak terpakai beserta alasannya (nomor baris tempelan, mulai 1). */
  skipped: { line: number; text: string; reason: string }[];
};

const MAX_ROWS = 200;
const clean = (v: string | undefined) => (v ?? "").replace(/\s+/g, " ").trim();

export function parseSchedule(text: string): ParsedSchedule {
  const rows: ScheduleRow[] = [];
  const skipped: ParsedSchedule["skipped"] = [];
  const seen = new Set<number>();
  text.split(/\r?\n/).forEach((line, i) => {
    if (clean(line) === "") return;
    const cells = line.split("\t");
    const no = Number(clean(cells[0]));
    // Judul, kepala kolom, baris "ISTIRAHAT", dan catatan: kolom pertama bukan nomor pertandingan.
    if (!Number.isInteger(no) || no < 1) {
      if (cells.length > 1 && !/^match$/i.test(clean(cells[0]))) skipped.push({ line: i + 1, text: clean(line).slice(0, 60), reason: "bukan baris pertandingan" });
      return;
    }
    const stage = clean(cells[2]);
    const home = clean(cells[3]);
    const away = clean(cells[7]);
    if (stage === "" || home === "" || away === "") {
      skipped.push({ line: i + 1, text: clean(line).slice(0, 60), reason: "tahap atau nama tim kosong (apakah kolom tersalin lengkap A sampai K?)" });
      return;
    }
    if (seen.has(no)) {
      skipped.push({ line: i + 1, text: clean(line).slice(0, 60), reason: `nomor pertandingan ${no} ganda` });
      return;
    }
    seen.add(no);
    const slot = clean(cells[1]);
    rows.push({ no, slot: slot === "" ? null : slot.slice(0, 20), stage, home, away });
  });
  return { rows: rows.slice(0, MAX_ROWS), skipped };
}

/** Baris yang timnya belum diketahui ("Juara Grup A", "Kalah Semifinal 1", ...): dilewati database, dibuat admin sesudah grup selesai. */
export const isPlaceholderTeam = (name: string): boolean => /^(juara|runner[- ]?up|kalah|menang)\b/i.test(name.trim());

export function summarizeSchedule(rows: readonly ScheduleRow[]): { group: number; knockout: number; placeholders: number } {
  let group = 0;
  let knockout = 0;
  let placeholders = 0;
  for (const r of rows) {
    if (isPlaceholderTeam(r.home) || isPlaceholderTeam(r.away)) placeholders++;
    else if (/^grup\b/i.test(r.stage)) group++;
    else knockout++;
  }
  return { group, knockout, placeholders };
}
