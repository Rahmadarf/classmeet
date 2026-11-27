"use client";

import { Lock, Megaphone, Trophy, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { CtfTimer } from "@/components/ctf/ctf-timer";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import {
  CATEGORY_KEYS,
  CATEGORY_LABEL,
  challengeCounts,
  DIFFICULTY_KEYS,
  DIFFICULTY_LABEL,
  filterChallenges,
  groupByPhase,
  type ChallengeFilter,
  type ChallengeItem,
  type ChallengeState,
} from "@/lib/ctf/view";
import { fetchCtfHome, type CtfHomeData } from "@/lib/ctf/data";
import { formatTimeWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const POLL_MS = 8_000;

const select =
  "rounded-control border-line bg-field text-ink min-h-11 border px-3 text-base focus:border-brand-text";

const STATUS_FILTERS: { key: ChallengeState | "all"; label: string }[] = [
  { key: "all", label: "Semua" },
  { key: "available", label: "Tersedia" },
  { key: "solved", label: "Selesai" },
  { key: "locked", label: "Terkunci" },
];

/**
 * Dashboard CTF tim: timer dan fase, skor dan peringkat sendiri, pengumuman, daftar challenge (filter kategori,
 * kesulitan, status), dan leaderboard ringkas. Semua dimuat ulang tiap 8 detik; jam resmi tetap milik server.
 */
export function CtfHome({ initial }: { initial: CtfHomeData }) {
  const supabase = useMemo(() => createClient(), []);
  const { data, stale, updatedAt } = useLivePage({
    key: qk.ctf.home,
    label: "CTF",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchCtfHome(supabase),
  });
  const [filter, setFilter] = useState<ChallengeFilter>({ category: "all", difficulty: "all", status: "all" });

  const { clock } = data;
  const counts = challengeCounts(data.challenges);
  const groups = groupByPhase(filterChallenges(data.challenges, filter));
  const top = data.leaderboard.slice(0, 5);
  const me = data.leaderboard.find((r) => r.isMe);
  const meInTop = top.some((r) => r.isMe);

  return (
    <div className="flex flex-col gap-6">
      {stale ? (
        <p role="status" className="text-ink-muted text-sm">
          Data terbaru belum bisa dimuat. Yang tampil mungkin sudah lama; progress kalian tetap tersimpan.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <CtfTimer clock={clock} receivedAt={updatedAt} />
        </Card>
        <Card>
          <CardHeader eyebrow="Tim kalian" title="Skor" />
          <div className="grid grid-cols-3 gap-3 text-center">
            <Stat label="CTF Points" value={clock.me?.score ?? 0} />
            <Stat label="Peringkat" value={clock.me ? `#${clock.me.rank}` : "-"} />
            <Stat label="Selesai" value={`${clock.me?.solved ?? 0}/${counts.total}`} />
          </div>
        </Card>
      </div>

      {data.announcements.length > 0 ? (
        <Card aria-label="Pengumuman">
          <CardHeader eyebrow="Panitia" title="Pengumuman" action={<Megaphone className="text-brand-text size-6" aria-hidden />} />
          <ul className="flex flex-col gap-2">
            {data.announcements.slice(0, 3).map((a) => (
              <li key={a.id} className="bg-field rounded-control px-4 py-3">
                <p className="text-ink text-lg">{a.body}</p>
                <p className="text-ink-muted tnum mt-1 text-sm">{formatTimeWib(a.createdAt)} WIB</p>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card aria-label="Daftar challenge">
        <CardHeader eyebrow="Challenge" title="Daftar challenge" />
        {clock.state === "setup" ? (
          <p className="text-ink-muted text-lg">Daftar challenge muncul begitu kompetisi dimulai.</p>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <label className="sr-only" htmlFor="ctf-cat">
                Kategori
              </label>
              <select
                id="ctf-cat"
                className={select}
                value={filter.category}
                onChange={(e) => setFilter((f) => ({ ...f, category: e.target.value as ChallengeFilter["category"] }))}
              >
                <option value="all">Semua kategori</option>
                {CATEGORY_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {CATEGORY_LABEL[k]}
                  </option>
                ))}
              </select>
              <label className="sr-only" htmlFor="ctf-diff">
                Kesulitan
              </label>
              <select
                id="ctf-diff"
                className={select}
                value={filter.difficulty}
                onChange={(e) => setFilter((f) => ({ ...f, difficulty: e.target.value as ChallengeFilter["difficulty"] }))}
              >
                <option value="all">Semua kesulitan</option>
                {DIFFICULTY_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {DIFFICULTY_LABEL[k]}
                  </option>
                ))}
              </select>
              <div className="flex flex-wrap gap-1" role="group" aria-label="Status">
                {STATUS_FILTERS.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={filter.status === s.key}
                    onClick={() => setFilter((f) => ({ ...f, status: s.key }))}
                    className={cn(
                      "rounded-control min-h-11 px-3 text-base font-semibold",
                      filter.status === s.key ? "bg-nav-active text-brand-text" : "text-ink-muted hover:bg-soft",
                    )}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            {groups.length === 0 ? (
              <p className="text-ink-muted text-lg">Tidak ada challenge yang cocok dengan filter.</p>
            ) : (
              <div className="flex flex-col gap-6">
                {groups.map((g) => (
                  <section key={g.phase} aria-label={g.phase}>
                    <h3 className="text-ink-muted mb-2 text-[13px] font-semibold tracking-[0.12em] uppercase">{g.phase}</h3>
                    <ul className="grid gap-3 md:grid-cols-2">
                      {g.items.map((c) => (
                        <li key={c.id}>
                          <ChallengeCard item={c} />
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </Card>

      <Card aria-label="Leaderboard ringkas">
        <CardHeader
          eyebrow="Peringkat"
          title="Leaderboard"
          action={
            <Link href="/ctf/leaderboard" className="text-brand-text text-base font-semibold underline underline-offset-4">
              Lihat semua
            </Link>
          }
        />
        <ol className="flex flex-col gap-2">
          {top.map((r) => (
            <LeaderLine key={r.teamId} rank={r.rank} name={r.name} score={r.score} solved={r.solved} me={r.isMe} />
          ))}
          {me && !meInTop ? <LeaderLine rank={me.rank} name={me.name} score={me.score} solved={me.solved} me /> : null}
        </ol>
      </Card>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="bg-field rounded-control px-2 py-4">
      <p className="text-ink tnum text-[28px] leading-none font-bold">{value}</p>
      <p className="text-ink-muted mt-2 text-sm font-medium">{label}</p>
    </div>
  );
}

export function LeaderLine({ rank, name, score, solved, me }: { rank: number; name: string; score: number; solved: number; me: boolean }) {
  return (
    <li
      className={cn("rounded-control flex items-center gap-3 px-4 py-3", me ? "bg-tint border-brand-text border" : "bg-field")}
      aria-current={me ? "true" : undefined}
    >
      <span className="tnum text-ink-muted w-8 text-lg font-bold">{rank}</span>
      <span className="text-ink min-w-0 flex-1 truncate text-lg font-semibold">
        {name}
        {me ? <span className="text-brand-text ml-2 text-sm font-semibold">(kalian)</span> : null}
      </span>
      <span className="text-ink-muted tnum text-sm">{solved} solved</span>
      <span className="text-ink tnum w-20 text-right text-lg font-bold">{score}</span>
    </li>
  );
}

function ChallengeCard({ item }: { item: ChallengeItem }) {
  const locked = item.status === "locked";
  const solved = item.status === "solved";
  const body = (
    <div
      className={cn(
        "rounded-panel border-line flex h-full flex-col gap-2 border p-4 transition-colors",
        locked ? "bg-soft opacity-70" : "bg-card hover:border-brand-text",
        solved && "border-ok-text/50",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-ink text-lg leading-tight font-semibold">{item.title}</p>
        {solved ? (
          <CheckCircle2 className="text-ok-text size-6 shrink-0" aria-label="Selesai" />
        ) : locked ? (
          <Lock className="text-ink-muted size-5 shrink-0" aria-label="Terkunci" />
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Chip>{CATEGORY_LABEL[item.category]}</Chip>
        <Chip>{DIFFICULTY_LABEL[item.difficulty]}</Chip>
      </div>
      <p className="text-ink-muted tnum mt-auto flex items-center gap-1.5 text-base font-medium">
        <Trophy className="size-4" aria-hidden />
        {solved && item.pointsAwarded !== null ? `+${item.pointsAwarded} poin` : `${item.points} poin`}
        {locked ? " · belum dibuka" : item.hintsTotal > 0 ? ` · hint ${item.hintsUnlocked}/${item.hintsTotal}` : ""}
      </p>
    </div>
  );
  if (locked) return <div aria-disabled="true">{body}</div>;
  return (
    <Link href={`/ctf/c/${item.id}`} className="block h-full">
      {body}
    </Link>
  );
}
