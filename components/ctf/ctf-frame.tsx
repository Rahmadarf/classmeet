import { Brand } from "@/components/shell/brand";
import { CtfLogoutButton } from "./ctf-logout";
import { CtfTabs } from "./ctf-tabs";

/**
 * Cangkang halaman CTF tim: bilah atas dengan nama, tab, dan Keluar. `bleed` = isi mengisi seluruh layar sisanya (workspace terminal /ctf). Sengaja BUKAN AppShell /team dan tidak punya
 * menu /team (CTF tidak tampil di halaman tim). Tidak ada pewaktu diam seperti kiosk: sesi CTF berlangsung sampai Keluar.
 */
export function CtfFrame({ teamName, children, bleed = false }: { teamName: string; children: React.ReactNode; bleed?: boolean }) {
  return (
    <div className={bleed ? "flex h-dvh flex-col overflow-hidden" : "flex min-h-dvh flex-col"}>
      <header className="border-line bg-sidebar shadow-card shrink-0 border-b">
        <div className={bleed ? "flex w-full flex-wrap items-center gap-x-6 gap-y-1 px-3 py-2 lg:px-4" : "mx-auto flex w-full max-w-[1100px] flex-wrap items-center gap-x-6 gap-y-2 px-[18px] py-3 lg:px-8"}>
          <Brand subtitle="CTF" />
          <CtfTabs />
          <div className="ml-auto flex items-center gap-3">
            <span className="text-ink max-w-[200px] truncate text-base font-semibold" title={teamName}>
              {teamName}
            </span>
            <CtfLogoutButton />
          </div>
        </div>
      </header>
      {bleed ? (
        <main className="min-h-0 flex-1">{children}</main>
      ) : (
        <main className="mx-auto w-full max-w-[1100px] flex-1 px-[18px] py-6 lg:px-8 lg:py-8">{children}</main>
      )}
    </div>
  );
}
