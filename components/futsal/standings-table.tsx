import { DataTable } from "@/components/ui/data-table";
import { groupTitle, type RankedStanding, type StandingGroup } from "@/lib/futsal/standings";

/**
 * Klasemen futsal untuk admin dan PIC, satu tabel per grup (A, B). Kolom mengikuti sheet panitia: Main, Menang, Seri, Kalah, WO, Gol Masuk, Gol Kemasukan,
 * Selisih Gol, Kartu, Poin. Urutan: poin → gol masuk → kartu tersedikit → lempar koin; selisih gol hanya informasi. Kolom Kartu = nilai fair play
 * (kuning 1, merah 3; lebih kecil lebih baik), jumlah kuning/merah ditulis kecil di sebelahnya.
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
      <p className="text-ink-muted text-sm">
        Urutan: poin → gol masuk (produktivitas) → kartu tersedikit (kuning 1, merah 3) → lempar koin. Menang 3, seri 1, kalah 0, WO −1, kartu merah −1 (fase grup; kuning kedua = merah; skor tetap). Selisih gol hanya informasi.
      </p>
    </div>
  );
}

/** Ponsel: daftar ringkas (peringkat, tim + rincian, Main, GM, selisih, poin) tanpa gulir mendatar. */
function CompactStandings({ rows, caption }: { rows: RankedStanding[]; caption: string }) {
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
        {rows.map((r) => (
          <li key={r.teamId} className={`bg-field rounded-row grid items-center gap-x-1.5 px-2 py-2 tabular-nums ${cols}`}>
            <span className="text-ink-muted text-base font-bold">{r.rank}</span>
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
      <p className="text-ink-muted mt-2 px-1 text-xs">
        M menang · S seri · K kalah · WO kalah WO · GM gol masuk · Sel selisih · kotak kuning/merah = jumlah kartu.
      </p>
    </div>
  );
}

function FullTable({ rows, caption }: { rows: RankedStanding[]; caption: string }) {
  return (
    <DataTable
      caption={caption}
      head={["No", "Nama Tim", "Main", "Menang", "Seri", "Kalah", "WO", "Gol Masuk", "Gol Kemasukan", "Selisih Gol", "Kartu", "Poin"]}
      widths={[44, 0, 60, 72, 56, 64, 52, 84, 104, 84, 100, 64]}
      minWidth={900}
      align={["left", "left", "right", "right", "right", "right", "right", "right", "right", "right", "right", "right"]}
    >
      {rows.map((r) => (
        <tr key={r.teamId}>
          <td className="text-ink-muted text-base font-bold">{r.rank}</td>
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
            {r.fairPlay}
            {r.yellow + r.red > 0 ? (
              <span className="text-ink-muted ml-1 text-xs">
                ({r.yellow}K {r.red}M)
              </span>
            ) : null}
          </td>
          <td className="text-ink text-right text-base font-bold tabular-nums">{r.points}</td>
        </tr>
      ))}
    </DataTable>
  );
}
