"use client";

import type { IDetectedBarcode, IScannerError } from "@yudiel/react-qr-scanner";
import { AlertCircle, CameraOff, Minus, Plus } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveTeam } from "@/app/guard/actions";
import { adjustCorrect, joinRound, leaveRound, settleRound, startRound } from "@/app/guard/judi/actions";
import { JudiBidSheet, type BidTeam } from "@/components/guard/judi-bid-sheet";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { splitPostName } from "@/lib/guard/data";
import { fetchJudiBoard } from "@/lib/judi/data";
import {
  formatPercent,
  netOf,
  percentTable,
  roundTotals,
  withCorrectDelta,
  type JudiBoard,
  type JudiEntry,
  type JudiRound,
} from "@/lib/judi/view";
import { isNetworkError } from "@/lib/errors";
import type { GameState } from "@/lib/market/data";
import { formatRupiah } from "@/lib/money";
import { useQrPasteEnabled } from "@/lib/auth/use-qr-paste";
import { parseTeamQr } from "@/lib/qr";
import { qk } from "@/lib/query/keys";
import { must, pollOptions, seed } from "@/lib/query/options";
import { gameQuery } from "@/lib/query/queries";
import { createClient } from "@/lib/supabase/client";
import type { ActionResult } from "@/lib/schemas/common";
import { cn } from "@/lib/utils";

/**
 * Halaman taruhan penjaga pos judi (scripts/sql/judi.sql, docs/23-pos-judi.md). Tiga keadaan satu halaman:
 *   lobi      : pindai kartu tim → saldo tampil → penjaga memasukkan bid → "Ikutkan" (saldo terpotong). "Mulai" mengunci peserta.
 *   berjalan  : tiap tim punya tombol `+` / `−` jawaban benar (kurang = koreksi salah pencet). "Selesai" mengkreditkan saldo semua tim.
 *   selesai   : ringkasan hasil per tim, lalu "Ronde baru".
 * Semua aturan uang ada di database; halaman ini hanya menampilkan keadaan dan mengirim niat (id permintaan dibuat sekali per niat).
 * KEAMANAN: seperti halaman pindai hadiah, hanya bagian rahasia kartu (`token`) yang dikirim ke `resolve_team_qr`; ia tidak disimpan.
 */

const POLL_MS = 5_000;
const COOLDOWN_MS = 1_500;
const MESSAGE_MS = 6_000;
const MAX_NET_RETRY = 2;

const MSG_UNKNOWN = "Kartu tidak dikenali. Coba lagi atau minta bantuan panitia.";
const MSG_NETWORK = "Koneksi bermasalah. Coba lagi sebentar lagi.";
const MSG_CAMERA = "Kamera tidak bisa dipakai. Izinkan kamera untuk halaman ini, atau hubungi panitia.";

const BANNER: Partial<Record<GameState, string>> = {
  setup: "Game belum dimulai. Tim belum bisa ikut taruhan.",
  finished: "Game sudah selesai. Ronde baru tidak bisa dibuat; ronde yang menggantung diselesaikan panitia.",
};

// Pembaca QR (zxing WASM) disajikan dari /vendor (disalin `npm run dev/build`), bukan dari CDN.
const Scanner = dynamic(
  async () => {
    const mod = await import("@yudiel/react-qr-scanner");
    mod.setZXingModuleOverrides({
      locateFile: (path: string, prefix: string) =>
        path.endsWith(".wasm") ? "/vendor/zxing_reader.wasm" : prefix + path,
    });
    return mod.Scanner;
  },
  { ssr: false },
);

// Pindai tanpa kamera (tempel/seret gambar QR): hanya tampil bila saklar admin menyala (atau mode dev). Komponen sama dengan layar masuk tim.
const QrPasteDrop = dynamic(() => import("@/components/auth/qr-paste-drop").then((m) => m.QrPasteDrop), { ssr: false });

type Confirm = "start" | "settle" | null;

