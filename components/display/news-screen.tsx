"use client";

import { Newspaper } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { DisplayHeader } from "@/components/display/display-header";
import { BigTitle, DisplayStage, GLASS, LIME } from "@/components/display/display-stage";
import type { NewsBoardData } from "@/lib/display/data";
import { dayKeyWib, formatDateWib, formatTimeWib } from "@/lib/money";
import { pollOptions, seedMaybe } from "@/lib/query/options";
import { newsBoardQuery } from "@/lib/query/queries";
import { firstParagraph, paragraphsOf } from "@/lib/team/news-text";
import { createClient } from "@/lib/supabase/client";
import type { NewsItem } from "@/lib/team/data";
import { cn } from "@/lib/utils";

const POLL_MS = 5_000;
/** Berita tayang dalam jendela ini diberi lencana "Baru" (sama dengan kartu Berita di halaman tim). */
const FRESH_MS = 30 * 60 * 1000;
/** Jumlah berita sebelumnya di kolom kanan. Layar tidak digulir, jadi jumlahnya tetap. */
const PREVIOUS = 5;

/**
 * Layar publik "Display berita": berita terbaru besar di kiri dan lini masa berita sebelumnya di kanan.
 * Hanya baca, tanpa interaksi. Memuat judul, isi, dan waktu tayang dari `news_feed`; efek harga TIDAK PERNAH ada
 * di sini (tabelnya memang tidak memuatnya). Isi berita selalu teks biasa (tanpa HTML): docs/06 (XSS).
 * Data diambil ulang tiap 5 dtk; jam dihitung di browser.
 */
export function NewsScreen({ initial, live = true }: { initial: NewsBoardData | null; live?: boolean }) {
  const supabase = useMemo(() => createClient(), []);
  const q = useQuery({
    ...newsBoardQuery(supabase, PREVIOUS + 1),
    ...pollOptions(POLL_MS),
    ...seedMaybe(initial),
    enabled: live,
  });
  const data: NewsBoardData | null = q.data ?? null;
  const offline = q.isError;
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => setNow(Date.now()), 0);
    const clock = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      window.clearTimeout(id);
      window.clearInterval(clock);
    };
  }, []);

  const [latest, ...previous] = data?.news ?? [];

  return (
    <DisplayStage>
      <DisplayHeader state={data?.game.state ?? null} now={now} offline={offline} />
      <BigTitle size={110} top={14}>
        BERITA
      </BigTitle>

      {data === null ? (
        <p className="absolute inset-x-0 top-[420px] text-center text-[40px] font-medium">Memuat berita…</p>
      ) : !latest ? (
        <section
          aria-label="Berita"
          className={cn("absolute flex flex-col items-center justify-center gap-5 rounded-[20px]", GLASS)}
          style={{ left: 40, top: 150, width: 1840, height: 890 }}
        >
          <span className="grid size-28 place-items-center rounded-full bg-white/15">
            <Newspaper className="size-14" aria-hidden />
          </span>
          <p className="text-[44px] font-bold">Belum ada berita</p>
          <p className="text-[26px] opacity-80">Berita akan tampil di sini begitu pasar berjalan.</p>
        </section>
      ) : (
        <div className="absolute flex gap-5" style={{ left: 40, top: 150, width: 1840, height: 890 }}>
          <Featured item={latest} now={now} />
          <Timeline items={previous.slice(0, PREVIOUS)} now={now} />
        </div>
      )}
    </DisplayStage>
  );
}

