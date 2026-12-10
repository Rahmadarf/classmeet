"use client";

import { ArrowLeft, Clock } from "lucide-react";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { formatDateWib, formatTimeWib } from "@/lib/money";
import { paragraphsOf } from "@/lib/team/news-text";
import type { NewsItem } from "@/lib/team/data";

type Ctx = { open: (item: NewsItem) => void };
const NewsReaderContext = createContext<Ctx | null>(null);

/** Buka berita sebagai halaman baca (state saja; URL tidak berubah). Dipakai kartu Berita (Beranda) dan baris berita (Pasar). */
export function useNewsReader(): Ctx {
  const ctx = useContext(NewsReaderContext);
  if (!ctx) throw new Error("useNewsReader harus di dalam <NewsReaderHost>");
  return ctx;
}

/**
 * Menampung isi halaman tim. Saat sebuah berita dibuka, halaman baca menggantikan isi halaman (tanpa mengubah URL dan tanpa
 * pop-up); isi halaman TETAP terpasang (hanya disembunyikan) supaya polling, Realtime, dan pilihan aset tidak hilang.
 * "Kembali" atau Escape menutupnya dan mengembalikan posisi gulir. Isi berita SELALU teks biasa (docs/06 XSS); efek harga
 * tidak pernah tampil.
 */
export function NewsReaderHost({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // Berita yang dibuka menempel pada halaman tempat ia dibuka: pindah halaman (menu, tautan) menutupnya, karena
  // layout /team tidak dipasang ulang saat pindah antarhalaman.
  const [opened, setOpened] = useState<{ item: NewsItem; path: string } | null>(null);
  const scroll = useRef(0);
  if (opened && opened.path !== pathname) setOpened(null); // sesuaikan state saat render (pola React resmi)
  const item = opened && opened.path === pathname ? opened.item : null;
  const open = useCallback(
    (next: NewsItem) => {
      scroll.current = window.scrollY;
      setOpened({ item: next, path: pathname });
    },
    [pathname],
  );
  const restore = useRef(false);
  const close = useCallback(() => {
    restore.current = true; // hanya "Kembali"/Escape yang mengembalikan posisi gulir, bukan pindah halaman
    setOpened(null);
  }, []);

  useEffect(() => {
    if (item) window.scrollTo({ top: 0 });
    else if (restore.current) {
      restore.current = false;
      window.scrollTo({ top: scroll.current });
    }
  }, [item]);

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [item, close]);

  return (
    <NewsReaderContext.Provider value={{ open }}>
      <div hidden={item !== null}>{children}</div>
      {item ? <NewsPage item={item} onBack={close} /> : null}
    </NewsReaderContext.Provider>
  );
}

function NewsPage({ item, onBack }: { item: NewsItem; onBack: () => void }) {
  return (
    // ≥1100 px: kartu artikel mengisi tinggi layar (dikurangi padding main 4rem); hanya isinya yang menggulir.
    <div className="mx-auto flex w-full max-w-[860px] flex-col gap-3.5 pb-8 min-[1100px]:h-[calc(100dvh-4rem)] min-[1100px]:pb-0">
      <button
        type="button"
        onClick={onBack}
        autoFocus
        className="text-brand-text hover:bg-nav-active -ml-2.5 inline-flex min-h-11 w-fit shrink-0 items-center gap-2 rounded-[12px] pr-3.5 pl-2.5 text-base font-bold transition-colors"
      >
        <ArrowLeft className="size-[22px]" aria-hidden />
        Kembali
      </button>
      <article
        aria-labelledby="berita-judul-baca"
        className="border-line bg-card shadow-card flex flex-col overflow-hidden rounded-[18px] border min-[1100px]:min-h-0 min-[1100px]:flex-1"
      >
        <header className="border-line flex shrink-0 flex-col gap-2.5 border-b px-6 pt-7 pb-5 min-[1100px]:px-11 min-[1100px]:pt-[30px] min-[1100px]:pb-[22px]">
          <p className="text-brand-text text-xs font-bold tracking-[0.16em] uppercase">Berita</p>
          <h1
            id="berita-judul-baca"
            className="text-ink text-[28px] leading-[1.2] font-extrabold tracking-[-0.02em] min-[1100px]:text-[34px]"
          >
            {item.title}
          </h1>
          <p className="tnum text-ink-muted flex items-center gap-2 text-sm">
            <Clock className="size-4 shrink-0" aria-hidden />
            {formatDateWib(item.publishedAt)} · {formatTimeWib(item.publishedAt)} WIB
          </p>
        </header>
        <div className="flex min-h-0 flex-col gap-[22px] overflow-y-auto px-6 pt-6 pb-8 min-[1100px]:flex-1 min-[1100px]:px-11 min-[1100px]:pt-7 min-[1100px]:pb-9">
          {paragraphsOf(item.body).map((p, i) => (
            <p key={i} className="text-ink text-[19px] leading-[1.75] [overflow-wrap:anywhere]">
              {p}
            </p>
          ))}
        </div>
      </article>
    </div>
  );
}
