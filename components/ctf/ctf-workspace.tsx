"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { runTerminal, submitFlag, unlockHint } from "@/app/ctf/actions";
import { CtfAnnouncementBar } from "@/components/ctf/ctf-announcement";
import { CtfMap } from "@/components/ctf/ctf-map";
import { CtfSidebar } from "@/components/ctf/ctf-sidebar";
import { ChallengeWindowBody, FloatingWindow } from "@/components/ctf/ctf-window";
import { TerminalSurface, type SurfaceEntry, type SurfaceTone } from "@/components/ctf/terminal-surface";
import { fetchCtfChallenge, fetchCtfHome, type CtfChallengePage, type CtfHomeData } from "@/lib/ctf/data";
import {
  bootText,
  chooseToAnswer,
  closedReason,
  GAME_COMMAND_NAMES,
  parseGameCommand,
  renderFeed,
  renderHelp,
  renderHintInfo,
  renderHintList,
  renderMotd,
  renderOpened,
  renderScoreboard,
  renderStatus,
  renderTargets,
  renderTime,
  resolveTarget,
  targetNumber,
} from "@/lib/ctf/shell";
import { activityLine, layoutMap, lockMessage, outcomeMessage } from "@/lib/ctf/view";
import { terminalPrompt, TERMINAL_COMMAND_NAMES, type TerminalConfig } from "@/lib/ctf/terminal";
import {
  clearCtfSessionStorage,
  ctfStorageScope,
  defaultRect,
  emptyWinSet,
  MAP_ID,
  parseRect,
  rectKey,
  shellKey,
  winReducer,
  type Bounds,
  type Rect,
} from "@/lib/ctf/window";
import { qk } from "@/lib/query/keys";
import { must } from "@/lib/query/options";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const POLL_MS = 8_000;
const MAX_ENTRIES = 120;
const MAX_HISTORY = 100;
const FALLBACK_BOUNDS: Bounds = { w: 1000, h: 600 };

type Saved = { entries: SurfaceEntry[]; history: string[]; cwds: Record<string, string> };
type Conn = { id: string; title: string; config: TerminalConfig };
type Tab = "terminal" | "soal" | "info";

const noopSubscribe = () => () => {};

function readSaved(scope: string | null): Saved | null {
  if (!scope) return null; // belum mulai atau tim tak dikenal: tidak ada riwayat yang boleh dipulihkan
  try {
    const raw = window.sessionStorage.getItem(shellKey(scope));
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<Saved>;
    return {
      entries: Array.isArray(s.entries)
        ? s.entries
            .filter(
              (e) =>
                e && typeof e.output === "string" && typeof e.line === "string" && typeof e.id === "number",
            )
            .slice(-MAX_ENTRIES)
        : [],
      history: Array.isArray(s.history)
        ? s.history.filter((h): h is string => typeof h === "string").slice(-MAX_HISTORY)
        : [],
      cwds:
        s.cwds && typeof s.cwds === "object"
          ? Object.fromEntries(Object.entries(s.cwds).filter(([, v]) => typeof v === "string"))
          : {},
    };
  } catch {
    return null; // sessionStorage tidak tersedia atau isinya rusak: mulai bersih
  }
}

function readRect(id: string): Rect | null {
  try {
    return parseRect(window.sessionStorage.getItem(rectKey(id)));
  } catch {
    return null;
  }
}

function writeRect(id: string, r: Rect) {
  try {
    window.sessionStorage.setItem(rectKey(id), JSON.stringify(r));
  } catch {
    // abaikan
  }
}

/** Tambah entri dengan id yang naik dari entri terakhir (murni: aman dipanggil dari pembaru state). */
function append(es: SurfaceEntry[], items: Omit<SurfaceEntry, "id">[]): SurfaceEntry[] {
  let id = es.length > 0 ? es[es.length - 1].id : 0;
  return [...es, ...items.map((i) => ({ ...i, id: ++id }))].slice(-MAX_ENTRIES);
}

function slug(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s.slice(0, 16) || "tim";
}

