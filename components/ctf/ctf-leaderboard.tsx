"use client";

import { useMemo } from "react";
import { ConsolePanel } from "@/components/ctf/console-panel";
import { CtfTimer } from "@/components/ctf/ctf-timer";
import { fetchCtfLeaderboard, type CtfLeaderboardPage } from "@/lib/ctf/data";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const POLL_MS = 6_000;

/** Papan skor penuh seluruh tim. Urutan: poin, jumlah solved, lalu siapa yang lebih dulu mencapai skor itu. */
export function CtfLeaderboard({ initial }: { initial: CtfLeaderboardPage }) {
  const supabase = useMemo(() => createClient(), []);
  const { data, stale, updatedAt } = useLivePage({
    key: qk.ctf.leaderboard,
    label: "leaderboard CTF",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchCtfLeaderboard(supabase),
  });
  return (
    <div className="flex flex-col gap-6">
      <ConsolePanel prompt="ctf@classmeet:~ uptime" aria-label="Waktu kompetisi">
        <CtfTimer clock={data.clock} receivedAt={updatedAt} />
      </ConsolePanel>
      <ConsolePanel prompt="sort -rn scoreboard" title="Scoreboard" aria-label="Papan skor">
        {data.clock.frozen ? (
          <p role="status" className="text-accent-text mb-3 font-mono text-sm font-semibold">
            [ FROZEN ] Papan skor dibekukan panitia. Yang tampil adalah keadaan saat dibekukan; hasil dibuka saat pengumuman pemenang.
          </p>
        ) : null}
        <ol className="flex flex-col gap-2">
          {data.leaderboard.map((r) => (
            <LeaderLine key={r.teamId} rank={r.rank} name={r.name} score={r.score} solved={r.solved} me={r.isMe} />
          ))}
        </ol>
        <p className="text-ink-muted mt-4 text-sm">
          Seri dipecah oleh jumlah challenge selesai, lalu waktu mencapai skor tersebut.
        </p>
        {stale ? (
          <p role="status" className="text-ink-muted mt-2 text-sm">
            Data terbaru belum bisa dimuat. Yang tampil mungkin sudah lama.
          </p>
        ) : null}
      </ConsolePanel>
    </div>
  );
}

function LeaderLine({ rank, name, score, solved, me }: { rank: number; name: string; score: number; solved: number; me: boolean }) {
  return (
    <li
      className={cn("rounded-control flex items-center gap-3 px-4 py-3", me ? "bg-tint border-brand-text border" : "bg-field")}
      aria-current={me ? "true" : undefined}
    >
      <span className="tnum text-ink-muted w-10 font-mono text-lg font-bold">#{String(rank).padStart(2, "0")}</span>
      <span className="text-ink min-w-0 flex-1 truncate text-lg font-semibold">
        {name}
        {me ? <span className="text-brand-text ml-2 text-sm font-semibold">(kalian)</span> : null}
      </span>
      <span className="text-ink-muted tnum font-mono text-sm">{solved} solved</span>
      <span className="text-ink tnum w-20 text-right font-mono text-lg font-bold">{score}</span>
    </li>
  );
}
