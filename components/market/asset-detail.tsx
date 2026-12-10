"use client";

import { StockBadge } from "@/components/market/stock-badge";
import { PriceChangeChip } from "@/components/ui/chip";
import { useChangeFlash } from "@/lib/hooks/use-change-flash";
import type { Game, Holding, MarketAsset } from "@/lib/market/data";
import { formatBps, holdCap, stockLevel } from "@/lib/market/rules";
import { formatNumber, formatRupiah, formatSignedRupiah, percentChange } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * Detail aset terpilih (model toko, docs/17). Tanpa bingkai kartu sendiri: dipasang di dalam kartu utama Pasar
 * (market-board), sekolom dengan kartu Analisa Pasar.
 * Harga besar = HARGA BELI (harga tayang: acuan berita x tekanan stok).
 * Chip perubahan dan "Open" memakai harga open HARI INI (harga acuan saat hari WIB itu dimulai; `get_day_open_prices`).
 * "Acuan berita" = harga sebelum tekanan stok. Harga jual = harga beli dikurangi selisih jual.
 */
export function AssetDetail({
  asset,
  game,
  holding,
}: {
  asset: MarketAsset;
  game: Game;
  holding: Holding | undefined;
}) {
  const flash = useChangeFlash(asset.lastPrice);
  const diff = asset.lastPrice - asset.dayOpen;
  const level = stockLevel(asset.stock, asset.initStock, game.stockMidPct, game.stockLowPct);
  const cap = holdCap(asset.initStock, game.holdCapPct);
  const held = holding?.qty ?? 0;
  const pnl = holding && held > 0 ? held * asset.sellPrice - holding.costBasis : null;

  return (
    <section aria-label={`Detail ${asset.name}`} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <span
            aria-hidden
            className="bg-primary text-on-primary grid size-[52px] shrink-0 place-items-center rounded-[14px] text-lg font-bold"
          >
            {asset.symbol}
          </span>
          <div className="min-w-0">
            <h2 className="text-ink text-2xl leading-[1.1] font-extrabold break-words">{asset.name}</h2>
            <p className="text-ink-muted mt-[3px] text-sm">
              {asset.symbol} · {asset.sector}
            </p>
          </div>
        </div>
        <div className="ml-auto flex flex-col items-end gap-1.5">
          <p
            key={flash}
            className={cn(
              "money text-ink px-1 text-[32px] leading-none font-extrabold tracking-[-0.01em]",
              flash > 0 && "price-flash",
            )}
          >
            <span className="sr-only">Harga beli </span>
            {formatRupiah(asset.lastPrice)}
          </p>
          <PriceChangeChip
            pct={percentChange(asset.lastPrice, asset.dayOpen)}
            suffix={diff === 0 ? undefined : formatSignedRupiah(diff).replace(/^([+−-])Rp /, "$1")}
            className="px-3 py-1 text-[13px] font-bold"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <StockBadge level={level} className="px-3 py-[5px] text-[13px] font-bold" />
        <span className="tnum text-ink-muted text-sm">
          Sisa {formatNumber(asset.stock)} dari {formatNumber(asset.initStock)} unit
        </span>
      </div>

      <dl className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3">
        <PriceTile label="Harga beli" value={formatRupiah(asset.lastPrice)} />
        <PriceTile
          label={`Harga jual (−${formatBps(game.sellSpreadBps)})`}
          value={formatRupiah(asset.sellPrice)}
        />
      </dl>

      <dl className="border-line grid grid-cols-[repeat(auto-fit,minmax(5.75rem,1fr))] gap-x-4 gap-y-3 border-t pt-4">
        <Stat label="Open hari ini" value={formatRupiah(asset.dayOpen)} />
        <Stat label="Acuan berita" value={formatRupiah(asset.refPrice)} />
        <Stat
          label="Tekanan stok"
          value={
            asset.factorBps === 0
              ? "Netral"
              : `${asset.factorBps > 0 ? "+" : "−"}${formatBps(Math.abs(asset.factorBps))}`
          }
        />
        <Stat label="Batas pegang" value={`${formatNumber(held)} / ${formatNumber(cap)} unit`} />
      </dl>

      <div className="bg-field rounded-row flex flex-col gap-[3px] px-[18px] py-3.5">
        {holding && held > 0 ? (
          <>
            <p className="tnum text-ink-muted text-[13px]">
              Dimiliki · {formatNumber(held)} unit · rata-rata {formatRupiah(holding.avgCost)}
            </p>
            {pnl === null ? null : (
              <p
                className={cn(
                  "money text-lg font-extrabold",
                  pnl > 0 ? "text-cyan-text" : pnl < 0 ? "text-bad-text" : "text-ink-muted",
                )}
              >
                {pnl > 0 ? "▲ " : pnl < 0 ? "▼ " : ""}
                {formatSignedRupiah(pnl)} bila dijual
              </p>
            )}
          </>
        ) : (
          <>
            <p className="text-ink-muted text-[13px]">Dimiliki</p>
            <p className="text-ink text-base font-bold">Belum punya unit {asset.name}</p>
          </>
        )}
      </div>
    </section>
  );
}

/** Dua harga utama (beli, jual): ubin besar. */
function PriceTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-field rounded-row flex min-w-0 flex-col gap-1 px-[18px] py-3.5">
      <dt className="text-ink-muted text-[13px]">{label}</dt>
      <dd className="tnum text-ink text-[22px] leading-tight font-extrabold break-words">{value}</dd>
    </div>
  );
}

/** Angka pendukung: satu baris di bawah garis, tanpa kotak. */
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-[3px]">
      <dt className="text-ink-muted text-[13px]">{label}</dt>
      <dd className="tnum text-ink text-[15px] font-semibold break-words">{value}</dd>
    </div>
  );
}
