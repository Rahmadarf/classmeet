"use client";

import { ChevronRight, Newspaper } from "lucide-react";
import { EmptyState } from "@/components/states";
import { Card } from "@/components/ui/card";
import { useNewsReader } from "@/components/team/news-reader";
import { firstParagraph } from "@/lib/team/news-text";
import { dayKeyWib, formatDateWib, formatTimeWib } from "@/lib/money";
import type { NewsItem } from "@/lib/team/data";

/** Berita terbaru ditandai "Baru" bila tayang dalam jendela ini (selebihnya jadi berita biasa). */
const FRESH_MS = 30 * 60 * 1000;

/**
 * Kartu Berita di bawah kartu hero (docs/07 §3.0; desain `Beranda`). Mengisi sisa tinggi layar dan HANYA daftar
 * beritanya yang menggulir (di bawah 1100 px kartu setinggi isinya, daftar dibatasi 520 px).
 * Semua berita yang sudah tayang, terbaru di atas; judul, dua baris isi, waktu WIB. Ketuk baris membuka isi
 * penuh. Isi berita SELALU teks biasa (tanpa HTML): lihat docs/06 (XSS lewat isi berita).
 * Efek harga TIDAK PERNAH tampil di sini (tabel `news_feed` memang tidak memuatnya).
 */
export function NewsCard({ items, now }: { items: NewsItem[]; now: number | null }) {
  const { open: openNews } = useNewsReader();

  return (
    <Card
      aria-labelledby="berita-judul"
      className="flex flex-col overflow-hidden rounded-[18px] p-0 min-[1100px]:min-h-0 min-[1100px]:flex-1"
    >
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-x-3 gap-y-1 px-7 pt-[18px] pb-3.5">
        <div className="min-w-0">
          <p className="text-brand-text text-xs font-bold tracking-[0.16em] uppercase">Tetap terhubung</p>
          <h2 id="berita-judul" className="text-ink mt-[3px] text-2xl leading-[1.1] font-extrabold">
            Berita
          </h2>
        </div>
        {items.length > 0 ? (
          <p className="text-ink-muted text-[13px]">
            {items.length} berita<span className="hidden sm:inline"> · gulir untuk melihat lainnya</span>
          </p>
        ) : null}
      </div>

      {items.length === 0 ? (
        <div className="border-line border-t">
          <EmptyState
            icon={<Newspaper />}
            title="Belum ada berita"
            description="Berita akan muncul di sini begitu pasar berjalan."
          />
        </div>
      ) : (
        <ul className="border-line min-h-0 flex-1 overflow-y-auto border-t px-3.5 pb-3.5 max-[1099px]:max-h-[520px]">
          {items.map((item, index) => {
            const fresh =
              index === 0 && now !== null && now - new Date(item.publishedAt).getTime() <= FRESH_MS;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => openNews(item)}
                  className="hover:bg-soft border-line flex w-full items-start gap-4 rounded-[12px] border-b px-3.5 py-4 text-left transition-colors"
                >
                  <span
                    aria-hidden
                    className="bg-nav-active text-primary grid size-[52px] shrink-0 place-items-center rounded-[14px]"
                  >
                    <Newspaper className="size-[26px]" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="text-ink line-clamp-2 text-[17px] leading-snug font-bold">
                      {item.title}
                    </span>
                    <span className="text-ink-muted line-clamp-2 text-sm leading-normal">
                      {firstParagraph(item.body)}
                    </span>
                    <time dateTime={item.publishedAt} className="tnum text-ink-muted text-[13px]">
                      {timeLabel(item.publishedAt, now)}
                    </time>
                  </span>
                  <span className="flex shrink-0 items-center gap-3.5 self-center">
                    {fresh ? (
                      <span className="bg-cyan text-ink-on-accent rounded-full px-3 py-[3px] text-xs font-bold">
                        Baru
                      </span>
                    ) : null}
                    <ChevronRight className="text-ink-muted size-[22px]" aria-hidden />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** "10:42" untuk hari ini; "16 Nov · 10:42" untuk hari lain (WIB). */
function timeLabel(iso: string, now: number | null): string {
  const time = formatTimeWib(iso);
  return now === null || dayKeyWib(iso) === dayKeyWib(now)
    ? time
    : `${formatDateWib(iso).replace(/ \d{4}$/, "")} · ${time}`;
}
