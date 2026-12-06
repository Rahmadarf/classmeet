import { cn } from "@/lib/utils";

/**
 * Penanda kartu berupa persegi panjang kecil berwarna (kuning dan merah) diikuti jumlahnya, tanpa singkatan huruf. Ukuran mengikuti ukuran huruf sekitar (em),
 * jadi dipakai sama di tabel admin, kartu pertandingan, dan layar publik. Hanya kartu yang ada (> 0) yang ditampilkan; tanpa kartu menampilkan "–".
 * Warna bukan satu-satunya penanda: ada label untuk pembaca layar.
 */
export function CardTally({ yellow, red, className }: { yellow: number; red: number; className?: string }) {
  if (yellow <= 0 && red <= 0) {
    return (
      <span className={cn("text-ink-muted", className)} aria-label="Tidak ada kartu">
        –
      </span>
    );
  }
  return (
    <span className={cn("inline-flex items-center gap-[0.6em] align-middle", className)}>
      {yellow > 0 ? <Tally kind="yellow" n={yellow} /> : null}
      {red > 0 ? <Tally kind="red" n={red} /> : null}
    </span>
  );
}

function Tally({ kind, n }: { kind: "yellow" | "red"; n: number }) {
  return (
    <span
      className="inline-flex items-center gap-[0.3em]"
      aria-label={`${n} kartu ${kind === "red" ? "merah" : "kuning"}`}
    >
      <span
        aria-hidden
        className={cn(
          "inline-block h-[1.1em] w-[0.78em] shrink-0 rounded-[0.14em]",
          kind === "red" ? "bg-bad" : "bg-accent",
        )}
      />
      <span aria-hidden>{n}</span>
    </span>
  );
}
