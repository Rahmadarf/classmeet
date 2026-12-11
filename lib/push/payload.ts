import { splitPostName } from "@/lib/guard/data";

/**
 * Isi push alarm timer pos (scripts/sql/pos-alarm.sql). Murni dan TANPA data pribadi: hanya label pos, jenis alarm, dan nomor pengulangan.
 * `tag` per ronde supaya pengulangan menggantikan notifikasi lama (tidak menumpuk); `url` = halaman pos guard.
 */
export type DueAlarm = {
  roundId: string;
  postId: string;
  guardId: string;
  postName: string;
  kind: "end" | "prewarn";
  /** Urutan alarm `end` (1..10); 0 untuk `prewarn`. */
  n: number;
};

export type AlarmPayload = {
  title: string;
  body: string;
  tag: string;
  url: string;
  kind: "end" | "prewarn" | "test";
  n: number;
};

export const ALARM_URL = "/guard/scan";
export const MAX_ALARMS = 10;

export function buildAlarmPayload(a: DueAlarm): AlarmPayload {
  const label = splitPostName(a.postName).label ?? "Pos";
  if (a.kind === "prewarn") {
    return { title: `Sisa 1 menit · ${label}`, body: "Siapkan penetapan juara.", tag: `pos-round-${a.roundId}`, url: ALARM_URL, kind: "prewarn", n: 0 };
  }
  return {
    title: `Waktu habis · ${label}`,
    body: a.n <= 1 ? "Tetapkan juara sekarang." : `Belum ditanggapi (${a.n}/${MAX_ALARMS}). Buka halaman pos.`,
    tag: `pos-round-${a.roundId}`,
    url: ALARM_URL,
    kind: "end",
    n: a.n,
  };
}

/** Push tes dari tombol "Tes" (tanpa ronde). */
export function buildTestPayload(): AlarmPayload {
  return { title: "Tes alarm", body: "Alarm aktif di HP ini. Waktu habis akan berbunyi seperti ini.", tag: "pos-alarm-test", url: ALARM_URL, kind: "test", n: 0 };
}

/** Topik web-push (maks. 32 karakter url-safe): pengulangan alarm ronde yang sama menggantikan pesan yang belum terkirim. */
export function pushTopic(roundId: string): string {
  return roundId.replace(/-/g, "").slice(0, 32);
}
