"use client";

import { ChevronRight, Newspaper } from "lucide-react";
import { useNewsReader } from "@/components/team/news-reader";
import type { NewsItem } from "@/lib/team/data";

/**
 * Berita terbaru satu baris (Figma `Berita terbaru`, 1082:220). Ketuk membuka isi penuh. Efek harga
 * tidak pernah tampil (tabel `news_feed` memang tidak memuatnya).
 */
export function NewsStrip({ latest }: { latest: NewsItem | null }) {
  const { open } = useNewsReader();
  const body = (
    <>
      <Newspaper className="text-accent-text size-[22px] shrink-0" aria-hidden />
      <span className="text-brand-text hidden shrink-0 text-xs font-bold tracking-[0.14em] uppercase sm:inline">
        Berita terbaru
      </span>
      <span className="text-ink min-w-0 flex-1 text-base leading-snug font-bold line-clamp-2">
        {latest ? latest.title : "Belum ada berita"}
      </span>
    </>
  );

  return (
    <>
      {latest ? (
        <button
          type="button"
          onClick={() => open(latest)}
          className="rounded-row border-line bg-card shadow-card hover:bg-soft flex min-h-14 w-full items-center gap-3.5 border px-5 py-2.5 text-left transition-colors"
        >
          {body}
          <ChevronRight className="text-ink-muted size-[22px] shrink-0" aria-hidden />
        </button>
      ) : (
        <div className="rounded-row border-line bg-card shadow-card flex min-h-14 w-full items-center gap-3.5 border px-5 py-2.5">
          {body}
        </div>
      )}
    </>
  );
}
