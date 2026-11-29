"use client";

import { Download } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { fetchAdminCtfResults, type AdminCtfResultsPage } from "@/lib/ctf/data";
import { downloadText } from "@/lib/admin/download";
import {
  DETAIL_FILENAME,
  detailCsv,
  LEADERBOARD_FILENAME,
  leaderboardCsv,
  STATE_LABEL,
} from "@/lib/ctf/view";
import { formatDateWib, formatTimeSecondsWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";

const POLL_MS = 10_000;

/** Hasil akhir: peringkat dengan aturan seri, rincian solve per tim, koreksi skor, dan ekspor CSV. */
export function CtfResults({ initial }: { initial: AdminCtfResultsPage }) {
  const supabase = useMemo(() => createClient(), []);
  const { data, stale } = useLivePage({
    key: qk.admin("ctf-results"),
    label: "hasil CTF",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchAdminCtfResults(supabase),
  });
  const { results, clock } = data;

  return (
    <div className="flex flex-col gap-6">
      {stale ? (
        <p role="status" className="text-ink-muted text-sm">
          Data terbaru belum bisa dimuat. Yang tampil mungkin sudah lama.
        </p>
      ) : null}
      <Card aria-label="Peringkat akhir">
        <CardHeader
          eyebrow={`Status: ${STATE_LABEL[clock.rawState]}`}
          title="Peringkat"
          action={
            <div className="flex flex-wrap gap-3">
              <Button
                variant="secondary"
                onClick={() => downloadText(LEADERBOARD_FILENAME, leaderboardCsv(results))}
                disabled={results.leaderboard.length === 0}
              >
                <Download className="size-5" aria-hidden />
                CSV peringkat
              </Button>
              <Button
                variant="secondary"
                onClick={() => downloadText(DETAIL_FILENAME, detailCsv(results))}
                disabled={results.solves.length === 0 && results.adjustments.length === 0}
              >
                <Download className="size-5" aria-hidden />
                CSV rincian
              </Button>
            </div>
          }
        />
        <DataTable
          caption="Peringkat akhir CTF"
          head={["#", "Tim", "Skor", "Solved", "Skor tercapai pada"]}
          widths={[50, 0, 90, 90, 210]}
          minWidth={680}
          align={["left", "left", "right", "right", "left"]}
        >
          {results.leaderboard.map((r) => (
            <tr key={r.teamId}>
              <td className="tnum text-ink-muted font-bold">{r.rank}</td>
              <td className="text-lg font-semibold">{r.name}</td>
              <td className="tnum text-right font-bold">{r.score}</td>
              <td className="tnum text-right">{r.solved}</td>
              <td className="tnum text-ink-muted">
                {r.lastAt ? `${formatDateWib(r.lastAt)}, ${formatTimeSecondsWib(r.lastAt)}` : "–"}
              </td>
            </tr>
          ))}
        </DataTable>
        <p className="text-ink-muted mt-3 text-sm">
          Urutan: poin tertinggi, lalu challenge selesai terbanyak, lalu yang lebih dulu mencapai skor itu.
          Bila masih seri, panitia memutuskan dan mencatat alasannya lewat koreksi skor di Ringkasan.
        </p>
      </Card>

      <Card aria-label="Rincian solve">
        <CardHeader eyebrow={`${results.solves.length} solve`} title="Rincian" />
        {results.solves.length === 0 ? (
          <p className="text-ink-muted text-base">Belum ada challenge yang diselesaikan.</p>
        ) : (
          <DataTable
            caption="Rincian solve per tim"
            head={["Tim", "Challenge", "Poin", "Bonus", "Penalti hint", "Solve ke", "Waktu"]}
            widths={[200, 0, 80, 80, 110, 110, 200]}
            minWidth={960}
            align={["left", "left", "right", "right", "right", "left", "left"]}
          >
            {results.solves.map((s) => (
              <tr key={`${s.teamId}-${s.challengeId}`}>
                <td className="font-semibold">{s.team}</td>
                <td>{s.challenge}</td>
                <td className="tnum text-right font-semibold">{s.pointsAwarded}</td>
                <td className="tnum text-right">{s.bonusPoints > 0 ? `+${s.bonusPoints}` : "0"}</td>
                <td className="tnum text-right">{s.hintPenalty > 0 ? `−${s.hintPenalty}` : "0"}</td>
                <td className="tnum text-ink-muted">
                  {s.solveRank === null ? "–" : s.solveRank === 1 ? "1 (First Blood)" : s.solveRank}
                </td>
                <td className="tnum text-ink-muted">
                  {formatDateWib(s.solvedAt)}, {formatTimeSecondsWib(s.solvedAt)}
                </td>
              </tr>
            ))}
          </DataTable>
        )}
      </Card>

      {results.adjustments.length > 0 ? (
        <Card aria-label="Koreksi skor">
          <CardHeader eyebrow={`${results.adjustments.length} koreksi`} title="Koreksi skor manual" />
          <DataTable
            caption="Koreksi skor manual"
            head={["Tim", "Selisih", "Alasan", "Waktu"]}
            widths={[200, 90, 0, 200]}
            minWidth={720}
            align={["left", "right", "left", "left"]}
          >
            {results.adjustments.map((a) => (
              <tr key={a.id}>
                <td className="font-semibold">{a.team}</td>
                <td className="tnum text-right font-semibold">
                  {a.delta > 0 ? `+${a.delta}` : `−${Math.abs(a.delta)}`}
                </td>
                {/* Teks polos: alasan bebas dari admin. */}
                <td>{a.reason}</td>
                <td className="tnum text-ink-muted">
                  {formatDateWib(a.createdAt)}, {formatTimeSecondsWib(a.createdAt)}
                </td>
              </tr>
            ))}
          </DataTable>
        </Card>
      ) : null}
    </div>
  );
}
