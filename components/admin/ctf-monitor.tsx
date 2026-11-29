"use client";

import { Check, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { fetchAdminCtfMonitor, type AdminCtfMonitor } from "@/lib/ctf/data";
import { formatDateWib, formatTimeSecondsWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";

const POLL_MS = 5_000;

const field =
  "rounded-control border-line bg-field text-ink min-h-11 border px-3 text-base focus:border-brand-text";

/** Monitor kompetisi: skor tiap tim dan 300 percobaan terakhir (benar/salah) dengan filter tim dan hasil. */
export function CtfMonitor({ initial }: { initial: AdminCtfMonitor }) {
  const supabase = useMemo(() => createClient(), []);
  const { data, stale } = useLivePage({
    key: qk.admin("ctf-monitor"),
    label: "monitor CTF",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchAdminCtfMonitor(supabase),
  });
  const [team, setTeam] = useState("all");
  const [result, setResult] = useState<"all" | "correct" | "wrong">("all");

  const rows = data.submissions.filter(
    (s) =>
      (team === "all" || s.teamId === team) && (result === "all" || (result === "correct") === s.isCorrect),
  );

  return (
    <div className="flex flex-col gap-6">
      {stale ? (
        <p role="status" className="text-ink-muted text-sm">
          Data terbaru belum bisa dimuat. Yang tampil mungkin sudah lama.
        </p>
      ) : null}
      <Card aria-label="Tim">
        <CardHeader eyebrow="Tim" title="Skor dan aktivitas" />
        <DataTable
          caption="Skor tim CTF"
          head={["#", "Tim", "Skor", "Solved", "Aktivitas terakhir"]}
          widths={[50, 0, 90, 90, 200]}
          minWidth={640}
          align={["left", "left", "right", "right", "left"]}
        >
          {data.leaderboard.map((r) => (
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
      </Card>

      <Card aria-label="Submission">
        <CardHeader eyebrow={`${rows.length} percobaan`} title="Submission" />
        <div className="mb-4 flex flex-wrap gap-3">
          <label className="sr-only" htmlFor="ctf-mon-team">
            Tim
          </label>
          <select id="ctf-mon-team" className={field} value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="all">Semua tim</option>
            {data.leaderboard.map((r) => (
              <option key={r.teamId} value={r.teamId}>
                {r.name}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="ctf-mon-res">
            Hasil
          </label>
          <select
            id="ctf-mon-res"
            className={field}
            value={result}
            onChange={(e) => setResult(e.target.value as typeof result)}
          >
            <option value="all">Benar dan salah</option>
            <option value="correct">Hanya benar</option>
            <option value="wrong">Hanya salah</option>
          </select>
        </div>
        {rows.length === 0 ? (
          <p className="text-ink-muted text-base">Belum ada submission yang cocok.</p>
        ) : (
          <DataTable
            caption="Riwayat submission CTF"
            head={["Waktu", "Tim", "Challenge", "Jawaban", "Hasil"]}
            widths={[170, 180, 220, 0, 110]}
            minWidth={900}
          >
            {rows.map((s) => (
              <tr key={s.id}>
                <td className="tnum text-ink-muted">
                  {formatDateWib(s.createdAt)}, {formatTimeSecondsWib(s.createdAt)}
                </td>
                <td className="font-semibold">{s.team}</td>
                <td>{s.challenge}</td>
                {/* Teks polos: jawaban peserta tidak pernah dirender sebagai HTML. */}
                <td className="font-mono break-all">{s.answer}</td>
                <td>
                  {s.isCorrect ? (
                    <span className="text-ok-text inline-flex items-center gap-1 font-semibold">
                      <Check className="size-4" aria-hidden />
                      Benar
                    </span>
                  ) : (
                    <span className="text-bad-text inline-flex items-center gap-1 font-semibold">
                      <X className="size-4" aria-hidden />
                      Salah
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </DataTable>
        )}
      </Card>

      {data.terminalLog.length > 0 ? (
        <Card aria-label="Perintah terminal">
          <CardHeader eyebrow={`${data.terminalLog.length} perintah terakhir`} title="Terminal" />
          <DataTable
            caption="Perintah terminal terbaru"
            head={["Waktu", "Tim", "Challenge", "Perintah", "Hasil"]}
            widths={[170, 180, 220, 0, 110]}
            minWidth={900}
          >
            {data.terminalLog.map((l) => (
              <tr key={l.id}>
                <td className="tnum text-ink-muted">
                  {formatDateWib(l.createdAt)}, {formatTimeSecondsWib(l.createdAt)}
                </td>
                <td className="font-semibold">{l.team}</td>
                <td>{l.challenge}</td>
                {/* Teks polos: perintah peserta tidak pernah dirender sebagai HTML. */}
                <td className="font-mono break-all">{l.line}</td>
                <td className={l.ok ? "text-ok-text font-semibold" : "text-bad-text font-semibold"}>
                  {l.ok ? "Dikenali" : "Tak dikenal"}
                </td>
              </tr>
            ))}
          </DataTable>
        </Card>
      ) : null}
    </div>
  );
}
