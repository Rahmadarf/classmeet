import Link from "next/link";
import { Brand } from "@/components/shell/brand";
import { Card } from "@/components/ui/card";
import { CtfLogoutButton } from "./ctf-logout";

/** Sudah masuk sebagai peran lain (admin/penjaga/PIC/tampilan): CTF peserta hanya untuk akun tim. */
export function CtfNotTeam({ homeHref }: { homeHref: string }) {
  return (
    <main className="bg-page flex min-h-dvh flex-col items-center justify-center gap-6 px-5 py-8">
      <Brand subtitle="CTF" />
      <Card className="flex w-full max-w-[460px] flex-col gap-4">
        <h1 className="text-ink text-2xl font-semibold">Halaman ini untuk akun tim</h1>
        <p className="text-ink-muted text-lg">
          Peramban ini sedang masuk sebagai peran lain. Keluar dulu bila ingin memindai QR tim, atau kembali ke beranda
          perananmu.
        </p>
        <div className="flex flex-wrap gap-3">
          <CtfLogoutButton label="Keluar, lalu scan QR tim" variant="soft" />
          <Link href={homeHref} className="text-brand-text inline-flex min-h-11 items-center text-base font-semibold underline underline-offset-4">
            Ke beranda
          </Link>
        </div>
      </Card>
    </main>
  );
}
