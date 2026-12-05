import { describe, expect, it } from "vitest";
import { isPlaceholderTeam, parseSchedule, summarizeSchedule } from "./schedule-import";

const T = "\t";
const sheet = [
  "JADWAL PERTANDINGAN FUTSAL - CLASS MEETING IDN BOARDING SCHOOL SOLO 2026",
  "Sesi Pagi (Mulai 06.00 WIB): Fase Grup & Semifinal",
  "",
  ["Match", "Waktu (WIB)", "Grup / Babak", "Tim Home (Rompi Ijo)", "Skor Home", "vs", "Skor Away", "Tim Away (Rompi Merah)", "Kartu Home", "Kartu Away", "Keterangan / Status WO"].join(T),
  ["1", "06.30 - 06.42", "Grup A", "Asli Lawu", "", "vs", "", "Air Panas", "", "", "Sesi / Putaran 1"].join(T),
  ["2", "06.42 - 06.54", "Grup B", "Triple Z", "", "vs", "", "King RX", "", "", "Sesi / Putaran 1"].join(T),
  ["21", "10.35 - 10.47", "Semifinal 1", "Juara Grup A", "", "vs", "", "Runner-up Grup B", "", "", "10:30 - 11:00"].join(T),
  "ISTIRAHAT SIANG — LANJUT SESI SORE (MULAI PUKUL 15.30 WIB)",
  ["24", "16.00 - 16.25", "Final", "Menang Semifinal 1", "", "vs", "", "Menang Semifinal 2", "", "", "Sore (25 Menit)"].join(T),
  "",
  "Catatan: Isi kolom berwarna kuning untuk menghitung klasemen otomatis.",
].join("\n");

describe("parseSchedule", () => {
  it("menguraikan baris pertandingan dari tempelan sheet dan mengabaikan judul, kepala, dan catatan", () => {
    const { rows, skipped } = parseSchedule(sheet);
    expect(rows.map((r) => r.no)).toEqual([1, 2, 21, 24]);
    expect(rows[0]).toEqual({ no: 1, slot: "06.30 - 06.42", stage: "Grup A", home: "Asli Lawu", away: "Air Panas" });
    expect(rows[2]).toMatchObject({ stage: "Semifinal 1", home: "Juara Grup A", away: "Runner-up Grup B" });
    expect(skipped).toEqual([]);
  });
  it("menangani CRLF dan spasi ganda pada nama", () => {
    const { rows } = parseSchedule(`3${T}07.00${T}Grup A${T}  Plukat   Aligator ${T}${T}vs${T}${T}Air Panas\r\n`);
    expect(rows).toEqual([{ no: 3, slot: "07.00", stage: "Grup A", home: "Plukat Aligator", away: "Air Panas" }]);
  });
  it("baris bernomor tapi tidak lengkap atau nomor ganda dilaporkan", () => {
    const { rows, skipped } = parseSchedule([`5${T}07.00${T}Grup A${T}Asli Lawu`, `6${T}07.12${T}Grup A${T}A${T}${T}vs${T}${T}B`, `6${T}07.24${T}Grup A${T}C${T}${T}vs${T}${T}D`].join("\n"));
    expect(rows.map((r) => r.no)).toEqual([6]);
    expect(skipped.map((s) => s.line)).toEqual([1, 3]);
    expect(skipped[1].reason).toContain("ganda");
  });
  it("teks kosong atau tanpa tab menghasilkan nol baris", () => {
    expect(parseSchedule("").rows).toEqual([]);
    expect(parseSchedule("hanya teks biasa tanpa tab").rows).toEqual([]);
  });
  it("jam kosong menjadi null dan jam panjang dipotong 20 karakter", () => {
    const { rows } = parseSchedule([`1${T}${T}Grup A${T}A${T}${T}vs${T}${T}B`, `2${T}${"x".repeat(30)}${T}Grup A${T}C${T}${T}vs${T}${T}D`].join("\n"));
    expect(rows[0].slot).toBeNull();
    expect(rows[1].slot).toHaveLength(20);
  });
});

describe("isPlaceholderTeam dan summarizeSchedule", () => {
  it("mengenali tim yang belum diketahui", () => {
    for (const n of ["Juara Grup A", "Runner-up Grup B", "Runner up Grup B", "Kalah Semifinal 1", "Menang Semifinal 2"]) expect(isPlaceholderTeam(n)).toBe(true);
    for (const n of ["Asli Lawu", "Menangis Bersama", "Juarasatu"]) expect(isPlaceholderTeam(n)).toBe(false);
  });
  it("meringkas baris grup, tahap gugur, dan placeholder", () => {
    expect(summarizeSchedule(parseSchedule(sheet).rows)).toEqual({ group: 2, knockout: 0, placeholders: 2 });
  });
});
