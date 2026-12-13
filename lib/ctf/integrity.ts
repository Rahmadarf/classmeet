import type { CtfState } from "./view";

/**
 * Integritas peserta CTF (scripts/sql/ctf-integrity.sql). Pemotongan poin diputuskan database; di sini hanya tipe, label, dan
 * logika murni yang dipakai penjaga di peramban (hook `useCtfGuard`) dan panel admin, supaya mudah dites.
 */
export type IntegrityMode = "off" | "log" | "strict";
export const MODE_KEYS: readonly IntegrityMode[] = ["off", "log", "strict"];
export const MODE_LABEL: Record<IntegrityMode, string> = {
  off: "Mati",
  log: "Catat saja",
  strict: "Ketat (potong poin)",
};

/** Kejadian yang dilaporkan peramban. `other_device` hanya dicatat server (lewat detak), tidak dilaporkan klien. */
export type ViolationKind = "tab_hidden" | "window_blur" | "fullscreen_exit" | "second_tab";
export type LogKind =
  | "reload"
  | "copy"
  | "paste"
  | "offline"
  // Sinyal otomatisasi (agen peramban/skrip): hanya dicatat, tidak pernah memotong poin.
  | "bot_input"
  | "bot_click"
  | "webdriver";
export type ReportKind = ViolationKind | LogKind;
export type EventKind = ReportKind | "other_device";

export const KIND_LABEL: Record<EventKind, string> = {
  tab_hidden: "Pindah tab atau minimize",
  window_blur: "Pindah window",
  fullscreen_exit: "Keluar layar penuh",
  second_tab: "Tab kedua",
  other_device: "Perangkat lain",
  reload: "Muat ulang halaman",
  copy: "Salin",
  paste: "Tempel",
  offline: "Koneksi terputus",
  bot_input: "Teks masuk sekaligus (dugaan otomatisasi)",
  bot_click: "Klik tanpa gerak mouse (dugaan otomatisasi)",
  webdriver: "Peramban dikendalikan otomatisasi",
};

/** Teks panjang masuk lewat satu event `input` (bukan ketikan, tempel, atau IME): ciri agen/skrip yang menyisipkan teks. */
export const BULK_INPUT_MIN = 12;
export function isBulkInsert(inputType: string | undefined, data: string | null | undefined): boolean {
  return inputType === "insertText" && (data?.length ?? 0) >= BULK_INPUT_MIN;
}

/** Klik mouse yang mendarat jauh dari posisi gerak terakhir (tanpa `pointermove` di antaranya): ciri klik yang "melompat". */
export const TELEPORT_PX = 40;
export function isTeleportClick(
  last: { x: number; y: number } | null,
  at: { x: number; y: number },
  pointerType: string,
): boolean {
  if (pointerType !== "mouse" || !last) return false;
  return Math.hypot(at.x - last.x, at.y - last.y) > TELEPORT_PX;
}

/** Keadaan integritas tim (ctf_integrity_get / ctf_heartbeat). */
export type IntegrityState = {
  mode: IntegrityMode;
  steps: number[];
  state: CtfState;
  violations: number;
  nextPenalty: number;
  deducted: number;
};

export const DEFAULT_STEPS: readonly number[] = [25, 50, 100, 150, 200];

/** Hasil satu laporan (ctf_report_event). `penalty` = poin yang benar-benar dipotong (bisa lebih kecil dari jadwal bila skor sedikit). */
export type ReportOutcome = {
  recorded: boolean;
  counted: boolean;
  merged: boolean;
  n: number | null;
  penalty: number;
  violations: number;
  nextPenalty: number;
};

/** Nominal potongan untuk pelanggaran ke-n: angka terakhir jadwal berulang. */
export function penaltyFor(steps: readonly number[], n: number): number {
  if (steps.length === 0) return 0;
  return steps[Math.min(Math.max(1, Math.floor(n)), steps.length) - 1];
}

/** "25, 50, 100, 150, lalu 200 untuk tiap pelanggaran berikutnya". */
export function describeSchedule(steps: readonly number[]): string {
  if (steps.length === 0) return "";
  if (steps.length === 1) return `${steps[0]} poin untuk tiap pelanggaran`;
  return `${steps.slice(0, -1).join(", ")}, lalu ${steps[steps.length - 1]} untuk tiap pelanggaran berikutnya`;
}

/** "25, 50 100" jadi [25, 50, 100]; null bila bukan 1..10 bilangan bulat 1..10000 (sama dengan aturan database). */
export function parseSteps(text: string): number[] | null {
  const parts = text.split(/[,\s]+/).filter(Boolean);
  if (parts.length < 1 || parts.length > 10) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : Number.NaN));
  return nums.every((n) => Number.isInteger(n) && n >= 1 && n <= 10_000) ? nums : null;
}

/** Penjaga aktif (layar masuk dan pemantauan) selama mode bukan `off` dan kompetisi belum selesai. */
export function guardEnabled(mode: IntegrityMode, state: CtfState): boolean {
  return mode !== "off" && state !== "finished";
}

/** Pemantauan hanya bermakna saat jam berjalan; saat setup/jeda/selesai server tidak mencatat apa pun. */
export function monitoring(mode: IntegrityMode, state: CtfState): boolean {
  return mode !== "off" && state === "open";
}

/** Tombol Keluar disembunyikan selama mode ketat dan kompetisi belum selesai. */
export function logoutLocked(mode: IntegrityMode, state: CtfState): boolean {
  return mode === "strict" && (state === "open" || state === "paused");
}

export type GuardSnapshot = {
  /** `document.hidden`: tab disembunyikan atau jendela di-minimize. */
  hidden: boolean;
  /** Fokus jendela, sesudah jeda toleransi (notifikasi singkat tidak dihitung). */
  focused: boolean;
  /** Layar penuh aktif; null = tidak didukung (mis. iPad), jadi tidak dituntut. */
  fullscreen: boolean | null;
};

/** Jenis "keluar" menurut keadaan sekarang, atau null bila peserta di tempatnya. Urutan: tab, window, layar penuh. */
export function awayKind(s: GuardSnapshot): ViolationKind | null {
  if (s.hidden) return "tab_hidden";
  if (!s.focused) return "window_blur";
  if (s.fullscreen === false) return "fullscreen_exit";
  return null;
}

/**
 * Satu kepergian = satu laporan: laporan keluar hanya pada peralihan dari "di tempat" ke "keluar" (jenis pertama yang
 * terjadi); selama masih keluar, perubahan jenis lain (mis. tab lalu layar penuh) tidak melapor lagi.
 */
export function stepEpisode(
  wasAway: boolean,
  kind: ViolationKind | null,
): { away: boolean; report: ViolationKind | null } {
  if (kind === null) return { away: false, report: null };
  return { away: true, report: wasAway ? null : kind };
}

/** Kunci kejadian unik (idempotensi di server): satu kunci = satu kejadian, walau laporan dikirim ulang. */
export function newEventKey(): string {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `e-${id}`.slice(0, 80);
}

/** Pesan di layar penghalang sesudah satu pelanggaran dihitung. */
export function violationMessage(o: ReportOutcome): string {
  if (!o.counted || o.n === null) return "Kamu meninggalkan halaman ujian.";
  const cut = o.penalty > 0 ? `−${o.penalty} poin` : "tanpa potongan";
  return `Pelanggaran ke-${o.n}: ${cut}. Berikutnya −${o.nextPenalty} poin.`;
}
