"use client";

import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { PriceChangeChip } from "@/components/ui/chip";
import { formatRupiah, percentChange } from "@/lib/money";
import { isSuspended, type MarketAsset } from "@/lib/market/data";
import { cn } from "@/lib/utils";

/**
 * `overflow-hidden` pada kartu WAJIB: tanpanya daftar yang bisa digulir di dalam kartu `sticky` ikut menambah tinggi
 * dokumen (±850 px ruang kosong di bawah halaman Pasar, sehingga halaman bisa digulir jauh melewati isinya).
 *
 * Kolom kiri Pasar: pencarian + daftar aset (Figma `Daftar aset`, 1121:709).
 * Harga = harga transaksi terakhir; chip = perubahan terhadap harga OPEN hari ini (▲/▼ + teks, bukan hanya warna).
 */
export function AssetList({
  assets,
  selectedId,
  onSelect,
  now,
  className,
}: {
  assets: MarketAsset[];
  selectedId: string;
  onSelect: (id: string) => void;
  /** Jam sekarang (ms) untuk menandai aset yang disuspensi. */
  now: number;
  className?: string;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [sector, setSector] = useState("");
  const sectorList = useMemo(
    () => [...new Set(assets.map((a) => a.sector))].sort((a, b) => a.localeCompare(b)),
    [assets],
  );
  const sectors = sectorList.length;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const bySector = sector ? assets.filter((a) => a.sector === sector) : assets;
    return q
      ? bySector.filter(
          (a) =>
            a.symbol.toLowerCase().includes(q) ||
            a.name.toLowerCase().includes(q) ||
            a.sector.toLowerCase().includes(q),
        )
      : bySector;
  }, [assets, query, sector]);

  // Aset terpilih (mis. dari tautan Portofolio) harus terlihat di dalam daftar yang bisa digulir. Hanya menggulir
  // daftar itu sendiri (bukan halaman), supaya tidak melompat di ponsel.
  useEffect(() => {
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !el) return;
    const top = el.offsetTop; // `ul` relative: offsetParent
    if (top < list.scrollTop || top + el.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = Math.max(top - list.clientHeight / 2 + el.offsetHeight / 2, 0);
    }
  }, [selectedId, shown]);

  return (
    <section
      aria-label="Daftar aset"
      className={cn(
        "border-line bg-card shadow-card flex flex-col overflow-hidden rounded-[18px] border max-[1099px]:max-h-96",
        className,
      )}
    >
      <div className="flex shrink-0 flex-col gap-2.5 px-4 pt-4 pb-3">
        <label className="relative block">
          <span className="sr-only">Cari aset</span>
          <Search
            className="text-ink-dim pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari aset…"
            autoComplete="off"
            className="border-line bg-field text-ink placeholder:text-ink-dim min-h-11 w-full rounded-[12px] border py-2.5 pr-3.5 pl-11 text-[15px]"
          />
        </label>
        <label className="block">
          <span className="sr-only">Filter sektor</span>
          <select
            value={sector}
            onChange={(e) => setSector(e.target.value)}
            className="border-line bg-card text-ink min-h-11 w-full rounded-[12px] border px-3.5 text-[15px]"
          >
            <option value="">Semua sektor ({assets.length})</option>
            {sectorList.map((s) => (
              <option key={s} value={s}>
                {s} ({assets.filter((a) => a.sector === s).length})
              </option>
            ))}
          </select>
        </label>
        <p className="text-ink-muted text-xs font-bold tracking-[0.14em] uppercase">
          {sector || query
            ? `${shown.length} dari ${assets.length} aset`
            : `${assets.length} aset · ${sectors} sektor`}
        </p>
      </div>

      <ul
        ref={listRef}
        className="border-line relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto border-t px-2.5 pt-2 pb-2.5"
      >
        {shown.length === 0 ? (
          <li className="text-ink-muted px-2 py-6 text-center text-sm">Tidak ada aset yang cocok.</li>
        ) : (
          shown.map((asset) => {
            const selected = asset.id === selectedId;
            return (
              <li key={asset.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => onSelect(asset.id)}
                  aria-current={selected || undefined}
                  title={asset.name}
                  className={cn(
                    "rounded-row flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left transition-colors",
                    selected ? "bg-nav-active" : "hover:bg-soft",
                  )}
                >
                  <span
                    aria-hidden
                    className="bg-primary text-on-primary grid size-[38px] shrink-0 place-items-center rounded-[11px] text-[13px] font-bold"
                  >
                    {asset.symbol}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-ink truncate text-[15px] leading-tight font-bold">{asset.name}</span>
                    <span className="tnum text-ink-muted text-[13px] whitespace-nowrap">
                      {formatRupiah(asset.lastPrice)}
                    </span>
                  </span>
                  {isSuspended(asset, now) ? (
                    <span className="border-accent bg-accent/12 text-accent-text w-[84px] shrink-0 rounded-full border py-1 text-center text-xs font-bold">
                      Suspensi
                    </span>
                  ) : (
                    <PriceChangeChip
                      pct={percentChange(asset.lastPrice, asset.dayOpen)}
                      className="w-[84px] shrink-0 justify-center gap-1 px-0 py-[5px] text-xs font-bold"
                    />
                  )}
                </button>
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}
