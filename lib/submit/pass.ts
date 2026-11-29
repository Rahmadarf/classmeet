/**
 * Izin submit: cookie kecil yang dipasang server SESUDAH tim memindai kartu QR di /submit. Izin berlaku untuk SATU lomba:
 * nilainya `<id tim>:<lomba>`. Halaman /submit/<lomba> hanya membuka form bila sesi tim DAN izin untuk lomba itu cocok; tanpa itu
 * yang tampil adalah pemindai QR, walau browser sudah punya sesi tim (mis. dari /kiosk) atau izin untuk lomba lain. Jadi pindah
 * lomba berarti scan ulang (satu cookie menyimpan satu lomba; memindai untuk lomba baru menggantikan yang lama).
 * Ini konfirmasi tim (UX), bukan batas keamanan: data tetap dijaga RPC `team_submit` (peran `team`) dan RLS.
 */
import type { ContestKey } from "@/lib/submit/view";

export const SUBMIT_PASS_COOKIE = "classmeet_submit_pass";

/** Lama izin berlaku (detik). Dihapus juga saat Keluar. */
export const SUBMIT_PASS_MAX_AGE = 6 * 60 * 60;

/** Nilai cookie untuk tim dan lomba tertentu. */
export const passValue = (teamId: string, contest: ContestKey) => `${teamId}:${contest}`;

/** Izin sah bila nilai cookie persis `<id tim>:<lomba>` untuk tim yang sedang masuk dan lomba yang dibuka. */
export function passMatches(
  cookieValue: string | undefined | null,
  teamId: string,
  contest: ContestKey,
): boolean {
  return (
    typeof cookieValue === "string" && cookieValue.length > 0 && cookieValue === passValue(teamId, contest)
  );
}
