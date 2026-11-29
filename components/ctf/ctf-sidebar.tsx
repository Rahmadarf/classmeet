"use client";

import { CheckCircle2, Lock } from "lucide-react";
import { useMemo } from "react";
import { CtfTimer } from "@/components/ctf/ctf-timer";
import { fetchCtfChallenge } from "@/lib/ctf/data";
import { orderedTargets } from "@/lib/ctf/shell";
import { firstBloodBonus, groupByPhase, lockMessage, type ChallengeItem, type CtfClock } from "@/lib/ctf/view";
import { qk } from "@/lib/query/keys";
import { useLivePageMaybe } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

function Side({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="border-line bg-card rounded-panel border p-3">
      <h2 className="text-ink-muted mb-2 font-mono text-[13px] font-semibold tracking-[0.12em] uppercase">
        <span aria-hidden>{"// "}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * Sidebar kecil di kanan workspace: waktu, skor, hint untuk soal aktif, dan rantai target (daftar soal). HANYA TAMPILAN: tidak ada
 * tombol; soal dibuka dengan perintah `open <no>` dan hint dengan `hint <n> yes` di terminal. Semua dibaca dari data yang sudah
 * dimuat workspace; hanya hint yang membaca satu soal.
 */
export function CtfSidebar({
  clock,
  receivedAt,
  items,
  activeId,
  openIds,
}: {
  clock: CtfClock;
  receivedAt: number;
  items: ChallengeItem[];
  activeId: string | null;
  openIds: string[];
}) {
  return (
    <div className="flex flex-col gap-3">
      <Side title="Waktu">
        <CtfTimer clock={clock} receivedAt={receivedAt} compact />
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          <Stat label="Poin" value={clock.me?.score ?? 0} />
          <Stat label={clock.frozen ? "Rank (beku)" : "Rank"} value={clock.me ? `#${clock.me.rank}` : "-"} />
          <Stat label="Selesai" value={`${clock.me?.solved ?? 0}/${items.length}`} />
        </dl>
      </Side>
      <HintsPanel challengeId={activeId} />
      <Side title="Rantai target">
        <TargetList items={items} state={clock.state} scoring={clock.scoring} activeId={activeId} openIds={openIds} />
      </Side>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="bg-field rounded-control px-1 py-2">
      <dd className="text-ink tnum font-mono text-lg leading-none font-bold">{value}</dd>
      <dt className="text-ink-muted mt-1 text-xs font-medium">{label}</dt>
    </div>
  );
}

function TargetList({
  items,
  state,
  scoring,
  activeId,
  openIds,
}: {
  items: ChallengeItem[];
  state: CtfClock["state"];
  scoring: CtfClock["scoring"];
  activeId: string | null;
  openIds: string[];
}) {
  const number = useMemo(() => new Map(orderedTargets(items).map((c, i) => [c.id, i + 1])), [items]);
  if (state === "setup") return <p className="text-ink-muted font-mono text-sm">Target muncul begitu kompetisi dimulai.</p>;
  if (items.length === 0) return <p className="text-ink-muted text-sm">Belum ada target.</p>;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink-muted text-xs">
        Buka dengan <code className="font-mono font-semibold">open &lt;no&gt;</code> di terminal.
      </p>
      {groupByPhase(items).map((g) => (
        <div key={g.phase}>
          <p className="text-ink-muted mb-1 font-mono text-xs font-semibold tracking-[0.1em] uppercase">{g.phase}</p>
          <ul className="flex flex-col gap-1.5">
            {g.items.map((c) => {
              const locked = c.status === "locked";
              const solved = c.status === "solved";
              const fb = !solved && !locked && c.solveCount === 0 ? firstBloodBonus(c.points, scoring) : 0;
              return (
                <li
                  key={c.id}
                  aria-current={activeId === c.id ? "true" : undefined}
                  className={cn(
                    "rounded-control border-line flex items-start gap-2 border px-2.5 py-2",
                    locked ? "bg-soft opacity-70" : "bg-field",
                    activeId === c.id && "border-brand-text bg-tint",
                    c.requires.length > 0 && "ml-3",
                  )}
                >
                  <span className="text-brand-text tnum w-6 shrink-0 pt-px font-mono text-sm font-semibold">{number.get(c.id)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="text-ink block text-sm leading-tight font-semibold break-words">{c.title}</span>
                    <span className="text-ink-muted tnum block font-mono text-xs">
                      {solved && c.pointsAwarded !== null ? `+${c.pointsAwarded}` : c.pointsNow} poin
                      {fb > 0 ? ` · FB +${fb}` : ""}
                      {openIds.includes(c.id) ? " · terbuka" : ""}
                    </span>
                    {locked ? <span className="text-ink-muted block text-xs">{lockMessage(c)}</span> : null}
                  </span>
                  {solved ? (
                    <CheckCircle2 className="text-ok-text size-5 shrink-0" aria-label="Selesai" />
                  ) : locked ? (
                    <Lock className="text-ink-muted size-4 shrink-0" aria-label="Terkunci" />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Hint untuk soal aktif (data yang sama dengan window soal), hanya tampilan: hint dibuka dengan `hint <n> yes` di terminal. */
function HintsPanel({ challengeId }: { challengeId: string | null }) {
  const supabase = useMemo(() => createClient(), []);
  const { data } = useLivePageMaybe({
    key: qk.ctf.challenge(challengeId ?? ""),
    label: "hint CTF",
    initial: null,
    pollMs: 10_000,
    enabled: challengeId !== null,
    fetch: () => fetchCtfChallenge(supabase, challengeId ?? ""),
  });
  const detail = challengeId !== null ? data?.detail : undefined;
  const nextLevel = detail?.hints.find((h) => !h.unlocked)?.level ?? null;

  return (
    <Side title="Hint">
      {!detail ? (
        <p className="text-ink-muted text-sm">{challengeId === null ? "Buka soal dulu dengan open <no>, hintnya muncul di sini." : "Memuat…"}</p>
      ) : detail.hints.length === 0 ? (
        <p className="text-ink-muted text-sm">Soal ini tidak punya hint.</p>
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {detail.hints.map((h) => (
              <li key={h.level} className="bg-field rounded-control px-3 py-2">
                <p className="text-ink-muted font-mono text-xs font-semibold">Hint {h.level}</p>
                {h.unlocked ? (
                  <p className="text-ink mt-1 text-sm whitespace-pre-wrap">{h.body}</p>
                ) : (
                  <p className="text-ink-muted mt-1 text-sm">Terkunci · {h.cost > 0 ? `-${h.cost} poin` : "gratis"}</p>
                )}
              </li>
            ))}
          </ul>
          {nextLevel !== null && !detail.solved ? (
            <p className="text-ink-muted mt-2 text-xs">
              Buka di terminal: <code className="font-mono font-semibold">hint {nextLevel}</code>
            </p>
          ) : null}
        </>
      )}
    </Side>
  );
}
