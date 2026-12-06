import { DataTable } from "@/components/ui/data-table";
import {
  groupTitle,
  qualifiers,
  type Qualifier,
  type RankedStanding,
  type StandingGroup,
} from "@/lib/futsal/standings";
import { cn } from "@/lib/utils";
import { CardTally } from "@/components/futsal/card-tally";

/** Penanda lolos semifinal seperti di sheet: posisi 1 oranye, posisi 2 hijau (teks "lolos" untuk pembaca layar dan non-warna). */
function RankCell({ rank, q, className }: { rank: number; q: Qualifier; className?: string }) {
  return (
    <span
      className={cn(
        "inline-grid size-7 place-items-center rounded-md text-base font-bold",
        q === "first"
          ? "bg-accent/30 text-accent-text"
          : q === "second"
            ? "bg-ok/25 text-ok-text"
            : "text-ink-muted",
        className,
      )}
    >
      {rank}
      {q ? <span className="sr-only"> lolos semifinal</span> : null}
    </span>
  );
}

/**
 * Klasemen futsal untuk admin dan PIC, satu tabel per grup (A, B). Kolom mengikuti sheet panitia: Main, Menang, Seri, Kalah, WO, Gol Masuk, Gol Kemasukan,
 * Selisih Gol, Kartu, Poin. Urutan: poin → selisih gol → kartu tersedikit → lempar koin. Kolom Kartu = nilai fair play
 * (jumlah kartu: kuning dan merah masing-masing 1; lebih sedikit lebih baik), jumlah kuning/merah ditulis kecil di sebelahnya.
 */
export function StandingsTable({ groups }: { groups: StandingGroup[] }) {
  const filled = groups.filter((g) => g.rows.length > 0);
  if (filled.length === 0) {
    return <p className="text-ink-muted text-base">Klasemen terisi setelah ada pertandingan.</p>;
  }
  return (
    <div className="flex flex-col gap-6">
      {filled.map((g) => (
        <section key={g.grp ?? "-"} aria-label={groupTitle(g.grp)} className="flex flex-col gap-2">
          <h3 className="text-ink text-lg font-bold">{groupTitle(g.grp)}</h3>
          <CompactStandings rows={g.rows} caption={groupTitle(g.grp)} />
          <div className="hidden sm:block">
            <FullTable rows={g.rows} caption={groupTitle(g.grp)} />
          </div>
        </section>
      ))}
    </div>
  );
}

/** Ponsel: daftar ringkas (peringkat, tim + rincian, Main, GM, selisih, poin) tanpa gulir mendatar. */
function CompactStandings({ rows, caption }: { rows: RankedStanding[]; caption: string }) {
  const qs = qualifiers(rows);
  const cols = "grid-cols-[24px_minmax(0,1fr)_34px_34px_40px_40px]";
  return (
    <div className="sm:hidden">
      <div
        aria-hidden
        className={`text-ink-muted mb-1 grid items-end gap-x-1.5 px-2 text-[11px] font-semibold tracking-[0.06em] uppercase ${cols}`}
      >
        <span>#</span>
        <span>Tim</span>
        <span className="text-right">Main</span>
        <span className="text-right">GM</span>
        <span className="text-right">Sel</span>
        <span className="text-right">Poin</span>
      </div>
      <ol aria-label={caption} className="flex flex-col gap-1.5">
        {rows.map((r, i) => (
          <li
            key={r.teamId}
            className={`bg-field rounded-row grid items-center gap-x-1.5 px-2 py-2 tabular-nums ${cols}`}
          >
            <RankCell rank={r.rank} q={qs[i]} />
            <div className="min-w-0">
              <p className="text-ink text-base leading-tight font-semibold break-words">{r.name}</p>
              <p className="text-ink-muted flex flex-wrap items-center gap-x-2 text-xs">
                <span>
                  M{r.won} S{r.drawn} K{r.lost}
                  {r.wo > 0 ? ` WO${r.wo}` : ""}
                </span>
                {r.yellow > 0 ? (
                  <span className="inline-flex items-center gap-1" aria-label={`${r.yellow} kartu kuning`}>
                    <span aria-hidden className="bg-accent inline-block h-3 w-2 rounded-[2px]" />
                    {r.yellow}
                  </span>
                ) : null}
                {r.red > 0 ? (
                  <span className="inline-flex items-center gap-1" aria-label={`${r.red} kartu merah`}>
                    <span aria-hidden className="bg-bad inline-block h-3 w-2 rounded-[2px]" />
                    {r.red}
                  </span>
                ) : null}
              </p>
            </div>
            <span className="text-right text-sm">{r.played}</span>
            <span className="text-ink text-right text-sm font-semibold">{r.gf}</span>
            <span className="text-right text-sm">{r.gd > 0 ? `+${r.gd}` : r.gd}</span>
            <span className="text-ink text-right text-lg font-bold">{r.points}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function FullTable({ rows, caption }: { rows: RankedStanding[]; caption: string }) {
  const qs = qualifiers(rows);
  return (
    <DataTable
      caption={caption}
      head={[
        "No",
        "Nama Tim",
        "Main",
        "Menang",
        "Seri",
        "Kalah",
        "WO",
        "Gol Masuk",
        "Gol Kemasukan",
        "Selisih Gol",
        "Kartu",
        "Poin",
      ]}
      widths={[44, 0, 60, 72, 56, 64, 52, 84, 104, 84, 100, 64]}
      minWidth={900}
      align={[
        "left",
        "left",
        "right",
        "right",
        "right",
        "right",
        "right",
        "right",
        "right",
        "right",
        "right",
        "right",
      ]}
    >
      {rows.map((r, i) => (
        <tr key={r.teamId}>
          <td>
            <RankCell rank={r.rank} q={qs[i]} />
          </td>
          <td className="text-ink text-base font-semibold break-words">{r.name}</td>
          <td className="text-right tabular-nums">{r.played}</td>
          <td className="text-right tabular-nums">{r.won}</td>
          <td className="text-right tabular-nums">{r.drawn}</td>
          <td className="text-right tabular-nums">{r.lost}</td>
          <td className="text-right tabular-nums">{r.wo}</td>
          <td className="text-ink text-right font-semibold tabular-nums">{r.gf}</td>
          <td className="text-right tabular-nums">{r.ga}</td>
          <td className="text-right tabular-nums">{r.gd > 0 ? `+${r.gd}` : r.gd}</td>
          <td className="text-right tabular-nums">
            {/* Jumlah kartu di atas, rincian per warna di bawahnya */}
            <div className="flex flex-col items-end gap-0.5 leading-tight">
              <span>{r.fairPlay}</span>
              {r.yellow + r.red > 0 ? (
                <CardTally yellow={r.yellow} red={r.red} className="text-ink-muted text-xs" />
              ) : null}
            </div>
          </td>
          <td className="text-ink text-right text-base font-bold tabular-nums">{r.points}</td>
        </tr>
      ))}
    </DataTable>
  );
}
