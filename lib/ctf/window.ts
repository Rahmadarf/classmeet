/**
 * Window soal di workspace /ctf: geometri dan keadaan yang murni (tanpa DOM), supaya aturan jepit, undak, dan urutan tumpukan
 * bisa diuji. Komponen (`ctf-window.tsx`, `ctf-workspace.tsx`) hanya memanggil fungsi di sini.
 */

export type Rect = { x: number; y: number; w: number; h: number };
export type Bounds = { w: number; h: number };

export const MIN_W = 320;
export const MIN_H = 220;
export const MAX_WINDOWS = 4;
export const CASCADE = 28;
export const MAP_ID = "@map";

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Jepit ukuran (min..stage) lalu posisi sehingga window tidak keluar dari stage. */
export function clampRect(r: Rect, b: Bounds, min: { w: number; h: number } = { w: MIN_W, h: MIN_H }): Rect {
  const w = clamp(Math.round(r.w), Math.min(min.w, b.w), b.w);
  const h = clamp(Math.round(r.h), Math.min(min.h, b.h), b.h);
  return { w, h, x: clamp(Math.round(r.x), 0, b.w - w), y: clamp(Math.round(r.y), 0, b.h - h) };
}

/**
 * Posisi awal window ke-`index`: di sisi kanan-atas stage (keluaran terminal bertambah ke bawah-kiri, jadi baris terbaru tetap terlihat),
 * berundak ke kiri-bawah. Ukuran ±540×420 (atau 70% stage bila lebih kecil).
 */
export function defaultRect(index: number, b: Bounds): Rect {
  const w = Math.min(540, Math.round(b.w * 0.7));
  const h = Math.min(420, Math.round(b.h * 0.7));
  const step = CASCADE * (index % 6);
  return clampRect({ x: b.w - w - 24 - step, y: 24 + step, w, h }, b);
}

export type WinKind = "challenge" | "map";
export type Win = { id: string; kind: WinKind; rect: Rect; z: number };
export type WinSet = { wins: Win[]; /** Soal aktif (sasaran flag/choose/hint); null bila tidak ada window soal terlihat. */ active: string | null; z: number };

export type WinAction =
  | { type: "open"; id: string; kind: WinKind; rect: Rect }
  | { type: "close"; id: string }
  | { type: "focus"; id: string }
  | { type: "move"; id: string; rect: Rect };

export const emptyWinSet = (): WinSet => ({ wins: [], active: null, z: 1 });

/** Window soal dengan z tertinggi, atau null. */
function topChallenge(wins: Win[]): string | null {
  let best: Win | null = null;
  for (const w of wins) if (w.kind === "challenge" && (!best || w.z > best.z)) best = w;
  return best ? best.id : null;
}

export function winReducer(s: WinSet, a: WinAction): WinSet {
  switch (a.type) {
    case "open": {
      const z = s.z + 1;
      const found = s.wins.find((w) => w.id === a.id);
      if (found) {
        const wins = s.wins.map((w) => (w.id === a.id ? { ...w, z } : w));
        return { wins, active: a.kind === "challenge" ? a.id : s.active, z };
      }
      let wins = s.wins;
      if (wins.length >= MAX_WINDOWS) {
        // Buang yang paling lama tidak disentuh (z terendah).
        const oldest = wins.reduce((m, w) => (w.z < m.z ? w : m));
        wins = wins.filter((w) => w.id !== oldest.id);
      }
      wins = [...wins, { id: a.id, kind: a.kind, rect: a.rect, z }];
      const active = a.kind === "challenge" ? a.id : s.active !== null && wins.some((w) => w.id === s.active) ? s.active : topChallenge(wins);
      return { wins, active, z };
    }
    case "close": {
      const wins = s.wins.filter((w) => w.id !== a.id);
      return { wins, active: s.active === a.id || !wins.some((w) => w.id === s.active) ? topChallenge(wins) : s.active, z: s.z };
    }
    case "focus": {
      const w = s.wins.find((x) => x.id === a.id);
      if (!w) return s;
      const z = s.z + 1;
      return { wins: s.wins.map((x) => (x.id === a.id ? { ...x, z } : x)), active: w.kind === "challenge" ? a.id : s.active, z };
    }
    case "move":
      return { ...s, wins: s.wins.map((w) => (w.id === a.id ? { ...w, rect: a.rect } : w)) };
  }
}

// ---------------------------------------------------------------- penyimpanan per soal (sessionStorage)

export const rectKey = (id: string) => `ctf-win:${id}`;

export const SHELL_KEY = "ctf-shell";
const WIN_PREFIX = "ctf-win:";

/**
 * Cakupan riwayat terminal: tim + awal putaran. Riwayat hanya dipakai lagi bila cakupannya sama, jadi transkrip dry-run,
 * tim lain di perangkat yang sama, atau putaran sebelum `admin_ctf_reset` tidak pernah tampil. Null (belum mulai atau tim
 * tak dikenal) = jangan simpan dan jangan pulihkan apa pun.
 */
export function ctfStorageScope(teamId: string | null, startedAt: string | null): string | null {
  return teamId && startedAt ? `${teamId}@${startedAt}` : null;
}

/** Kunci penyimpanan riwayat untuk satu cakupan. */
export const shellKey = (scope: string) => `${SHELL_KEY}:${scope}`;

/**
 * Hapus riwayat terminal dan posisi window CTF dari sessionStorage (Keluar, scan tim lain, belum mulai). `keep` = kunci
 * riwayat yang dipertahankan (cakupan yang sedang berlaku); riwayat cakupan lain tetap dibuang.
 */
export function clearCtfSessionStorage(storage?: Pick<Storage, "length" | "key" | "removeItem">, keep?: string): void {
  try {
    const st = storage ?? window.sessionStorage;
    const doomed: string[] = [];
    for (let i = 0; i < st.length; i++) {
      const k = st.key(i);
      if (k && k !== keep && (k === SHELL_KEY || k.startsWith(`${SHELL_KEY}:`) || (!keep && k.startsWith(WIN_PREFIX))))
        doomed.push(k);
    }
    for (const k of doomed) st.removeItem(k);
  } catch {
    // sessionStorage tidak tersedia: tidak ada yang perlu dibersihkan
  }
}

/** Baca ukuran/posisi tersimpan; null bila rusak atau bukan angka. */
export function parseRect(raw: string | null): Rect | null {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as Partial<Rect>;
    const ok = [r.x, r.y, r.w, r.h].every((n) => typeof n === "number" && Number.isFinite(n));
    return ok ? { x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number } : null;
  } catch {
    return null;
  }
}
