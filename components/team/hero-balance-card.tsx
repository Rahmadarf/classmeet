"use client";

import { Eye, EyeOff, Info } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { formatRupiah } from "@/lib/money";
import type { Summary } from "@/lib/team/data";

const MASK = "Rp ••••••";

/**
 * Kartu hero Beranda (docs/07 §2.1; DESIGN.md §6 HeroBalanceCard; desain `Beranda`).
 * TIGA angka: Total (= saldo + nilai aset, termasuk saldo tertahan di order), Saldo saat ini, Nilai aset.
 * Total besar di kiri; Saldo dan Nilai aset jadi dua kotak kaca di kanan. Nilai aset memakai HARGA PERINGKAT
 * (VWAP 10 menit), bukan harga terakhir di halaman Pasar; ikon info (bukan tombol) menampilkan tooltip saat
 * disorot/difokus atau diketuk di layar sentuh. Tombol mata menyembunyikan semua angka.
 * Tidak ada tombol lain (tanpa "Ke Pasar").
 */
export function HeroBalanceCard({
  summary,
  unavailable = false,
}: {
  summary: Summary | null;
  unavailable?: boolean;
}) {
  const [hidden, setHidden] = useState(false);
  const [tipOpen, setTipOpen] = useState(false);
  const tipTrigger = useRef<HTMLSpanElement>(null);

  // Layar sentuh tidak punya hover: ketukan di mana pun di luar ikon menutup tooltip.
  useEffect(() => {
    if (!tipOpen) return;
    const close = (event: PointerEvent) => {
      if (!tipTrigger.current?.contains(event.target as Node)) setTipOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [tipOpen]);

  const show = (value: number | undefined) => (summary && value !== undefined ? formatRupiah(value) : "Rp –");
  const text = (value: number | undefined) => (hidden ? MASK : show(value));

  return (
    <TooltipProvider delayDuration={150}>
      <section
        aria-label="Ringkasan uang tim"
        className="text-on-primary shadow-hero flex shrink-0 flex-col gap-2.5 rounded-[20px] px-8 pt-5 pb-[26px]"
        style={{ backgroundImage: "var(--hero)" }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-bold tracking-[0.16em] uppercase">Total</h2>
          <button
            type="button"
            onClick={() => setHidden((h) => !h)}
            aria-pressed={hidden}
            aria-label={hidden ? "Tampilkan angka" : "Sembunyikan angka"}
            className="grid size-11 place-items-center rounded-[12px] bg-white/[.18] transition-colors hover:bg-white/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            {hidden ? <EyeOff className="size-6" aria-hidden /> : <Eye className="size-6" aria-hidden />}
          </button>
        </div>

        <div className="flex flex-wrap items-end gap-x-8 gap-y-5">
          <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-2">
            <p className="money text-[40px] leading-none font-extrabold tracking-[-0.02em] min-[1100px]:text-[52px]">
              {text(summary?.netWorth)}
            </p>
            <p className="text-[13px] text-white/85">Saldo + nilai aset</p>
            {unavailable ? (
              <p role="status" className="text-sm font-medium">
                Data belum bisa dimuat, mencoba lagi…
              </p>
            ) : null}
          </div>

          <div className="flex max-w-[520px] flex-[1_1_360px] flex-wrap gap-3">
            <Tile label="Saldo" value={text(summary?.cash)} />
            <Tile
              label="Nilai aset"
              value={text(summary?.holdingsValue)}
              action={
                <Tooltip open={tipOpen} onOpenChange={setTipOpen}>
                  <TooltipTrigger asChild>
                    <span
                      ref={tipTrigger}
                      tabIndex={0}
                      role="img"
                      aria-label="Apa itu harga peringkat?"
                      onClick={() => setTipOpen(true)}
                      className="relative grid size-7 cursor-help place-items-center rounded-full text-white/85 before:absolute before:-inset-2 before:content-[''] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                    >
                      <Info className="size-[18px]" aria-hidden />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" align="end" sideOffset={10} className="w-[320px]">
                    <p className="text-ink mb-1.5 text-[13px] font-semibold">Harga peringkat</p>
                    <p>
                      Nilai aset dihitung dari rata-rata harga transaksi 10 menit terakhir, bukan harga
                      terakhir. Peringkat memakai angka ini, jadi satu transaksi kecil tidak langsung
                      menggeser nilai.
                    </p>
                  </TooltipContent>
                </Tooltip>
              }
            />
          </div>
        </div>
      </section>
    </TooltipProvider>
  );
}

/** Kotak kaca di kanan kartu: label kecil (dan aksi opsional) di atas, angka di bawah. */
function Tile({ label, value, action }: { label: string; value: string; action?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-[1_1_160px] flex-col gap-2 rounded-[14px] border border-white/[.22] bg-white/[.14] px-[18px] py-3.5">
      <div className="flex min-h-7 items-center justify-between">
        <p className="text-xs font-bold tracking-[0.16em] text-white/85 uppercase">{label}</p>
        {action}
      </div>
      <p className="money text-[22px] font-extrabold whitespace-nowrap">{value}</p>
    </div>
  );
}
