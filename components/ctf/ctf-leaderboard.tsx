"use client";

import { useMemo } from "react";
import { CtfTimer } from "@/components/ctf/ctf-timer";
import { LeaderLine } from "@/components/ctf/ctf-home";
import { Card, CardHeader } from "@/components/ui/card";
import { fetchCtfLeaderboard, type CtfLeaderboardPage } from "@/lib/ctf/data";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";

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
      <Card>
        <CtfTimer clock={data.clock} receivedAt={updatedAt} />
      </Card>
      <Card aria-label="Papan skor">
        <CardHeader eyebrow="Peringkat" title="Papan skor" />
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
      </Card>
    </div>
  );
}