export function JudiBoardView({ initial, initialState }: { initial: JudiBoard; initialState: GameState }) {
  const supabase = useMemo(() => createClient(), []);
  const queryClient = useQueryClient();

  const boardQ = useQuery({
    queryKey: qk.judi.guard,
    queryFn: () => must(fetchJudiBoard(supabase), "judi"),
    ...pollOptions(POLL_MS),
    ...seed(initial),
  });
  const board = boardQ.data;
  const gameQ = useQuery({ ...gameQuery(supabase), ...pollOptions(15_000), select: (g) => g.state });
  const state: GameState = gameQ.data ?? initialState;
  const playable = state === "open" || state === "paused";

  const round = board.round;
  const [settled, setSettled] = useState<JudiRound | null>(null);
  const [team, setTeam] = useState<BidTeam | null>(null);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<IScannerError | null>(null);

  const pasteEnabled = useQrPasteEnabled();
  const busyScan = useRef(false);
  const timers = useRef<number[]>([]);
  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((t) => window.clearTimeout(t));
  }, []);

  const showMessage = useCallback(
    (text: string) => {
      setMessage(text);
      later(() => setMessage((m) => (m === text ? null : m)), MESSAGE_MS);
    },
    [later],
  );

  const setRound = useCallback(
    (r: JudiRound | null) => {
      queryClient.setQueryData<JudiBoard>(qk.judi.guard, (p) => (p ? { ...p, round: r } : p));
    },
    [queryClient],
  );
  const refetch = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: qk.judi.guard });
  }, [queryClient]);
  // Saldo tim berubah (bid/hasil): papan lain yang membaca ringkasan ikut segar.
  const touchBalance = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: qk.summary });
  }, [queryClient]);

  const releaseScan = useCallback(() => {
    later(() => {
      busyScan.current = false;
    }, COOLDOWN_MS);
  }, [later]);

  // ---------- pindai kartu ----------
  const handle = useCallback(
    async (raw: string) => {
      const qr = parseTeamQr(raw);
      if (!qr) {
        showMessage(MSG_UNKNOWN);
        releaseScan();
        return;
      }
      setResolving(true);
      try {
        const res = await resolveTeam({ token: qr.token });
        if (res.ok) {
          setMessage(null);
          setJoinError(null);
          setTeam({ requestId: crypto.randomUUID(), teamId: res.data.teamId, name: res.data.name, cash: res.data.cash });
          return; // `busyScan` tetap terkunci selama lembar bid terbuka
        }
        showMessage(res.retryable ? MSG_NETWORK : res.code === "team_not_found" ? MSG_UNKNOWN : res.message);
      } catch (error) {
        showMessage(isNetworkError(error) ? MSG_NETWORK : MSG_UNKNOWN);
      } finally {
        setResolving(false);
      }
      releaseScan();
    },
    [releaseScan, showMessage],
  );

  const submitRaw = useCallback(
    (raw: string) => {
      if (busyScan.current) return;
      busyScan.current = true;
      void handle(raw);
    },
    [handle],
  );
  const onScan = useCallback(
    (codes: IDetectedBarcode[]) => {
      const raw = codes[0]?.rawValue;
      if (raw) submitRaw(raw);
    },
    [submitRaw],
  );
  const onUnreadable = useCallback(() => {
    if (busyScan.current) return;
    busyScan.current = true;
    showMessage(MSG_UNKNOWN);
    releaseScan();
  }, [releaseScan, showMessage]);

  const closeSheet = useCallback(() => {
    setTeam(null);
    setJoinError(null);
    releaseScan();
  }, [releaseScan]);

  // ---------- aksi ----------
  const join = useCallback(
    async (t: BidTeam, amount: number) => {
      setJoining(true);
      setJoinError(null);
      try {
        // Percobaan ulang karena jaringan memakai id yang SAMA (idempoten): bid tidak terpotong dua kali.
        let res: ActionResult<JudiRound> = await joinRound({ requestId: t.requestId, teamId: t.teamId, amount });
        for (let i = 0; !res.ok && res.retryable && i < MAX_NET_RETRY; i++)
          res = await joinRound({ requestId: t.requestId, teamId: t.teamId, amount });
        if (res.ok) {
          setSettled(null);
          setRound(res.data);
          touchBalance();
          closeSheet();
        } else setJoinError(res.message);
      } catch {
        setJoinError(MSG_NETWORK);
      } finally {
        setJoining(false);
      }
    },
    [closeSheet, setRound, touchBalance],
  );

  /** Jalankan aksi ronde sekali; keadaan ronde terkini dari server menggantikan yang ada. */
  const act = useCallback(
    async (run: () => Promise<ActionResult<JudiRound>>): Promise<JudiRound | null> => {
      setBusy(true);
      try {
        const res = await run();
        if (res.ok) {
          setRound(res.data.status === "settled" || res.data.status === "void" ? null : res.data);
          touchBalance();
          return res.data;
        }
        showMessage(res.message);
        refetch();
        return null;
      } catch {
        showMessage(MSG_NETWORK);
        refetch();
        return null;
      } finally {
        setBusy(false);
      }
    },
    [refetch, setRound, showMessage, touchBalance],
  );

  const leave = (teamId: string) => {
    void act(() => leaveRound({ requestId: crypto.randomUUID(), teamId }));
  };
  const start = async () => {
    if (!round) return;
    setConfirm(null);
    await act(() => startRound({ roundId: round.id }));
  };
  const finish = async () => {
    if (!round) return;
    setConfirm(null);
    const done = await act(() => settleRound({ roundId: round.id }));
    if (done) setSettled(done);
  };

  // Jawaban benar: pembaruan optimistis agar tombol terasa seketika, lalu dikirim berurutan (satu antrean) supaya urutan
  // tekan terjaga. Antrean menampung sampai respons terakhir; hanya respons terakhir yang menggantikan tampilan.
  const adjustTail = useRef<Promise<void>>(Promise.resolve());
  const inflight = useRef(0);
  const adjust = (teamId: string, delta: 1 | -1) => {
    if (!round || round.status !== "running") return;
    const roundId = round.id;
    const requestId = crypto.randomUUID();
    queryClient.setQueryData<JudiBoard>(qk.judi.guard, (p) =>
      p && p.round ? { ...p, round: withCorrectDelta(p.round, teamId, delta) } : p,
    );
    inflight.current += 1;
    adjustTail.current = adjustTail.current.then(async () => {
      let res: ActionResult<JudiRound>;
      try {
        res = await adjustCorrect({ requestId, roundId, teamId, delta });
        for (let i = 0; !res.ok && res.retryable && i < MAX_NET_RETRY; i++)
          res = await adjustCorrect({ requestId, roundId, teamId, delta });
      } catch {
        res = { ok: false, message: MSG_NETWORK, code: null, retryable: true };
      }
      inflight.current -= 1;
      if (res.ok) {
        if (inflight.current === 0) setRound(res.data);
      } else {
        showMessage(res.message);
        if (inflight.current === 0) refetch();
      }
    });
  };

  const { number, title, label } = splitPostName(board.post.name);
  const entries = round?.entries.filter((e) => e.status === "active") ?? [];
  const totals = roundTotals(entries);
  const lobby = round?.status === "lobby";
  const running = round?.status === "running";
  const config = round ?? board.config;

  return (
    <div className="flex flex-col gap-5">
      <div>
        {label ? <p className="text-brand-text text-[13px] font-semibold tracking-[0.12em] uppercase">{label}</p> : null}
        <h1 className="text-ink text-[32px] leading-[1.15] font-bold tracking-tight">Taruhan</h1>
        <p className="text-ink-muted mt-1 text-lg font-medium">{number ? `${label} · ${title}` : title}</p>
      </div>

      {BANNER[state] ? (
        <p role="status" className="rounded-panel border-accent bg-accent/12 text-ink border px-4 py-3 text-base font-semibold">
          {BANNER[state]}
        </p>
      ) : null}

      <RulesCard config={config} />

      <div aria-live="polite">
        {message ? (
          <div className="rounded-panel border-bad-text/40 bg-bad/16 text-bad-text flex items-start gap-3 border px-4 py-3 text-base">
            <AlertCircle className="mt-0.5 size-5 shrink-0" aria-hidden />
            <p className="font-semibold text-balance">{message}</p>
          </div>
        ) : null}
      </div>

      {boardQ.isError ? (
        <p role="status" className="text-ink-muted text-sm font-medium">
          Data belum diperbarui. Menampilkan data terakhir.
        </p>
      ) : null}

      {settled && !round ? <ResultCard round={settled} onNew={() => setSettled(null)} /> : null}

      {lobby || (!round && !settled) ? (
        <section aria-labelledby="peserta" className="flex flex-col gap-3">
          <h2 id="peserta" className="text-ink text-xl font-bold">
            Peserta{entries.length ? ` (${entries.length})` : ""}
          </h2>
          {entries.length === 0 ? (
            <p className="text-ink-muted text-base">
              Belum ada tim. Pindai kartu tim, tentukan bid, lalu ikutkan. Tekan Mulai bila semua tim sudah masuk.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {entries.map((e) => (
                <li key={e.teamId} className="rounded-panel bg-card shadow-card flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-ink truncate text-lg font-semibold">{e.teamName}</p>
                    <p className="money text-ink-muted text-base font-medium">Bid {formatRupiah(e.amount)}</p>
                  </div>
                  <Button variant="secondary" size="md" disabled={busy} onClick={() => leave(e.teamId)}>
                    Keluarkan
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {playable ? (
            <>
              <div
                role="group"
                aria-label="Pratinjau kamera"
                className="rounded-panel bg-card shadow-card border-cyan-text relative aspect-[4/3] w-full overflow-hidden border-[3px]"
              >
                {!cameraError ? (
                  <Scanner
                    onScan={onScan}
                    onError={setCameraError}
                    formats={["qr_code"]}
                    allowMultiple
                    scanDelay={250}
                    sound={false}
                    constraints={{ facingMode: "environment" }}
                    components={{ finder: false, torch: false, onOff: false, zoom: false }}
                    styles={{ container: { width: "100%", height: "100%", aspectRatio: "auto" }, video: { objectFit: "cover" } }}
                  />
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
                    <CameraOff className="text-bad-text size-12" aria-hidden />
                    <p className="text-ink-muted text-base font-medium">{MSG_CAMERA}</p>
                  </div>
                )}
                {!cameraError ? (
                  <p role="status" className="bg-card/90 text-ink-muted absolute inset-x-4 bottom-4 rounded-full px-4 py-2 text-center text-base font-medium">
                    {resolving ? "Membaca kartu…" : "Arahkan kamera ke QR kartu tim"}
                  </p>
                ) : null}
              </div>
              {pasteEnabled ? <QrPasteDrop title="Pindai tanpa kamera" onRaw={submitRaw} onUnreadable={onUnreadable} disabled={false} /> : null}
            </>
          ) : null}

          <Button
            size="lg"
            block
            disabled={!lobby || entries.length === 0 || !playable}
            loading={busy}
            onClick={() => setConfirm("start")}
            className="min-h-14 text-[17px] font-bold"
          >
            Mulai
          </Button>
        </section>
      ) : null}

      {running ? (
        <section aria-labelledby="berjalan" className="flex flex-col gap-3">
          <h2 id="berjalan" className="text-ink text-xl font-bold">
            Ronde berjalan · {entries.length} tim
          </h2>
          <ul className="flex flex-col gap-3">
            {entries.map((e) => (
              <RunningRow key={e.teamId} entry={e} target={round.targetBenar} busy={busy} onAdjust={adjust} />
            ))}
          </ul>
          <p className="text-ink-muted money text-base font-medium">
            Bid total {formatRupiah(totals.totalBid)} · kembali sekarang {formatRupiah(totals.totalPayout)}
          </p>
          <Button
            size="lg"
            block
            disabled={!playable}
            loading={busy}
            onClick={() => setConfirm("settle")}
            className="min-h-14 text-[17px] font-bold"
          >
            Selesai
          </Button>
          {!playable ? (
            <p className="text-ink-muted text-sm">Game tidak sedang berjalan; panitia yang menyelesaikan ronde ini.</p>
          ) : null}
        </section>
      ) : null}

      {board.history.length > 0 ? (
        <section aria-labelledby="riwayat" className="flex flex-col gap-2">
          <h2 id="riwayat" className="text-ink-muted text-base font-semibold">
            Ronde sebelumnya
          </h2>
          <ul className="flex flex-col gap-1.5">
            {board.history.map((h) => (
              <li key={h.id} className="text-ink-muted money flex justify-between gap-3 text-sm">
                <span>{h.teams} tim</span>
                <span>
                  bid {formatRupiah(h.totalBid)} → kembali {formatRupiah(h.totalPayout)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <JudiBidSheet team={team} config={config} busy={joining} error={joinError} onJoin={(t, a) => void join(t, a)} onCancel={closeSheet} />

      <Dialog open={confirm === "start"} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="w-[min(420px,92vw)]">
          <div className="flex flex-col gap-4">
            <div className="pr-12">
              <DialogTitle className="text-ink text-2xl leading-tight font-semibold">Mulai ronde?</DialogTitle>
              <DialogDescription className="text-ink-muted mt-2 text-base leading-[1.5]">
                {entries.length} tim ikut dengan total bid {formatRupiah(totals.totalBid)}. Setelah dimulai, tim baru tidak bisa
                masuk dan bid tidak bisa ditarik.
              </DialogDescription>
            </div>
            <Button size="lg" block onClick={() => void start()}>
              Mulai
            </Button>
            <Button variant="secondary" size="lg" block onClick={() => setConfirm(null)}>
              Kembali
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm === "settle"} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="w-[min(420px,92vw)]">
          <div className="flex flex-col gap-4">
            <div className="pr-12">
              <DialogTitle className="text-ink text-2xl leading-tight font-semibold">Selesaikan ronde?</DialogTitle>
              <DialogDescription className="text-ink-muted mt-2 text-base leading-[1.5]">
                Saldo tiap tim akan ditambah sesuai jumlah benar. Periksa angka di bawah; setelah selesai tidak bisa diubah.
              </DialogDescription>
            </div>
            <ul className="flex max-h-[40dvh] flex-col gap-2 overflow-y-auto">
              {entries.map((e) => (
                <li key={e.teamId} className="flex items-baseline justify-between gap-3 text-base">
                  <span className="text-ink min-w-0 truncate font-semibold">
                    {e.teamName} <span className="text-ink-muted font-medium">· {e.correctCount} benar</span>
                  </span>
                  <span className="money text-ink shrink-0 font-semibold">{formatRupiah(e.payout)}</span>
                </li>
              ))}
            </ul>
            <Button size="lg" block loading={busy} onClick={() => void finish()}>
              Selesai dan bayar
            </Button>
            <Button variant="secondary" size="lg" block onClick={() => setConfirm(null)}>
              Kembali
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Aturan ringkas + tabel persen (dilipat). */
function RulesCard({ config }: { config: { targetBenar: number; stepBps: number; maxBps: number; minBid: number; maxBid: number } }) {
  const base = Math.max(0, 10_000 - config.targetBenar * config.stepBps);
  return (
    <details className="rounded-panel bg-card shadow-card px-4 py-3">
      <summary className="text-ink cursor-pointer text-base font-semibold">
        Aturan: balik modal di {config.targetBenar} benar
        <span className="text-ink-muted block text-sm font-medium">
          Mulai {formatPercent(base)}, naik {formatPercent(config.stepBps)} tiap benar · bid {formatRupiah(config.minBid)}–
          {formatRupiah(config.maxBid)}
        </span>
      </summary>
      <ul className="mt-3 flex flex-col gap-1">
        {percentTable(config, 3).map((r) => (
          <li key={r.correct} className="flex justify-between gap-3 text-base">
            <span className="text-ink">
              {r.correct} benar
              {r.breakEven ? <span className="text-ok-text ml-2 text-sm font-semibold">balik modal</span> : null}
            </span>
            <span className="money text-ink font-semibold">{formatPercent(r.pctBps)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function RunningRow({
  entry,
  target,
  busy,
  onAdjust,
}: {
  entry: JudiEntry;
  target: number;
  busy: boolean;
  onAdjust: (teamId: string, delta: 1 | -1) => void;
}) {
  const net = netOf(entry);
  const reached = entry.correctCount >= target;
  return (
    <li className="rounded-panel bg-card shadow-card flex flex-col gap-3 px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-ink min-w-0 truncate text-lg font-semibold">{entry.teamName}</p>
        <p className="money text-ink-muted shrink-0 text-base font-medium">Bid {formatRupiah(entry.amount)}</p>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label={`Kurangi benar ${entry.teamName}`}
          disabled={busy || entry.correctCount <= 0}
          onClick={() => onAdjust(entry.teamId, -1)}
          className="rounded-control bg-tint text-ink hover:bg-soft grid size-14 shrink-0 place-items-center disabled:opacity-40"
        >
          <Minus className="size-6" aria-hidden />
        </button>
        <p aria-live="polite" className="tnum text-ink min-w-0 flex-1 text-center text-[40px] leading-none font-bold">
          {entry.correctCount}
          <span className="text-ink-muted block text-sm font-medium">benar</span>
        </p>
        <button
          type="button"
          aria-label={`Tambah benar ${entry.teamName}`}
          disabled={busy}
          onClick={() => onAdjust(entry.teamId, 1)}
          className="rounded-control bg-primary text-on-primary hover:bg-primary-hover grid size-14 shrink-0 place-items-center disabled:opacity-40"
        >
          <Plus className="size-6" aria-hidden />
        </button>
      </div>
      <p className="text-base font-medium">
        <span className="money text-ink font-semibold">
          {formatPercent(entry.pctBps)} · {formatRupiah(entry.payout)}
        </span>
        <span className={cn("ml-2 text-sm font-semibold", reached ? "text-ok-text" : "text-ink-muted")}>
          {reached ? (net > 0 ? "untung" : "balik modal") : `kurang ${target - entry.correctCount} benar untuk balik modal`}
        </span>
      </p>
    </li>
  );
}

function ResultCard({ round, onNew }: { round: JudiRound; onNew: () => void }) {
  const entries = round.entries.filter((e) => e.status === "settled");
  const totals = roundTotals(entries);
  return (
    <section aria-labelledby="hasil" className="rounded-panel bg-card shadow-card border-ok-text flex flex-col gap-3 border-2 px-4 py-4">
      <h2 id="hasil" className="text-ink text-xl font-bold">
        Ronde selesai
      </h2>
      <ul className="flex flex-col gap-2">
        {entries.map((e) => {
          const net = netOf(e);
          return (
            <li key={e.teamId} className="flex items-baseline justify-between gap-3 text-base">
              <span className="text-ink min-w-0 truncate font-semibold">
                {e.teamName} <span className="text-ink-muted font-medium">· {e.correctCount} benar</span>
              </span>
              <span className="money shrink-0 text-right">
                <span className="text-ink font-semibold">{formatRupiah(e.payout)}</span>
                <span className={cn("block text-sm font-semibold", net < 0 ? "text-bad-text" : "text-ok-text")}>
                  {net === 0 ? "impas" : `${net < 0 ? "−" : "+"}${formatRupiah(Math.abs(net))}`}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-ink-muted money text-base font-medium">
        Bid total {formatRupiah(totals.totalBid)} · dibayar {formatRupiah(totals.totalPayout)}
      </p>
      <Button size="lg" block onClick={onNew} className="min-h-14">
        Ronde baru
      </Button>
    </section>
  );
}
