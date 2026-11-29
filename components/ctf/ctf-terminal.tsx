"use client";

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type TerminalResult } from "@/app/ctf/actions";
import { ConsolePanel } from "@/components/ctf/console-panel";
import { TerminalSurface, type SurfaceEntry } from "@/components/ctf/terminal-surface";
import { renderSandboxHelp } from "@/lib/ctf/shell";
import { terminalPrompt, TERMINAL_COMMAND_NAMES, type TerminalConfig } from "@/lib/ctf/terminal";
import type { ActionResult } from "@/lib/schemas/common";

/** Pelaksana satu baris perintah: aksi tim, aksi admin (kotak coba builder), atau tiruan (pratinjau dan tes). */
export type TerminalRunner = (input: { challengeId: string; cwd: string; line: string }) => Promise<ActionResult<TerminalResult>>;

type Saved = { entries: SurfaceEntry[]; cwd: string; history: string[] };

const MAX_ENTRIES = 80;
const MAX_HISTORY = 100;

const noopSubscribe = () => () => {};

function readSaved(key: string): Saved | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<Saved>;
    return {
      entries: Array.isArray(s.entries)
        ? s.entries.filter((e) => e && typeof e.line === "string" && typeof e.output === "string").slice(-MAX_ENTRIES)
        : [],
      cwd: typeof s.cwd === "string" ? s.cwd : "",
      history: Array.isArray(s.history) ? s.history.filter((h): h is string => typeof h === "string").slice(-MAX_HISTORY) : [],
    };
  } catch {
    return null; // sessionStorage tidak tersedia atau isinya rusak: mulai bersih
  }
}

type Props = {
  challengeId: string;
  config: TerminalConfig;
  run: TerminalRunner;
  persist?: boolean;
};

/**
 * Terminal satu soal untuk KOTAK COBA admin (builder): jendela kecil ber-ConsolePanel yang menjalankan perintah server soal lewat
 * `run`. Peserta tidak memakai komponen ini: mereka memakai workspace /ctf (ctf-workspace.tsx) yang berbagi `TerminalSurface`.
 * Browser tidak menjalankan apa pun: tiap baris dikirim ke server dan jawabannya ditampilkan sebagai TEKS polos.
 */
export function CtfTerminal(props: Props) {
  // Riwayat dibaca dari sessionStorage hanya di browser: HTML server memuat pengganti (tanpa selisih hidrasi).
  const client = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const storageKey = `ctf-term:${props.challengeId}`;
  const saved = useMemo(() => (client && props.persist !== false ? readSaved(storageKey) : null), [client, props.persist, storageKey]);
  if (!client) return <div aria-hidden className="bg-field border-line rounded-panel min-h-[260px] border" />;
  return <TerminalInner {...props} storageKey={storageKey} saved={saved} />;
}

function TerminalInner({
  challengeId,
  config,
  run,
  persist = true,
  storageKey,
  saved,
}: Props & { storageKey: string; saved: Saved | null }) {
  const [cwd, setCwd] = useState(saved?.cwd || config.startDir);
  const [entries, setEntries] = useState<SurfaceEntry[]>(saved?.entries ?? []);
  const [history, setHistory] = useState<string[]>(saved?.history ?? []);
  const [pending, setPending] = useState(false);
  const nextId = useRef((saved?.entries ?? []).reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1);
  const prompt = terminalPrompt(config.user, config.host, cwd, config.startDir);

  function save(nextEntries: SurfaceEntry[], nextCwd: string, nextHistory: string[]) {
    if (!persist) return;
    try {
      const snapshot: Saved = { entries: nextEntries.slice(-MAX_ENTRIES), cwd: nextCwd, history: nextHistory.slice(-MAX_HISTORY) };
      window.sessionStorage.setItem(storageKey, JSON.stringify(snapshot));
    } catch {
      // abaikan: penyimpanan penuh atau dimatikan
    }
  }

  const push = (e: Omit<SurfaceEntry, "id">, nextCwd = cwd, nextHistory = history) => {
    const next = [...entries, { ...e, id: nextId.current++ }].slice(-MAX_ENTRIES);
    setEntries(next);
    save(next, nextCwd, nextHistory);
  };

  async function onSubmit(line: string) {
    if (line === "") {
      push({ prompt, line: "", output: "" });
      return;
    }
    const nextHistory = history[history.length - 1] === line ? history : [...history, line].slice(-MAX_HISTORY);
    setHistory(nextHistory);
    if (line === "clear") {
      setEntries([]);
      save([], cwd, nextHistory);
      return;
    }
    if (line === "help") {
      push({ prompt, line, output: renderSandboxHelp(config), kind: "help" }, cwd, nextHistory);
      return;
    }
    setPending(true);
    try {
      const res = await run({ challengeId, cwd, line });
      if (res.ok) {
        setCwd(res.data.cwd);
        push({ prompt, line, output: res.data.output }, res.data.cwd, nextHistory);
      } else {
        push({ prompt, line, output: res.message, tone: "bad" }, cwd, nextHistory);
      }
    } catch {
      push({ prompt, line, output: "Koneksi bermasalah. Coba lagi.", tone: "bad" }, cwd, nextHistory);
    } finally {
      setPending(false);
    }
  }

  return (
    <ConsolePanel prompt={`ssh ${config.user}@${config.host}`} title="Terminal" aria-label="Terminal">
      <TerminalSurface
        variant="embedded"
        entries={entries}
        prompt={prompt}
        history={history}
        busy={pending}
        disabledReason={null}
        intro={config.intro ? `${config.intro}\nKetik help untuk melihat perintah.` : "Ketik help untuk melihat perintah."}
        completions={[...config.allowed.filter((c) => TERMINAL_COMMAND_NAMES.includes(c)), "clear"]}
        onSubmit={(line) => void onSubmit(line)}
        onClear={() => {
          setEntries([]);
          save([], cwd, history);
        }}
      />
    </ConsolePanel>
  );
}
