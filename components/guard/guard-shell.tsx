"use client";

import { CalendarDays, History, Menu, ScanLine, Trophy } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { AdminSignOut } from "@/components/admin/admin-sign-out";
import { AccountCard } from "@/components/shell/app-shell";
import { Brand } from "@/components/shell/brand";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/**
 * Cangkang penjaga (ponsel; docs/07 §0.1; halaman Remember Card memakai lebar laptop, dua kolom): bilah atas tetap dengan tombol menu (☰) di kiri + logo, dan laci dari kiri
 * berisi menu ("Pindai"/"Pos", dan "Riwayat" untuk penjaga) serta kartu akun dengan tombol Keluar. Target sentuh ≥ 44 px.
 */
export function GuardShell({
  name,
  postLabel,
  subtitle = "Penjaga",
  scanHref = "/guard/scan",
  scanLabel = "Pindai",
  futsalHref,
  jadwalHref,
  riwayatHref,
  children,
}: {
  name: string;
  /** Mis. "Pos 3" atau "Lomba 2"; ditampilkan sebagai peran di kartu akun. */
  postLabel: string;
  /** Subjudul merek; PIC lomba memakai "PIC Lomba". */
  subtitle?: string;
  /** Tujuan menu "Pindai" (halaman pindai peran ini). */
  scanHref?: string;
  /** Teks menu utama; pos Remember Card memakai "Remember Card". */
  scanLabel?: string;
  /** Tautan menu Futsal (hanya PIC lomba: /pic/futsal). */
  futsalHref?: string;
  /** Tautan menu Jadwal futsal (hanya PIC lomba: /pic/futsal/jadwal; menambah dan menghapus jadwal). */
  jadwalHref?: string;
  /** Tautan menu Riwayat (/guard/riwayat atau /pic/riwayat; daftar hadiah yang sudah diberikan ke tiap tim). */
  riwayatHref?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Pos judi dipegang dengan laptop (webcam + keyboard): isi dilebarkan untuk dua kolom. Halaman penjaga lain tetap selebar ponsel.
  const pathname = usePathname();
  const wide = pathname.startsWith("/guard/remember-card");
  const onJadwal = jadwalHref !== undefined && pathname.startsWith(jadwalHref);
  // /pic/futsal/jadwal berada di bawah /pic/futsal: menu Futsal aktif hanya bila bukan halaman Jadwal.
  const onFutsal = futsalHref !== undefined && pathname.startsWith(futsalHref) && !onJadwal;
  const onRiwayat = riwayatHref !== undefined && pathname.startsWith(riwayatHref);
  const onScan = !onFutsal && !onJadwal && !onRiwayat;
  return (
    <div className="bg-page flex min-h-dvh flex-col">
      <header className="border-line bg-sidebar shadow-card sticky top-0 z-30 flex items-center gap-3 border-b px-5 py-3.5">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Buka menu"
          className="rounded-control bg-nav-active text-brand-text hover:bg-tint grid size-11 shrink-0 place-items-center"
        >
          <Menu className="size-5" aria-hidden />
        </button>
        <Brand subtitle={subtitle} />
      </header>

      <main
        className={cn(
          "mx-auto flex w-full flex-1 flex-col px-5 py-5",
          wide ? "max-w-[1560px]" : "max-w-[520px]",
        )}
      >
        {children}
      </main>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left">
          <SheetTitle className="sr-only">Menu {subtitle.toLowerCase()}</SheetTitle>
          <SheetDescription className="sr-only">Navigasi dan keluar dari akun.</SheetDescription>
          <Brand subtitle={subtitle} />
          <nav aria-label="Navigasi" className="flex-1">
            <Link
              href={scanHref}
              aria-current={onScan ? "page" : undefined}
              onClick={() => setOpen(false)}
              className={cn(
                "rounded-row flex min-h-12 items-center gap-3 px-4 text-lg font-semibold",
                onScan ? "bg-nav-active text-brand-text" : "text-ink-muted hover:bg-tint",
              )}
            >
              <ScanLine className="size-5" aria-hidden />
              {scanLabel}
            </Link>
            {futsalHref ? (
              <Link
                href={futsalHref}
                aria-current={onFutsal ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={cn(
                  "rounded-row mt-1 flex min-h-12 items-center gap-3 px-4 text-lg font-semibold",
                  onFutsal ? "bg-nav-active text-brand-text" : "text-ink-muted hover:bg-tint",
                )}
              >
                <Trophy className="size-5" aria-hidden />
                Futsal
              </Link>
            ) : null}
            {jadwalHref ? (
              <Link
                href={jadwalHref}
                aria-current={onJadwal ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={cn(
                  "rounded-row mt-1 flex min-h-12 items-center gap-3 px-4 text-lg font-semibold",
                  onJadwal ? "bg-nav-active text-brand-text" : "text-ink-muted hover:bg-tint",
                )}
              >
                <CalendarDays className="size-5" aria-hidden />
                Jadwal
              </Link>
            ) : null}
            {riwayatHref ? (
              <Link
                href={riwayatHref}
                aria-current={onRiwayat ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={cn(
                  "rounded-row mt-1 flex min-h-12 items-center gap-3 px-4 text-lg font-semibold",
                  onRiwayat ? "bg-nav-active text-brand-text" : "text-ink-muted hover:bg-tint",
                )}
              >
                <History className="size-5" aria-hidden />
                Riwayat
              </Link>
            ) : null}
          </nav>
          <AccountCard name={name} roleLabel={postLabel}>
            <AdminSignOut />
          </AccountCard>
        </SheetContent>
      </Sheet>
    </div>
  );
}
