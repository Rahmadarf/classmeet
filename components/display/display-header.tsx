import { DOWN, GLASS, LIME, LogoPill } from "@/components/display/display-stage";
import { formatTimeWib } from "@/lib/money";
import type { Game } from "@/lib/market/data";
import { cn } from "@/lib/utils";

const STATE_PILL: Record<Game["state"], { text: string; tone: "ok" | "warn" }> = {
  open: { text: "PASAR BUKA", tone: "ok" },
  paused: { text: "PASAR DIJEDA", tone: "warn" },
  setup: { text: "PASAR BELUM DIBUKA", tone: "warn" },
  finished: { text: "PERMAINAN SELESAI", tone: "warn" },
};

/**
 * Bilah atas layar publik 1920×1080 bergaya futsal (dipakai Display pasar dan Display berita): lambang di kapsul putih kiri atas, lalu di kanan atas
 * peringatan terputus, status pasar (titik + teks di kapsul kaca, bukan hanya warna), dan jam WIB (kosong sampai terukur di browser).
 * Judul besar layar dipasang oleh pemanggil (`BigTitle`).
 */
export function DisplayHeader({
  state,
  now,
  offline,
}: {
  state: Game["state"] | null;
  now: number | null;
  offline: boolean;
}) {
  const pill = state ? STATE_PILL[state] : null;
  return (
    <>
      <LogoPill />
      <div className="absolute flex items-center gap-5" style={{ right: 40, top: 36 }}>
        {offline ? (
          <span role="status" className="text-[18px] font-semibold" style={{ color: DOWN }}>
            Terputus, mencoba menyambung kembali…
          </span>
        ) : null}
        {pill ? (
          <span
            className={cn(
              "inline-flex items-center gap-[10px] rounded-full px-5 py-2 text-[20px] font-semibold tracking-[0.06em]",
              GLASS,
            )}
          >
            <span
              aria-hidden
              className="size-3 rounded-full"
              style={{ backgroundColor: pill.tone === "ok" ? LIME : "#fa9f1f" }}
            />
            {pill.text}
          </span>
        ) : null}
        <p className="tnum text-[40px] leading-none font-bold">{now ? formatTimeWib(now) : ""}</p>
      </div>
    </>
  );
}
