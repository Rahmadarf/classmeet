import { Megaphone } from "lucide-react";
import { formatTimeWib } from "@/lib/money";
import type { Announcement } from "@/lib/ctf/view";

/**
 * Bilah pengumuman di dasar workspace /ctf: SELALU tampil (chip redup "Belum ada pengumuman" bila kosong) dan menampilkan
 * pengumuman panitia TERBARU begitu datang (polling data beranda), tanpa perlu mengetik `motd`. Terminal berhenti di atas bilah ini.
 */
export function CtfAnnouncementBar({ latest }: { latest: Announcement | null }) {
  return (
    <div className="border-line bg-sidebar shrink-0 border-t px-3 py-2 lg:px-4">
      <div
        role="status"
        aria-live="polite"
        aria-label="Pengumuman panitia"
        className="max-h-28 overflow-y-auto"
      >
        {latest ? (
          // key = id: pengumuman baru memutar ulang animasi masuk (mati bila reduced-motion).
          <p
            key={latest.id}
            className="ctf-pop border-accent-text/50 bg-accent/20 rounded-control inline-flex max-w-full items-start gap-2 border px-3 py-1.5 text-sm"
          >
            <Megaphone className="text-accent-text mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="text-ink min-w-0 break-words whitespace-pre-wrap">
              <span className="text-accent-text font-semibold">Pengumuman</span>
              <span className="text-ink-muted tnum font-mono"> {formatTimeWib(latest.createdAt)} WIB</span>
              {" · "}
              {latest.body}
            </span>
          </p>
        ) : (
          <p className="border-line bg-card text-ink-muted rounded-control inline-flex items-center gap-2 border px-3 py-1.5 text-sm">
            <Megaphone className="size-4 shrink-0" aria-hidden />
            Belum ada pengumuman
          </p>
        )}
      </div>
    </div>
  );
}
