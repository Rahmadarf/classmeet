import { Brand } from "@/components/shell/brand";
import { SubmitLogoutButton } from "@/components/submit/submit-logout";

/**
 * Cangkang halaman submit tim: bilah atas dengan nama tim dan Keluar (tanpa tab lomba: pindah lomba berarti Keluar lalu scan ulang). Sengaja BUKAN AppShell /team dan tidak
 * memuat menu /team. Tidak ada pewaktu diam seperti kiosk: sesi submit berlangsung sampai Keluar.
 */
export function SubmitFrame({ teamName, children }: { teamName: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-line bg-sidebar shadow-card shrink-0 border-b">
        <div className="mx-auto flex w-full max-w-[1100px] flex-wrap items-center gap-x-6 gap-y-2 px-[18px] py-3 lg:px-8">
          <Brand subtitle="Submit" />
          <div className="ml-auto flex items-center gap-3">
            <span className="text-ink max-w-[200px] truncate text-base font-semibold" title={teamName}>
              {teamName}
            </span>
            <SubmitLogoutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1100px] flex-1 px-[18px] py-6 lg:px-8 lg:py-8">{children}</main>
    </div>
  );
}
