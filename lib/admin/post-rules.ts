import { formatRupiah } from "@/lib/money";
import { postRulesSchema, type PostRulesInput } from "@/lib/schemas/admin";

/**
 * Aturan ronde pos rally di formulir /admin/posts: kuota tim, batas waktu (menit), dan hadiah per juara (Rp). Murni: parsing isian teks,
 * perbandingan dengan nilai tersimpan, dan ringkasan satu baris. Database tetap penegak aturan (`admin_set_post_rules`).
 */

export const MAX_PRIZES = 4;

/** Isian formulir apa adanya (teks), supaya kolom bisa dikosongkan saat mengetik. */
export type RulesDraft = {
  maxTeams: string;
  /** Pos memakai batas waktu; mati = tanpa timer (cepat-cepatan). */
  timer: boolean;
  minutes: string;
  prizes: string[];
};

/** Nilai tersimpan satu pos (detik dan Rupiah, null = belum diatur). */
export type StoredRules = { maxTeams: number | null; durationSec: number | null; prizes: number[] | null };

export const emptyDraft = (): RulesDraft => ({ maxTeams: "", timer: true, minutes: "", prizes: [""] });

/** Hanya angka; selain itu dibuang (mis. titik pemisah ribuan yang ditempel). */
export const digitsOnly = (v: string): string => v.replace(/\D+/g, "");

export function draftFromStored(s: StoredRules): RulesDraft {
  if (s.maxTeams === null || !s.prizes || s.prizes.length === 0) return emptyDraft();
  return {
    maxTeams: String(s.maxTeams),
    timer: s.durationSec !== null,
    minutes: s.durationSec === null ? "" : String(Math.max(1, Math.ceil(s.durationSec / 60))),
    prizes: s.prizes.map(String),
  };
}

export type ParsedRules = { ok: true; rules: PostRulesInput } | { ok: false; error: string };

/** Isian → aturan tervalidasi, atau satu pesan galat Indonesia untuk kolom pertama yang salah. */
export function parseRulesDraft(d: RulesDraft): ParsedRules {
  const maxTeams = d.maxTeams.trim() === "" ? NaN : Number(d.maxTeams);
  if (!Number.isInteger(maxTeams) || maxTeams < 1 || maxTeams > 50) return { ok: false, error: "Kuota tim harus 1 sampai 50." };
  let minutes: number | null = null;
  if (d.timer) {
    const m = d.minutes.trim() === "" ? NaN : Number(d.minutes);
    if (!Number.isInteger(m) || m < 1 || m > 120) return { ok: false, error: "Batas waktu harus 1 sampai 120 menit." };
    minutes = m;
  }
  if (d.prizes.length < 1 || d.prizes.length > MAX_PRIZES)
    return { ok: false, error: `Isi 1 sampai ${MAX_PRIZES} juara.` };
  const prizes: number[] = [];
  for (let i = 0; i < d.prizes.length; i++) {
    const raw = d.prizes[i].trim();
    const n = raw === "" ? NaN : Number(raw);
    if (!Number.isSafeInteger(n) || n < 1) return { ok: false, error: `Hadiah Juara ${i + 1} harus lebih dari Rp 0.` };
    prizes.push(n);
  }
  if (prizes.length > maxTeams) return { ok: false, error: "Jumlah juara tidak boleh melebihi kuota tim." };
  const parsed = postRulesSchema.safeParse({ maxTeams, durationMinutes: minutes, prizes });
  return parsed.success ? { ok: true, rules: parsed.data } : { ok: false, error: "Aturan tidak valid." };
}

/** Apakah aturan hasil isian berbeda dari yang tersimpan (detik dibandingkan sebagai menit penuh; null = tanpa timer). */
export function rulesChanged(rules: PostRulesInput, s: StoredRules): boolean {
  if (s.maxTeams === null || s.prizes === null) return true;
  return (
    rules.maxTeams !== s.maxTeams ||
    (rules.durationMinutes === null ? null : rules.durationMinutes * 60) !== s.durationSec ||
    rules.prizes.length !== s.prizes.length ||
    rules.prizes.some((p, i) => p !== s.prizes?.[i])
  );
}

/** Pos sudah dikonfigurasi: kuota dan hadiah terisi (batas waktu opsional; kosong = tanpa timer). */
export const isConfigured = (s: StoredRules): boolean =>
  s.maxTeams !== null && s.prizes !== null && s.prizes.length > 0;

/** "3 tim · 5 menit" (atau "3 tim · tanpa timer") untuk kolom daftar; null bila belum diatur. */
export function describeRules(s: StoredRules): string | null {
  if (!isConfigured(s)) return null;
  if (s.durationSec === null) return `${s.maxTeams} tim · tanpa timer`;
  const sec = s.durationSec;
  const min = Math.floor(sec / 60);
  const rest = sec % 60;
  const dur = rest === 0 ? `${min} menit` : min === 0 ? `${rest} detik` : `${min} menit ${rest} detik`;
  return `${s.maxTeams} tim · ${dur}`;
}

/** ["Juara 1: Rp 50.000", ...] untuk daftar hadiah. */
export function describePrizes(prizes: number[] | null): string[] {
  return (prizes ?? []).map((p, i) => `Juara ${i + 1}: ${formatRupiah(p)}`);
}