function Featured({ item, now }: { item: NewsItem; now: number | null }) {
  const age = now === null ? null : now - new Date(item.publishedAt).getTime();
  const fresh = age !== null && age <= FRESH_MS;
  return (
    <section
      aria-label="Berita terbaru"
      className={cn("flex min-w-0 flex-[1.45] flex-col gap-7 overflow-hidden rounded-[20px] p-12", GLASS)}
    >
      <div className="flex shrink-0 items-center gap-4">
        <span className="grid size-14 place-items-center rounded-full bg-white/15">
          <Newspaper className="size-7" aria-hidden />
        </span>
        <p className="text-[20px] font-semibold tracking-[0.12em] uppercase" style={{ color: LIME }}>
          Berita terbaru
        </p>
        {fresh ? (
          <span className="rounded-full bg-[#befe74] px-4 py-1 text-[18px] font-bold text-[#0b1437]">
            Baru
          </span>
        ) : null}
        <div className="flex-1" />
        <time dateTime={item.publishedAt} className="tnum text-[22px] font-semibold opacity-85">
          {timeLabel(item.publishedAt, now)} WIB
        </time>
      </div>

      <h1 className="shrink-0 text-[64px] leading-[1.12] font-bold [overflow-wrap:anywhere]">
        <span className="line-clamp-3">{item.title}</span>
      </h1>
      <div className="h-px shrink-0 bg-white/30" aria-hidden />
      <div className="flex min-h-0 flex-col gap-6 text-[29px] leading-[1.5] [overflow-wrap:anywhere] opacity-90">
        {paragraphsOf(item.body)
          .slice(0, 2)
          .map((p, i) => (
            <p key={i}>
              <span className={i === 0 ? "line-clamp-5" : "line-clamp-4"}>{p}</span>
            </p>
          ))}
      </div>
      <div className="flex-1" />
      {age !== null ? <p className="shrink-0 text-[22px] font-medium opacity-75">{agoLabel(age)}</p> : null}
    </section>
  );
}

function Timeline({ items, now }: { items: NewsItem[]; now: number | null }) {
  return (
    <section
      aria-label="Berita sebelumnya"
      className={cn("flex min-w-0 flex-1 flex-col gap-2 overflow-hidden rounded-[20px] px-8 py-7", GLASS)}
    >
      <p className="shrink-0 text-[16px] font-semibold tracking-[0.12em] uppercase" style={{ color: LIME }}>
        Sebelumnya
      </p>
      {items.length === 0 ? (
        <p className="py-6 text-[24px] font-medium opacity-85">Belum ada berita sebelumnya.</p>
      ) : (
        <ol className="relative flex min-h-0 flex-1 flex-col">
          {items.map((item) => (
            <li
              key={item.id}
              className="relative flex min-h-0 flex-1 items-start gap-5 border-t border-white/25 py-4 first:border-t-0"
            >
              <div className="flex w-[104px] shrink-0 flex-col items-start gap-1 pt-1">
                <span className="tnum text-[26px] leading-none font-bold" style={{ color: LIME }}>
                  {formatTimeWib(item.publishedAt)}
                </span>
                <span className="tnum text-[15px] opacity-75">{dateLabel(item.publishedAt, now)}</span>
              </div>
              <div className="min-w-0 flex-1 overflow-hidden">
                <p className="line-clamp-2 text-[26px] leading-tight font-bold [overflow-wrap:anywhere]">
                  {item.title}
                </p>
                <p className="mt-1.5 line-clamp-2 text-[19px] leading-snug [overflow-wrap:anywhere] opacity-85">
                  {firstParagraph(item.body)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** "10:42" untuk hari ini; "16 Nov · 10:42" untuk hari lain (WIB). */
function timeLabel(iso: string, now: number | null): string {
  const time = formatTimeWib(iso);
  return now === null || dayKeyWib(iso) === dayKeyWib(now) ? time : `${shortDate(iso)} · ${time}`;
}

const shortDate = (iso: string) => formatDateWib(iso).replace(/ \d{4}$/, "");

/** "Hari ini" atau "16 Nov" di bawah jam pada lini masa. */
function dateLabel(iso: string, now: number | null): string {
  return now === null || dayKeyWib(iso) === dayKeyWib(now) ? "Hari ini" : shortDate(iso);
}

/** "Baru saja", "5 menit lalu", "2 jam lalu"; lebih dari sehari tidak ditampilkan. */
function agoLabel(ageMs: number): string {
  const minutes = Math.floor(Math.max(0, ageMs) / 60_000);
  if (minutes < 1) return "Baru saja tayang";
  if (minutes < 60) return `Tayang ${minutes} menit lalu`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `Tayang ${hours} jam lalu` : `Tayang ${Math.floor(hours / 24)} hari lalu`;
}
