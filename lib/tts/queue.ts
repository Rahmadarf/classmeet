/**
 * Antrean pengumuman berita untuk halaman suara (`use-news-voice.ts`). Murni dan diuji.
 *  - Satu berita hanya diantre sekali (id sama diabaikan).
 *  - Berita yang sudah basi (terbit lebih dari `STALE_MS` lalu, mis. karena audio terkunci atau antrean panjang) dibuang, kecuali `forced` (tombol "Tes suara").
 */
export type Announcement = {
  id: string;
  title: string;
  body: string;
  publishedAt: string;
  /** Dari tombol "Tes suara": tidak dibuang karena basi. */
  forced?: boolean;
};

export const STALE_MS = 3 * 60_000;
/** Antrean terlalu panjang = pembaca tertinggal; yang paling lama dibuang. */
export const MAX_QUEUE = 5;

export function enqueue(queue: Announcement[], item: Announcement): Announcement[] {
  if (queue.some((q) => q.id === item.id)) return queue;
  const next = [...queue, item];
  return next.length > MAX_QUEUE ? next.slice(next.length - MAX_QUEUE) : next;
}

/** Ambil pengumuman berikutnya yang belum basi. `rest` = sisa antrean (yang basi sudah dibuang). */
export function takeNext(
  queue: Announcement[],
  now: number,
): { item: Announcement; rest: Announcement[] } | null {
  const fresh = queue.filter((q) => q.forced || now - Date.parse(q.publishedAt) <= STALE_MS);
  const [item, ...rest] = fresh;
  return item ? { item, rest } : null;
}

/** Berita pada `items` yang id-nya belum ada di `seen`, dari yang paling lama (dibacakan berurutan). */
export function unseen<T extends { id: string }>(items: T[], seen: ReadonlySet<string>): T[] {
  return items.filter((i) => !seen.has(i.id)).reverse();
}
