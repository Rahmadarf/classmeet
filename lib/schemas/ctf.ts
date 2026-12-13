import { z } from "zod";
import { TERMINAL_COMMAND_NAMES, TERMINAL_LIMITS } from "@/lib/ctf/terminal";
import { CATEGORY_KEYS, DIFFICULTY_KEYS, isAllowedAttachmentUrl, KIND_KEYS } from "@/lib/ctf/view";

/**
 * Masukan server action CTF. Aturan akhir (jam, fase, laju, hak akses, benar/salah) ditegakkan database
 * (scripts/sql/ctf.sql); validasi di sini hanya memberi pesan lebih cepat dan menjaga bentuk data.
 */

/** Jawaban/flag dari peserta: dipangkas, 1..200 karakter. Isinya tidak pernah dinilai di browser. */
export const submitFlagSchema = z.object({
  challengeId: z.uuid(),
  answer: z.string().trim().min(1).max(200),
});

export const unlockHintSchema = z.object({
  challengeId: z.uuid(),
  level: z.number().int().min(1).max(5),
});

export const ctfActionSchema = z.object({ action: z.enum(["start", "pause", "resume", "end"]) });

/** Majukan jam ke awal sebuah fase (admin_ctf_start_phase). */
export const startPhaseSchema = z.object({ phaseId: z.number().int().positive() });

/** Detak halaman CTF tim: id perangkat acak (disimpan di peramban). */
export const heartbeatSchema = z.object({ device: z.string().min(8).max(64) });

/** Laporan kejadian integritas dari peramban; `other_device` hanya dicatat server. Kunci unik per kejadian (kirim ulang aman). */
export const reportEventSchema = z.object({
  key: z.string().min(8).max(80),
  kind: z.enum([
    "tab_hidden",
    "window_blur",
    "fullscreen_exit",
    "second_tab",
    "reload",
    "copy",
    "paste",
    "offline",
    "bot_input",
    "bot_click",
    "webdriver",
  ]),
  durationMs: z.number().int().min(0).max(86_400_000).optional(),
});

/** Pengaturan integritas admin: mode dan (opsional) jadwal potongan 1..10 angka 1..10000 (jadwal hanya bisa diubah saat setup). */
export const integritySchema = z.object({
  mode: z.enum(["off", "log", "strict"]),
  steps: z.array(z.number().int().min(1).max(10_000)).min(1).max(10).optional(),
});

export const voidViolationSchema = z.object({
  eventId: z.number().int().positive(),
  reason: z.string().trim().min(3).max(300),
});

export const adjustScoreSchema = z.object({
  teamId: z.uuid(),
  delta: z
    .number()
    .int()
    .min(-10_000)
    .max(10_000)
    .refine((n) => n !== 0, { message: "Selisih tidak boleh 0." }),
  reason: z.string().trim().min(3).max(300),
});

export const announcementSchema = z.object({ body: z.string().trim().min(1).max(500) });

export const phasesSchema = z.object({
  phases: z
    .array(
      z.object({
        id: z.number().int().positive().optional(),
        name: z.string().trim().min(1).max(60),
        durationMin: z.number().int().min(1).max(600),
        hintsFree: z.boolean(),
      }),
    )
    .min(1)
    .max(8),
});

export const challengeStatusSchema = z.object({
  id: z.uuid(),
  status: z.enum(["draft", "published", "hidden", "archived"]),
  reason: z.string().trim().max(300).optional(),
});

export const challengeIdSchema = z.object({ id: z.uuid() });

export const testFlagSchema = z.object({ id: z.uuid(), answer: z.string().trim().min(1).max(200) });

/**
 * Definisi soal terminal. Aturan akhir (path sah, folder induk, batas isi, daftar perintah) ditegakkan database
 * (`ctf_terminal_normalize`); batas di sini memberi pesan lebih cepat.
 */
export const terminalSchema = z.object({
  intro: z.string().max(TERMINAL_LIMITS.intro),
  startDir: z.string().trim().max(200),
  user: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,19}$/, { message: "Nama pengguna terminal: huruf kecil, angka, _ atau -." }),
  host: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,19}$/, { message: "Nama mesin terminal: huruf kecil, angka, _ atau -." }),
  allowed: z.array(z.enum(TERMINAL_COMMAND_NAMES)).max(20),
  files: z
    .array(
      z.object({
        path: z.string().max(200),
        isDir: z.boolean(),
        content: z.string().max(TERMINAL_LIMITS.fileChars),
      }),
    )
    .max(100),
  scripts: z
    .array(
      z.object({
        line: z.string().trim().min(1).max(TERMINAL_LIMITS.line),
        output: z.string().max(TERMINAL_LIMITS.scriptOutput),
        cue: z.string().trim().max(TERMINAL_LIMITS.cue),
      }),
    )
    .max(TERMINAL_LIMITS.scripts),
});
export type TerminalInput = z.infer<typeof terminalSchema>;