function subscribeDesktop(cb: () => void) {
  const mq = window.matchMedia("(min-width: 1024px)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/** Ukuran elemen (stage) lewat ResizeObserver; null sampai terukur. */
function useElementSize(ref: React.RefObject<HTMLElement | null>): Bounds | null {
  const [size, setSize] = useState<Bounds | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      setSize({ w: Math.round(width), h: Math.round(height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/**
 * Workspace /ctf: terminal full layar sebagai satu-satunya antarmuka aksi (pilih soal, jawab, hint, status) ditambah window soal
 * yang bebas digeser dan sidebar kecil (waktu, hint, rantai target). Semua yang diketik diurai di browser (`lib/ctf/shell.ts`)
 * lalu memakai aksi server yang sama seperti dulu; penilaian tetap di database. Tidak ada eksekusi shell sungguhan.
 */
export function CtfWorkspace({
  initial,
  teamName,
  openId,
}: {
  initial: CtfHomeData;
  teamName: string;
  openId: string | null;
}) {
  // Riwayat dan posisi window dibaca dari sessionStorage hanya di browser (tanpa selisih hidrasi).
  const client = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  const scope = ctfStorageScope(
    initial.leaderboard.find((r) => r.isMe)?.teamId ?? null,
    initial.clock.startedAt,
  );
  const saved = useMemo(() => (client ? readSaved(scope) : null), [client, scope]);
  if (!client) {
    return (
      <div role="status" aria-label="Memuat terminal" className="bg-field h-full min-h-[320px] w-full" />
    );
  }
  return <Workspace initial={initial} teamName={teamName} openId={openId} saved={saved} />;
}

function Workspace({
  initial,
  teamName,
  openId,
  saved,
}: {
  initial: CtfHomeData;
  teamName: string;
  openId: string | null;
  saved: Saved | null;
}) {
  const supabase = useMemo(() => createClient(), []);
  const queryClient = useQueryClient();
  const { data, stale, updatedAt } = useLivePage({
    key: qk.ctf.home,
    label: "CTF",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchCtfHome(supabase),
  });
  const { clock } = data;
  const meId = data.leaderboard.find((r) => r.isMe)?.teamId ?? null;

  const [wins, dispatch] = useReducer(winReducer, undefined, emptyWinSet);
  const [entries, setEntries] = useState<SurfaceEntry[]>(() =>
    saved && saved.entries.length > 0
      ? saved.entries
      : append([], [{ prompt: "", line: "", output: bootText(initial.announcements), tone: "info" }]),
  );
  const [history, setHistory] = useState<string[]>(saved?.history ?? []);
  const [cwds, setCwds] = useState<Record<string, string>>(saved?.cwds ?? {});
  const [conn, setConn] = useState<Conn | null>(null);
  const [busy, setBusy] = useState(false);

  // Cakupan riwayat mengikuti jam langsung: putaran baru atau reset oleh panitia mengosongkan log di layar (bukan hanya di storage).
  const scope = ctfStorageScope(meId, clock.startedAt);
  const [seenScope, setSeenScope] = useState(scope);
  if (seenScope !== scope) {
    setSeenScope(scope);
    if (seenScope !== null) {
      setEntries(append([], [{ prompt: "", line: "", output: bootText(data.announcements), tone: "info" }]));
      setHistory([]);
      setCwds({});
      setConn(null);
    }
  }
  const [tab, setTab] = useState<Tab>("terminal");

  const stageRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(stageRef);
  const bounds = size ?? FALLBACK_BOUNDS;
  const desktop = useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia("(min-width: 1024px)").matches,
    () => true,
  );

  // Buang riwayat putaran/tim lain (atau semuanya bila belum mulai) begitu workspace tampil.
  useEffect(() => {
    clearCtfSessionStorage(undefined, scope ? shellKey(scope) : undefined);
  }, [scope]);

  useEffect(() => {
    if (!scope) return; // belum mulai: jangan menyimpan apa pun
    try {
      window.sessionStorage.setItem(
        shellKey(scope),
        JSON.stringify({
          entries: entries.slice(-MAX_ENTRIES),
          history: history.slice(-MAX_HISTORY),
          cwds,
        } satisfies Saved),
      );
    } catch {
      // abaikan: penyimpanan penuh atau dimatikan
    }
  }, [entries, history, cwds, scope]);

  // Pengumuman dan solve tim lain yang baru muncul sebagai baris di log (dibandingkan saat render, tanpa efek).
  const [seen, setSeen] = useState(() => ({
    act: initial.activity,
    ann: initial.announcements,
    actKeys: new Set(initial.activity.map((a) => a.key)),
    annIds: new Set(initial.announcements.map((a) => a.id)),
  }));
  if (seen.act !== data.activity || seen.ann !== data.announcements) {
    const fresh: Omit<SurfaceEntry, "id">[] = [];
    for (const a of [...data.announcements].reverse()) {
      if (!seen.annIds.has(a.id))
        fresh.push({ prompt: "", line: "", output: `[motd] ${a.body}`, tone: "info" });
    }
    for (const a of [...data.activity].reverse()) {
      if (!seen.actKeys.has(a.key) && a.teamId !== meId)
        fresh.push({ prompt: "", line: "", output: `[feed] ${activityLine(a)}`, tone: "feed" });
    }
    setSeen({
      act: data.activity,
      ann: data.announcements,
      actKeys: new Set(data.activity.map((a) => a.key)),
      annIds: new Set(data.announcements.map((a) => a.id)),
    });
    if (fresh.length > 0) setEntries((es) => append(es, fresh));
  }

  const connCwd = conn ? (cwds[conn.id] ?? conn.config.startDir) : "";
  const prompt = conn
    ? terminalPrompt(conn.config.user, conn.config.host, connCwd, conn.config.startDir)
    : `${slug(teamName)}@classmeet:~$`;
  const titleOf = (id: string) => data.challenges.find((c) => c.id === id)?.title ?? "Soal";

  // ------------------------------------------------------------ jendela
  function openWindow(id: string, kind: "challenge" | "map") {
    dispatch({ type: "open", id, kind, rect: readRect(id) ?? defaultRect(wins.wins.length, bounds) });
  }

  function closeWindow(id: string) {
    dispatch({ type: "close", id });
    if (conn?.id === id) {
      setConn(null);
      setEntries((es) =>
        append(es, [
          {
            prompt: "",
            line: "",
            output: `Sambungan ke ${conn.config.user}@${conn.config.host} diputus (window ditutup).`,
            tone: "info",
          },
        ]),
      );
    }
    if (!desktop && wins.wins.filter((w) => w.id !== id).length === 0) setTab("terminal");
  }

  // ------------------------------------------------------------ perintah
  const getPage = (id: string): Promise<CtfChallengePage> =>
    queryClient.fetchQuery({
      queryKey: qk.ctf.challenge(id),
      queryFn: () => must(fetchCtfChallenge(supabase, id), "challenge CTF"),
      staleTime: 3_000,
    });

  const refreshAfterAction = async (id: string) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: qk.ctf.home }),
      queryClient.invalidateQueries({ queryKey: qk.ctf.challenge(id) }),
    ]);
  };

  async function run(rawLine: string, opts: { fromUi?: boolean } = {}) {
    const line = rawLine.trim();
    const shown = prompt;
    const echo = (output: string, tone?: SurfaceTone, kind?: SurfaceEntry["kind"]) =>
      setEntries((es) => append(es, [{ prompt: shown, line, output, tone, kind }]));
    const parsed = parseGameCommand(line);
    if (parsed.type === "noop") {
      echo("");
      return;
    }
    if (!opts.fromUi) setHistory((h) => (h[h.length - 1] === line ? h : [...h, line].slice(-MAX_HISTORY)));

    const activeId = wins.active;
    const noActive = "Belum ada target aktif. Ketik targets lalu open <no>.";

    switch (parsed.type) {
      case "error":
        echo(parsed.message, "bad");
        return;
      case "simple": {
        switch (parsed.name) {
          case "help":
            echo(renderHelp(conn?.config ?? null), undefined, "help");
            return;
          case "clear":
            setEntries([]);
            return;
          case "exit":
            if (!conn) {
              echo("Tidak sedang tersambung ke server soal.", "info");
            } else {
              setConn(null);
              echo(`Sambungan ke ${conn.config.user}@${conn.config.host} ditutup.`, "info");
            }
            return;
          case "map": {
            if (layoutMap(data.challenges).edges.length === 0) {
              echo("Belum ada soal berantai. Semua target ada di: targets", "info");
              return;
            }
            openWindow(MAP_ID, "map");
            echo("Peta target dibuka di window.", "info");
            return;
          }
          case "status":
            echo(renderStatus(clock, data.challenges));
            return;
          case "time":
            echo(renderTime(clock, Math.max(0, (Date.now() - updatedAt) / 1000)));
            return;
          case "scoreboard":
            echo(renderScoreboard(data.leaderboard, clock.frozen));
            return;
          case "feed":
            echo(renderFeed(data.activity, clock.frozen));
            return;
          case "motd":
            echo(renderMotd(data.announcements));
            return;
        }
        return;
      }
      case "targets":
        echo(renderTargets(data.challenges, parsed.args, clock.scoring, clock.state));
        return;
      case "close": {
        const target = parsed.ref === "" ? activeId : null;
        let id = target;
        if (parsed.ref !== "") {
          const t = resolveTarget(parsed.ref, data.challenges);
          if (!t.ok) {
            echo(t.error, "bad");
            return;
          }
          id = t.item.id;
        }
        if (id === null || !wins.wins.some((w) => w.id === id)) {
          echo(
            parsed.ref === "" ? "Tidak ada window soal yang terbuka." : "Soal itu tidak sedang terbuka.",
            "info",
          );
          return;
        }
        const closing = titleOf(id);
        closeWindow(id);
        echo(`Window "${closing}" ditutup.`, "info");
        return;
      }
      case "open": {
        const t = resolveTarget(parsed.ref, data.challenges);
        if (!t.ok) {
          echo(t.error, "bad");
          return;
        }
        if (clock.state === "setup") {
          echo("Kompetisi belum dimulai.", "bad");
          return;
        }
        if (t.item.status === "locked") {
          echo(`#${t.no} ${t.item.title} masih terkunci. ${lockMessage(t.item)}.`, "bad");
          return;
        }
        setBusy(true);
        try {
          const { detail } = await getPage(t.item.id);
          openWindow(t.item.id, "challenge");
          const lines = [renderOpened(detail, t.no)];
          if (detail.kind === "terminal" && detail.terminal) {
            setConn({ id: detail.id, title: detail.title, config: detail.terminal });
            lines.push(
              "",
              `Tersambung ke ${detail.terminal.user}@${detail.terminal.host}. Ketik help untuk perintah di server ini, exit untuk keluar.`,
              ...(detail.terminal.intro ? ["", detail.terminal.intro] : []),
            );
          }
          echo(lines.join("\n"), "info");
        } catch {
          echo("Soal belum bisa dibuka. Coba lagi sebentar lagi.", "bad");
        } finally {
          setBusy(false);
        }
        return;
      }
      case "flag":
      case "choose": {
        if (activeId === null) {
          echo(noActive, "bad");
          return;
        }
        const reason = closedReason(clock.state);
        if (reason) {
          echo(reason, "bad");
          return;
        }
        const item = data.challenges.find((c) => c.id === activeId);
        if (item?.status === "solved") {
          echo(`${item.title}: ${outcomeMessage({ result: "already_solved" })}`, "info");
          return;
        }
        setBusy(true);
        try {
          let answer: string;
          let title = item?.title ?? titleOf(activeId);
          if (parsed.type === "choose") {
            const { detail } = await getPage(activeId);
            title = detail.title;
            if (detail.kind !== "choice") {
              echo("Soal ini bukan pilihan ganda. Jawab dengan: flag <jawaban>", "bad");
              return;
            }
            const pick = chooseToAnswer(detail.options, parsed.ref);
            if (!pick.ok) {
              echo(pick.error, "bad");
              return;
            }
            answer = pick.answer;
          } else {
            answer = parsed.answer;
            if (item?.kind === "choice" && /^\d+$/.test(answer)) {
              const { detail } = await getPage(activeId);
              if (!detail.options.includes(answer)) {
                echo(`Soal ini pilihan ganda. Jawab dengan nomor opsi: choose ${answer}`, "bad");
                return;
              }
            }
          }
          const prior = queryClient.getQueryData<CtfChallengePage>(qk.ctf.challenge(activeId));
          const res = await submitFlag({ challengeId: activeId, answer });
          if (!res.ok) {
            echo(res.message, "bad");
          } else if (res.data.result === "correct") {
            const next =
              prior && prior.detail.unlocks.length > 0
                ? `\nMembuka: ${prior.detail.unlocks.map((u) => u.title).join(", ")}`
                : "";
            echo(
              `[ OK ] ACCESS GRANTED\n${title}: ${outcomeMessage(res.data)}${next}\nWindow soal ditutup.`,
              "ok",
            );
            closeWindow(activeId); // soal benar: window langsung tertutup (memutus sambungan bila itu soal terminal)
          } else if (res.data.result === "incorrect") {
            echo(`[ !! ] ACCESS DENIED\n${title}: ${outcomeMessage(res.data)}`, "bad");
          } else {
            echo(`${title}: ${outcomeMessage(res.data)}`, "info");
          }
          await refreshAfterAction(activeId);
        } catch {
          echo("Koneksi bermasalah. Coba lagi.", "bad");
        } finally {
          setBusy(false);
        }
        return;
      }
      case "hint": {
        if (activeId === null) {
          echo(noActive, "bad");
          return;
        }
        setBusy(true);
        try {
          const { detail } = await getPage(activeId);
          if (parsed.args.length === 0) {
            echo(renderHintList(detail));
            return;
          }
          if (!/^\d+$/.test(parsed.args[0])) {
            echo("Pemakaian: hint [n]  atau  hint n yes", "bad");
            return;
          }
          const level = Number(parsed.args[0]);
          const confirmed = parsed.args[1]?.toLowerCase() === "yes";
          const h = detail.hints.find((x) => x.level === level);
          const nextLevel = detail.hints.find((x) => !x.unlocked)?.level ?? null;
          if (!confirmed || !h || h.unlocked || h.level !== nextLevel) {
            echo(renderHintInfo(detail, level));
            return;
          }
          const reason = closedReason(clock.state);
          if (reason) {
            echo(reason, "bad");
            return;
          }
          const res = await unlockHint({ challengeId: activeId, level });
          if (!res.ok) {
            echo(res.message, "bad");
            return;
          }
          echo(
            `Hint ${level} terbuka${res.data.costPaid ? ` (-${res.data.costPaid} poin bila soal selesai)` : " (gratis)"}:\n${res.data.body ?? ""}`,
            "ok",
          );
          await refreshAfterAction(activeId);
        } catch {
          echo("Koneksi bermasalah. Coba lagi.", "bad");
        } finally {
          setBusy(false);
        }
        return;
      }
      case "other": {
        if (!conn) {
          echo(
            TERMINAL_COMMAND_NAMES.includes(parsed.word)
              ? "Belum tersambung ke server soal. Ketik targets, lalu open <no> pada soal bertipe terminal."
              : `bash: ${parsed.word.slice(0, 60)}: command not found (ketik help)`,
            "bad",
          );
          return;
        }
        const reason = closedReason(clock.state);
        if (reason) {
          echo(reason, "bad");
          return;
        }
        setBusy(true);
        try {
          const res = await runTerminal({ challengeId: conn.id, cwd: connCwd, line: parsed.line });
          if (res.ok) {
            setCwds((c) => ({ ...c, [conn.id]: res.data.cwd }));
            echo(res.data.output);
          } else {
            echo(res.message, "bad");
          }
        } catch {
          echo("Koneksi bermasalah. Coba lagi.", "bad");
        } finally {
          setBusy(false);
        }
        return;
      }
    }
  }

  // Tautan langsung /ctf?open=<id>: jalankan `open` sekali saat masuk.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !openId) return;
    opened.current = true;
    const no = targetNumber(data.challenges, openId);
    if (no !== null) void Promise.resolve().then(() => run(`open ${no}`, { fromUi: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hanya sekali, saat pertama dipasang
  }, []);

  // ------------------------------------------------------------ tampilan
  const top = wins.wins.reduce<(typeof wins.wins)[number] | null>((m, w) => (!m || w.z > m.z ? w : m), null);
  const completions = [
    ...GAME_COMMAND_NAMES,
    ...(conn ? conn.config.allowed.filter((c) => TERMINAL_COMMAND_NAMES.includes(c)) : []),
  ];
  const winTitle = (id: string) => (id === MAP_ID ? "Peta target" : titleOf(id));
  const category = (id: string) => data.challenges.find((c) => c.id === id)?.category ?? "target";

  function windowEl(w: (typeof wins.wins)[number], mode: "float" | "panel") {
    const title = winTitle(w.id);
    return (
      <FloatingWindow
        key={w.id}
        title={title}
        prompt={w.kind === "map" ? "cat ./map" : `cat ./targets/${category(w.id)}`}
        rect={w.rect}
        bounds={bounds}
        z={w.z}
        focused={top?.id === w.id}
        mode={mode}
        onFocus={() => dispatch({ type: "focus", id: w.id })}
        onChange={(rect) => dispatch({ type: "move", id: w.id, rect })}
        onCommit={(rect) => writeRect(w.id, rect)}
        onClose={() => closeWindow(w.id)}
      >
        {w.kind === "map" ? <CtfMap items={data.challenges} /> : <ChallengeWindowBody id={w.id} />}
      </FloatingWindow>
    );
  }

  const sidebar = (
    <>
      <CtfSidebar
        clock={clock}
        receivedAt={updatedAt}
        items={data.challenges}
        activeId={wins.active}
        openIds={wins.wins.filter((w) => w.kind === "challenge").map((w) => w.id)}
      />
      {stale ? (
        <p role="status" className="text-ink-muted mt-3 text-sm">
          Data terbaru belum bisa dimuat. Yang tampil mungkin sudah lama; progress kalian tetap tersimpan.
        </p>
      ) : null}
    </>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className={cn("min-h-0 flex-1 flex-col", tab === "info" ? "hidden lg:flex" : "flex")}>
          <div className="border-line bg-soft flex shrink-0 items-center gap-3 border-b px-4 py-2">
            <span aria-hidden className="flex shrink-0 gap-1.5">
              <span className="bg-bad size-2.5 rounded-full" />
              <span className="bg-accent-2 size-2.5 rounded-full" />
              <span className="bg-ok size-2.5 rounded-full" />
            </span>
            <p aria-hidden className="text-ink-muted min-w-0 flex-1 truncate font-mono text-sm font-medium">
              <span className="text-brand-text">$ </span>
              {conn ? `ssh ${conn.config.user}@${conn.config.host}` : `${slug(teamName)}@classmeet`}
            </p>
          </div>
          <div ref={stageRef} className="relative min-h-0 flex-1">
            <TerminalSurface
              variant="full"
              entries={entries}
              prompt={prompt}
              history={history}
              busy={busy}
              disabledReason={null}
              completions={completions}
              autoFocus
              onSubmit={(l) => void run(l)}
              onClear={() => setEntries([])}
            />
            {desktop ? (
              <>{size ? wins.wins.map((w) => windowEl(w, "float")) : null}</>
            ) : tab === "soal" ? (
              <div className="bg-card absolute inset-0 z-10 flex flex-col">
                {wins.wins.length > 1 ? (
                  <div
                    role="tablist"
                    aria-label="Window terbuka"
                    className="border-line flex shrink-0 gap-1 overflow-x-auto border-b p-1"
                  >
                    {wins.wins.map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        role="tab"
                        aria-selected={top?.id === w.id}
                        onClick={() => dispatch({ type: "open", id: w.id, kind: w.kind, rect: w.rect })}
                        className={cn(
                          "rounded-control min-h-10 shrink-0 px-3 text-sm font-semibold",
                          top?.id === w.id ? "bg-nav-active text-brand-text" : "text-ink-muted",
                        )}
                      >
                        {winTitle(w.id)}
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="min-h-0 flex-1">
                  {top ? (
                    windowEl(top, "panel")
                  ) : (
                    <p className="text-ink-muted p-4 font-mono text-base">
                      Belum ada soal terbuka. Di tab Terminal ketik targets, lalu open &lt;no&gt;.
                    </p>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <aside
          aria-label="Waktu, hint, dan rantai target"
          className={cn(
            "border-line bg-sidebar overflow-y-auto border-t p-3 lg:w-72 lg:shrink-0 lg:border-t-0 lg:border-l",
            tab === "info" ? "block flex-1" : "hidden lg:block",
          )}
        >
          {sidebar}
        </aside>
      </div>

      <CtfAnnouncementBar latest={data.announcements[0] ?? null} />

      <nav aria-label="Tampilan" className="border-line bg-sidebar flex shrink-0 border-t lg:hidden">
        {(
          [
            ["terminal", "Terminal"],
            ["soal", `Soal${wins.wins.length > 0 ? ` (${wins.wins.length})` : ""}`],
            ["info", "Info"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "min-h-12 flex-1 text-base font-semibold",
              tab === key ? "bg-nav-active text-brand-text" : "text-ink-muted",
            )}
          >
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