/** Jalankan satu baris di terminal soal: baris diurai di server (`parseCommandLine`), database yang menerjemahkan. */
export const runTerminalSchema = z.object({
  challengeId: z.uuid(),
  cwd: z.string().max(200),
  line: z.string().max(TERMINAL_LIMITS.line),
});

/** Form builder challenge. `flags` dan `hints` ikut dikirim agar tersimpan dalam satu transaksi. */
export const saveChallengeSchema = z
  .object({
    id: z.uuid().optional(),
    title: z.string().trim().min(1).max(120),
    category: z.enum(CATEGORY_KEYS),
    difficulty: z.enum(DIFFICULTY_KEYS),
    points: z.number().int().min(0).max(10_000),
    description: z.string().max(8000),
    instructions: z.string().max(4000),
    kind: z.enum(KIND_KEYS),
    options: z.array(z.string().trim().min(1).max(120)).max(8),
    attachments: z
      .array(
        z.object({
          url: z
            .string()
            .trim()
            .refine(isAllowedAttachmentUrl, { message: "Lampiran harus /ctf/... atau https://..." }),
          label: z.string().trim().max(100),
        }),
      )
      .max(5),
    phaseId: z.number().int().positive().nullable(),
    position: z.number().int().min(0).max(1000),
    unlockMode: z.enum(["open", "phase"]),
    flags: z.array(z.string().trim().min(1).max(200)).max(20),
    /** Prasyarat (id challenge lain). Tidak dikirim = tidak diubah; `[]` = hapus semua. Siklus ditolak database. */
    requires: z.array(z.uuid()).max(5).optional(),
    /** Hanya untuk tipe terminal. Tidak dikirim = tidak diubah (hanya sah untuk challenge yang sudah ada). */
    terminal: terminalSchema.optional(),
    hints: z
      .array(
        z.object({
          level: z.number().int().min(1).max(5),
          body: z.string().trim().min(1).max(1000),
          cost: z.number().int().min(0).max(1000),
        }),
      )
      .max(5),
    reason: z.string().trim().max(300).optional(),
  })
  .refine((v) => v.kind !== "choice" || (v.options.length >= 2 && v.options.length <= 8), {
    message: "Pilihan ganda butuh 2 sampai 8 opsi.",
    path: ["options"],
  })
  .refine((v) => new Set(v.hints.map((h) => h.level)).size === v.hints.length, {
    message: "Level hint tidak boleh kembar.",
    path: ["hints"],
  })
  .refine((v) => v.kind !== "terminal" || v.id !== undefined || v.terminal !== undefined, {
    message: "Soal terminal butuh definisi terminal (file dan perintah).",
    path: ["terminal"],
  });
export type SaveChallengeInput = z.infer<typeof saveChallengeSchema>;

/**
 * Satu baris impor CSV: aturan form builder yang sama, ditambah `requiresTitles` (kolom `prasyarat`, judul challenge lain yang
 * diselesaikan database setelah semua baris dibuat).
 */
export const importRowSchema = saveChallengeSchema.and(
  z.object({ requiresTitles: z.array(z.string().trim().min(1).max(120)).max(5).default([]) }),
);
export type ImportRowInput = z.input<typeof importRowSchema>;

/** Impor CSV: baris sudah diurai di peramban (`lib/ctf/import.ts`); tiap baris melewati aturan form builder yang sama. */
export const importChallengesSchema = z.object({
  rows: z.array(importRowSchema).min(1).max(100),
  publish: z.boolean(),
});

/** Parameter skor dinamis (persen). Hanya bisa diubah sebelum kompetisi mulai. */
export const scoringSchema = z.object({
  decayPct: z.number().int().min(0).max(100),
  floorPct: z.number().int().min(0).max(100),
  firstBloodPct: z.number().int().min(0).max(100),
});

export const freezeSchema = z.object({ frozen: z.boolean() });
