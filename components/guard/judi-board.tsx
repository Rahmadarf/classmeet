"use client";

import type { IDetectedBarcode } from "@yudiel/react-qr-scanner";
import { AlertCircle, Brain, Minus, Plus, Shuffle, Undo2, Users } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveTeam } from "@/app/guard/actions";
import {
  adjustCorrect,
  claimPayout,
  joinRound,
  leaveRound,
  pickCards,
  setFirstTeam,
  setTurn,
  settleRound,
  shuffleCards,
  startMemorize,
  startRound,
  undoPick,
} from "@/app/guard/remember-card/actions";
import { ClaimResult, SettlementBoard } from "@/components/guard/judi-claim";
import { JudiBidSheet, type BidTeam } from "@/components/guard/judi-bid-sheet";
import { JudiCamera } from "@/components/guard/judi-camera";
import { JudiClock } from "@/components/guard/judi-clock";
import { PickOutcomeBanner, PickPanel, SlotBoard, type PickOutcome } from "@/components/guard/judi-play";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useTick } from "@/lib/hooks/use-tick";
import { PAIR_COUNT, formatClock, remainingMs, selectedPair, toggleSlot } from "@/lib/judi/cards";
import { splitPostName } from "@/lib/guard/data";
import { fetchJudiBoard } from "@/lib/judi/data";
import {
  formatPercent,
  isMemorizing,
  netOf,
  roundTotals,
  unclaimedTotal,
  withCorrectDelta,
  type JudiBoard,
  type JudiClaim,
  type JudiEntry,
  type JudiRound,
  type JudiUnclaimed,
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
 * Halaman Remember Card untuk penjaga pos terpilih di LAPTOP (scripts/sql/judi.sql + judi-cards.sql, docs/23-pos-judi.md; pos rally yang ditunjuk admin). Dua kolom: kiri kamera
 * webcam dan panel tim aktif; kanan keadaan ronde. Keadaan satu halaman:
 *   lobi      : pindai kartu tim → nama + saldo → bid → "Ikutkan" (saldo terpotong). Mode kartu: Acak → Mulai Waktu Mengingat (kartu terbuka lalu menutup otomatis) → Mulai.
 *   berjalan  : mode kartu: pindai kartu tim (atau klik namanya) → ketik dua nomor → Tebak; pasangan benar menambah poin OTOMATIS.
 *               mode manual: tombol + / − per tim. "Selesai" hanya MENETAPKAN hasil; saldo belum berubah.
 *   pencairan : tiap tim memindai kartunya lagi; saldo masuk saat itu (`gamble_claim`). Hasil yang belum diambil tetap tersimpan.
 * Satu kamera, satu prioritas pindai: (1) ronde kartu berjalan dan tim ikut → pilih tim untuk menebak; (2) tim punya hasil belum
 * diambil → cairkan; (3) lobi atau kosong → pasang bid.
 * Semua aturan uang ada di database; halaman ini hanya menampilkan keadaan dan mengirim niat (id permintaan dibuat sekali per niat).
 * KEAMANAN: seperti halaman pindai hadiah, hanya bagian rahasia kartu (`token`) yang dikirim ke `resolve_team_qr`; ia tidak disimpan.
 * Papan nomor di sini hanya angka: wajah kartu tidak pernah dikirim ke penjaga.
 */

const POLL_MS = 5_000;
const POLL_RUNNING_MS = 3_000;
const COOLDOWN_MS = 1_500;
const MESSAGE_MS = 6_000;
const CLAIM_SHOW_MS = 20_000;
const MAX_NET_RETRY = 2;

const MSG_UNKNOWN = "Kartu tidak dikenali. Coba lagi atau minta bantuan panitia.";
const MSG_NETWORK = "Koneksi bermasalah. Coba lagi sebentar lagi.";
const MSG_NOT_PLAYABLE = "Game belum berjalan, jadi bid dan pencairan belum bisa dipakai.";

const BANNER: Partial<Record<GameState, string>> = {
  setup: "Game belum dimulai. Tim belum bisa ikut Remember Card.",
  finished:
    "Game sudah selesai. Ronde baru dan pencairan tidak bisa dibuat; yang menggantung diselesaikan panitia.",
};

// Pindai tanpa kamera (tempel/seret gambar QR): hanya tampil bila saklar admin menyala (atau mode dev). Komponen sama dengan layar masuk tim.
const QrPasteDrop = dynamic(() => import("@/components/auth/qr-paste-drop").then((m) => m.QrPasteDrop), {
  ssr: false,
});

type Confirm = "start" | "settle" | "undo" | "turn" | null;

/** Papan sesudah Selesai: ronde ditutup, hasilnya menunggu scan tim (dipakai tanpa menunggu polling). */
function afterSettle(p: JudiBoard, done: JudiRound): JudiBoard {
  const pending: JudiUnclaimed[] = done.entries
    .filter((e) => e.status === "settled" && e.claimedAt === null)
    .map((e) => ({
      teamId: e.teamId,
      teamName: e.teamName,
      roundId: done.id,
      amount: e.amount,
      correctCount: e.correctCount,
      pctBps: e.pctBps,
      payout: e.payout,
    }));
  return {
    ...p,
    round: null,
    lastSettled: done,
    unclaimed: [...p.unclaimed.filter((u) => u.roundId !== done.id), ...pending],
  };
}

export function JudiBoardView({ initial, initialState }: { initial: JudiBoard; initialState: GameState }) {
  const supabase = useMemo(() => createClient(), []);
  const queryClient = useQueryClient();

  const boardQ = useQuery({
    queryKey: qk.judi.guard,
    queryFn: () => must(fetchJudiBoard(supabase), "judi"),
    ...pollOptions(POLL_MS),
    // Ronde berjalan dipantau lebih rapat (nomor yang sudah terpasang dan jam server).
    refetchInterval: (q) => (q.state.data?.round?.status === "running" ? POLL_RUNNING_MS : POLL_MS),
    ...seed(initial),
  });
  const board = boardQ.data;
  const fetchedAt = boardQ.dataUpdatedAt;
  const gameQ = useQuery({ ...gameQuery(supabase), ...pollOptions(15_000), select: (g) => g.state });
  const state: GameState = gameQ.data ?? initialState;
  const playable = state === "open" || state === "paused";

  const round = board.round;
  const cardsMode = round?.mode === "cards";
  const running = round?.status === "running";
  const lobby = round?.status === "lobby";
  // Jam berdetak hanya selama ronde kartu berjalan (untuk menutup form tebakan saat waktu habis).
  const now = useTick(500, Boolean(running && cardsMode));

  const boardRef = useRef(board);
  const playableRef = useRef(playable);
  useEffect(() => {
    boardRef.current = board;
    playableRef.current = playable;
  });

  const [team, setTeam] = useState<BidTeam | null>(null);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Kartu terpilih milik giliran tertentu: begitu giliran pindah (tebakan terkirim, atau penjaga lain memindahkan), pilihan lama gugur sendiri.
  const [selState, setSelState] = useState<{ turn: string | null; slots: number[] }>({
    turn: null,
    slots: [],
  });
  const [turnTarget, setTurnTarget] = useState<{ teamId: string; name: string } | null>(null);
  const [outcome, setOutcome] = useState<PickOutcome | null>(null);
  const [claim, setClaim] = useState<JudiClaim | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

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

  const clearPick = useCallback(() => setSelState({ turn: null, slots: [] }), []);

  /** Percobaan ulang karena jaringan memakai id yang SAMA (idempoten): tidak ada efek ganda di database. */
  const withRetry = useCallback(async <T,>(run: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> => {
    let res = await run();
    for (let i = 0; !res.ok && res.retryable && i < MAX_NET_RETRY; i++) res = await run();
    return res;
  }, []);

  // ---------- pencairan ----------
  const doClaim = useCallback(
    async (teamId: string, name: string) => {
      const requestId = crypto.randomUUID();
      try {
        const res = await withRetry(() => claimPayout({ requestId, teamId }));
        if (res.ok) {
          setClaim(res.data);
          setOutcome(null);
          touchBalance();
          refetch();
          later(() => setClaim((c) => (c === res.data ? null : c)), CLAIM_SHOW_MS);
        } else if (res.code === "nothing_to_claim") {
          showMessage(`${name}: tidak ada hasil yang bisa diambil di pos ini.`);
          refetch();
        } else showMessage(res.retryable ? MSG_NETWORK : res.message);
      } catch {
        showMessage(MSG_NETWORK);
      }
    },
    [later, refetch, showMessage, touchBalance, withRetry],
  );

  // ---------- pindai kartu ----------
  const handle = useCallback(
    async (raw: string) => {
      if (!playableRef.current) {
        showMessage(MSG_NOT_PLAYABLE);
        releaseScan();
        return;
      }
      const qr = parseTeamQr(raw);
      if (!qr) {
        showMessage(MSG_UNKNOWN);
        releaseScan();
        return;
      }
      setResolving(true);
      try {
        const res = await resolveTeam({ token: qr.token });
        if (!res.ok) {
          showMessage(
            res.retryable ? MSG_NETWORK : res.code === "team_not_found" ? MSG_UNKNOWN : res.message,
          );
        } else {
          const { teamId, name, cash } = res.data;
          const b = boardRef.current;
          const r = b.round;
          const inRound = r?.entries.some((e) => e.teamId === teamId && e.status === "active") ?? false;
          setMessage(null);
          if (r?.status === "running" && r.mode === "cards" && inRound) {
            // (1) ronde kartu: giliran berjalan otomatis; scan hanya memberi tahu giliran siapa
            const turn = r.entries.find((e) => e.teamId === r.turnTeamId);
            showMessage(
              r.turnTeamId === teamId
                ? `Giliran ${name}: pilih dua kartu lalu tekan Tebak.`
                : `Bukan giliran ${name}. Giliran sekarang: ${turn?.teamName ?? "belum ditentukan"}.`,
            );
          } else if (b.unclaimed.some((u) => u.teamId === teamId)) {
            await doClaim(teamId, name); // (2) terima hasil
          } else if (r?.status === "running") {
            showMessage(
              inRound
                ? `${name}: ronde ini memakai tombol + / −, bukan scan.`
                : `${name} tidak ikut ronde yang sedang berjalan.`,
            );
          } else {
            setJoinError(null);
            setTeam({ requestId: crypto.randomUUID(), teamId, name, cash }); // (3) pasang bid
            return; // `busyScan` tetap terkunci selama lembar bid terbuka
          }
        }
      } catch (error) {
        showMessage(isNetworkError(error) ? MSG_NETWORK : MSG_UNKNOWN);
      } finally {
        setResolving(false);
      }
      releaseScan();
    },
    [doClaim, releaseScan, showMessage],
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
        const res = await withRetry(() => joinRound({ requestId: t.requestId, teamId: t.teamId, amount }));
        if (res.ok) {
          setDismissed(null);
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
    [closeSheet, setRound, touchBalance, withRetry],
  );

  /** Jalankan aksi ronde sekali; keadaan ronde terkini dari server menggantikan yang ada. */
  const act = useCallback(
    async (run: () => Promise<ActionResult<JudiRound>>): Promise<JudiRound | null> => {
      setBusy(true);
      try {
        const res = await run();
        if (res.ok) {
          if (res.data.status === "settled")
            queryClient.setQueryData<JudiBoard>(qk.judi.guard, (p) => (p ? afterSettle(p, res.data) : p));
          else setRound(res.data.status === "void" ? null : res.data);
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
    [queryClient, refetch, setRound, showMessage, touchBalance],
  );

  const leave = (teamId: string) => {
    void act(() => leaveRound({ requestId: crypto.randomUUID(), teamId }));
  };
  const shuffle = () => {
    if (!round) return;
    void act(() => shuffleCards({ roundId: round.id }));
  };
  const beginMemorize = () => {
    if (!round) return;
    void act(() => startMemorize({ roundId: round.id }));
  };
  const start = async () => {
    if (!round) return;
    setConfirm(null);
    clearPick();
    setOutcome(null);
    await act(() => startRound({ roundId: round.id }));
  };
  const finish = async () => {
    if (!round) return;
    setConfirm(null);
    clearPick();
    const done = await act(() => settleRound({ roundId: round.id }));
    if (done) setDismissed(null);
  };
  const chooseFirst = (teamId: string) => {
    if (!round) return;
    void act(() => setFirstTeam({ roundId: round.id, teamId }));
  };
  const moveTurn = async () => {
    if (!round || !turnTarget) return;
    const target = turnTarget;
    setConfirm(null);
    setTurnTarget(null);
    await act(() => setTurn({ roundId: round.id, teamId: target.teamId }));
  };
  const undo = async () => {
    if (!round) return;
    setConfirm(null);
    const requestId = crypto.randomUUID();
    const done = await act(() => undoPick({ requestId, roundId: round.id }));
    if (done) setOutcome(null);
  };

  // ---------- tebak kartu ----------
  const matchedSlots = useMemo(() => new Set((round?.matched ?? []).map((m) => m.slot)), [round?.matched]);
  const pickIntent = useRef<{ key: string; id: string } | null>(null);
  const submitPick = async (a: number, b: number) => {
    if (!round || !turnTeam || busy) return;
    const key = `${round.id}|${turnTeam.teamId}|${a}|${b}`;
    if (pickIntent.current?.key !== key) pickIntent.current = { key, id: crypto.randomUUID() };
    const requestId = pickIntent.current.id;
    const teamName = turnTeam.teamName;
    setBusy(true);
    try {
      const res = await withRetry(() =>
        pickCards({ requestId, roundId: round.id, teamId: turnTeam.teamId, slotA: a, slotB: b }),
      );
      if (res.ok) {
        pickIntent.current = null;
        queryClient.setQueryData<JudiBoard>(qk.judi.guard, (p) => (p ? { ...p, round: res.data.round } : p));
        const next = res.data.round.entries.find((e) => e.teamId === res.data.round.turnTeamId);
        setOutcome({ teamName, pair: res.data.pair, a, b, nextName: next?.teamName ?? null });
        clearPick();
      } else {
        showMessage(res.message);
        if (
          res.code === "card_taken" ||
          res.code === "round_time_up" ||
          res.code === "round_not_running" ||
          res.code === "not_your_turn"
        )
          refetch();
      }
    } catch {
      showMessage(MSG_NETWORK);
    } finally {
      setBusy(false);
    }
  };
  const fillSlot = (n: number) => {
    if (!turnTeam) {
      showMessage("Giliran belum ditentukan. Klik nama tim yang menebak.");
      return;
    }
    setSelState((cur) => ({
      turn: turnTeam.teamId,
      slots: toggleSlot(cur.turn === turnTeam.teamId ? cur.slots : [], n, matchedSlots),
    }));
  };
  const submitSelected = () => {
    const pair = selectedPair(selected, matchedSlots);
    if (pair) void submitPick(pair[0], pair[1]);
  };

  // Jawaban benar (mode manual): pembaruan optimistis agar tombol terasa seketika, lalu dikirim berurutan (satu antrean) supaya urutan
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
  // Giliran menebak (ronde kartu berjalan): dari server, berputar menurut daftar; nomor kartu terpilih hanya berlaku untuk giliran ini.
  const turnTeam =
    (running && cardsMode ? entries.find((e) => e.teamId === round?.turnTeamId) : null) ?? null;
  const selected = turnTeam && selState.turn === turnTeam.teamId ? selState.slots : [];
  const turnIdx = turnTeam ? entries.findIndex((e) => e.teamId === turnTeam.teamId) : -1;
  const nextTeam = turnIdx >= 0 && entries.length > 1 ? entries[(turnIdx + 1) % entries.length] : null;
  const firstTeam = round?.firstTeamId ? (entries.find((e) => e.teamId === round.firstTeamId) ?? null) : null;
  const totals = roundTotals(entries);
  const config = round ?? board.config;
  const pairsFound = round ? round.matched.length / 2 : 0;
  const mode = round?.mode ?? board.config.mode;
  const durationSec = round?.durationSec ?? board.config.cardDurationSec;
  const hasPending = board.unclaimed.length > 0;
  const settledView =
    !round && board.lastSettled && board.lastSettled.id !== dismissed ? board.lastSettled : null;
  const timeUp =
    running &&
    cardsMode &&
    remainingMs(round?.endsAt ?? null, board.serverNowMs, fetchedAt, now ?? fetchedAt) === 0;
  // Papan kunci (ronde kartu berjalan, ada tim aktif): Enter menebak bila dua kartu terpilih, Esc membatalkan pilihan (dua kali: batal pilih tim).
  // Satu pendengar tetap yang memanggil penangan terbaru lewat ref, jadi tidak dipasang ulang tiap render.
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    keyHandler.current = (e) => {
      if (!(running && cardsMode) || !turnTeam) return;
      if (document.querySelector('[role="dialog"]')) return; // dialog Mulai/Selesai/Batalkan punya tombolnya sendiri
      const tag = (e.target as HTMLElement | null)?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Enter") {
        if (e.repeat || busy || timeUp || !playable || !selectedPair(selected, matchedSlots)) return;
        e.preventDefault(); // juga mencegah Enter "mengeklik" tombol yang sedang fokus
        submitSelected();
      } else if (e.key === "Escape") {
        clearPick();
      }
    };
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // Waktu Mengingat: kartu terbuka sampai `memorizeEndsAt`, lalu menutup sendiri. Dihitung dari jam server supaya tombol Mulai terbuka tepat
  // saat waktunya habis tanpa menunggu polling.
  const memorizeTick = useTick(500, Boolean(lobby && cardsMode && round?.memorizeEndsAt));
  const memorizing = Boolean(
    lobby &&
    cardsMode &&
    isMemorizing(round?.memorizeEndsAt ?? null, board.serverNowMs, fetchedAt, memorizeTick ?? fetchedAt),
  );
  const memorizeStarted = Boolean(round?.memorizeEndsAt);
  const maxPlayers = round?.maxPlayers ?? board.config.maxPlayers;
  // Lobi penuh: kuota tim terpenuhi, tidak ada tim lain yang bisa masuk, jadi pemindai dihilangkan (sama seperti pos rally lain).
  const lobbyFull = Boolean(lobby && entries.length >= maxPlayers);

  const startBlock =
    !lobby || entries.length === 0
      ? null
      : cardsMode && !round.cardsReady
        ? "Tekan Acak dulu untuk mengocok kartu."
        : cardsMode && !memorizeStarted
          ? "Jalankan Waktu Mengingat dulu (tombol Mulai Waktu Mengingat)."
          : cardsMode && memorizing
            ? "Waktu Mengingat masih berjalan. Mulai terbuka saat kartu menutup."
            : cardsMode && !firstTeam && entries.length > 1
              ? "Pilih tim yang menebak pertama (pemenang suit) di daftar peserta."
              : null;

  const cameraHint = resolving
    ? "Membaca kartu…"
    : !playable
      ? "Game belum berjalan: kartu belum bisa dipakai"
      : hasPending
        ? "Pindai kartu untuk menerima hasil atau ikut ronde"
        : "Arahkan kamera ke QR kartu tim";

  // ---------- tata letak ronde kartu berjalan: tiga kolom (tim | giliran menebak | papan nomor) ----------
  const playLayout = running && cardsMode && round;
  const finishBlock = (
    <>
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
        <p className="text-ink-muted text-sm">
          Game tidak sedang berjalan; panitia yang menyelesaikan ronde ini.
        </p>
      ) : null}
    </>
  );

  const clockBar =
    playLayout && round ? (
      <div className="flex items-center justify-between gap-3 px-1">
        <JudiClock compact endsAt={round.endsAt} serverNowMs={board.serverNowMs} fetchedAt={fetchedAt} />
        <p className="text-ink-muted tnum text-sm font-medium">
          <span className="text-ink text-[20px] font-bold">{pairsFound}</span> / {PAIR_COUNT} pasangan
        </p>
      </div>
    ) : null;
  const teamsBlock =
    playLayout && round ? (
      <section aria-label="Tim peserta" className="flex flex-col gap-3">
        <h2 className="text-ink text-xl font-bold">Tim · {entries.length}</h2>
        <ul className="flex flex-col gap-3">
          {entries.map((e) => (
            <CardsRow
              key={e.teamId}
              entry={e}
              target={round.targetBenar}
              turn={turnTeam?.teamId === e.teamId}
              disabled={timeUp || busy}
              onSelect={() => {
                if (turnTeam?.teamId === e.teamId) return;
                setTurnTarget({ teamId: e.teamId, name: e.teamName });
                setConfirm("turn");
              }}
            />
          ))}
        </ul>
      </section>
    ) : null;
  const pickBlock = (
    <>
      <PickOutcomeBanner outcome={outcome} />
      <PickPanel
        team={turnTeam ? { teamId: turnTeam.teamId, name: turnTeam.teamName } : null}
        nextName={nextTeam?.teamName ?? null}
        selected={selected}
        busy={busy}
        disabled={timeUp || !playable}
        onSubmit={submitSelected}
      />
    </>
  );
  const undoButton = (
    <Button variant="secondary" size="md" disabled={busy || pairsFound === 0} onClick={() => setConfirm("undo")}>
      <Undo2 className="size-5" aria-hidden />
      Batalkan pasangan terakhir
    </Button>
  );
  const boardCard = (
    <div className="rounded-panel bg-card shadow-card flex flex-col gap-3 px-3 py-4 sm:px-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-ink text-lg font-bold">Papan nomor</h3>
        <p className="text-ink-muted text-right text-sm font-medium">
          {turnTeam ? "Pilih dua kartu, lalu Tebak" : "Giliran belum ditentukan"}
        </p>
      </div>
      <SlotBoard taken={matchedSlots} selected={selected} disabled={timeUp || !turnTeam} onPick={fillSlot} />
    </div>
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {label ? (
            <p className="text-brand-text text-[13px] font-semibold tracking-[0.12em] uppercase">{label}</p>
          ) : null}
          <h1 className="text-ink text-[28px] leading-[1.15] font-bold tracking-tight sm:text-[32px]">Remember Card</h1>
          <p className="text-ink-muted mt-1 hidden text-lg font-medium sm:block">{number ? `${label} · ${title}` : title}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Ketersediaan pos ini otomatis (tanpa saklar): Tersedia selama ada tempat dan belum dimulai */}
          <p
            className={cn(
              "rounded-control px-2.5 py-1 text-sm font-semibold sm:px-3 sm:py-1.5",
              board.post.isOpen ? "bg-ok/15 text-ok-text" : "bg-bad/15 text-bad-text",
            )}
          >
            Pos {board.post.isOpen ? "Tersedia" : "Tidak tersedia"} · {entries.length}/{maxPlayers} pemain ·
            otomatis
          </p>
          <p className="rounded-control bg-tint text-brand-text px-2.5 py-1 text-sm font-semibold sm:px-3 sm:py-1.5">
            {mode === "cards" ? `Mode kartu · ${formatClock(durationSec * 1000)}` : "Mode manual (+ / −)"}
          </p>
        </div>
      </div>

      {BANNER[state] ? (
        <p
          role="status"
          className="rounded-panel border-accent bg-accent/12 text-ink border px-4 py-3 text-base font-semibold"
        >
          {BANNER[state]}
        </p>
      ) : null}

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

      {playLayout ? (
        <>
          {/* Ponsel (di bawah lg): satu kolom berurutan menurut kebutuhan penjaga: jam, panel tebakan (menempel di bawah bilah atas supaya
              nomor terpilih dan tombol Tebak tetap terlihat saat papan nomor digulir), papan nomor, lalu daftar tim dan Selesai. */}
          <div className="flex flex-col gap-4 lg:hidden">
            {clockBar}
            {claim ? <ClaimResult claim={claim} onClose={() => setClaim(null)} /> : null}
            <div className="border-line bg-page sticky top-[73px] z-20 -mx-5 flex flex-col gap-2 border-b px-5 py-2">
              {pickBlock}
            </div>
            {boardCard}
            {undoButton}
            {teamsBlock}
            {finishBlock}
          </div>
          {/* Laptop (lg ke atas): tiga kolom (tim | giliran menebak | papan nomor), seluruhnya terlihat tanpa menggulir. */}
          <div className="hidden lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,3fr)_minmax(0,5fr)] lg:items-start lg:gap-5">
            <div className="flex flex-col gap-3">
              {clockBar}
              {claim ? <ClaimResult claim={claim} onClose={() => setClaim(null)} /> : null}
              {teamsBlock}
              {finishBlock}
            </div>
            <div className="flex flex-col gap-3">
              {pickBlock}
              {undoButton}
            </div>
            {boardCard}
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-start lg:gap-6">
          {/* ---------------- kiri: kamera (bukan saat berjalan), hasil pencairan, daftar tim ---------------- */}
          <div className="flex flex-col gap-4">
            {/* Pemindai hanya dipakai untuk bid (lobi) dan pencairan (sesudah Selesai). Begitu ronde DIMULAI ia dihilangkan: giliran menebak
              berjalan otomatis, jadi tidak ada lagi yang perlu dipindai, dan kamera berhenti. Selama game belum berjalan tetap tampil
              supaya bisa disiapkan (hasil pindai hanya memberi tahu). */}
            {lobbyFull ? (
              <div
                role="status"
                className="rounded-panel bg-card shadow-card border-line flex flex-col items-center gap-2 border px-5 py-6 text-center"
              >
                <Users className="text-brand-text size-10" aria-hidden />
                <p className="text-ink text-xl font-bold">Slot penuh · scanner nonaktif</p>
                <p className="text-ink-muted text-base">
                  Semua {maxPlayers} tim sudah masuk. Tekan Mulai bila siap, atau Keluarkan satu tim untuk membuka slot.
                </p>
              </div>
            ) : !running ? (
              <>
                <JudiCamera onScan={onScan} hint={cameraHint} />
                {pasteEnabled ? (
                  <QrPasteDrop
                    title="Pindai tanpa kamera"
                    onRaw={submitRaw}
                    onUnreadable={onUnreadable}
                    disabled={false}
                  />
                ) : null}
              </>
            ) : null}

            {claim ? <ClaimResult claim={claim} onClose={() => setClaim(null)} /> : null}
          </div>

          {/* ---------------- kanan: keadaan ronde ---------------- */}
          <div className="flex flex-col gap-5">
            {settledView || (!round && hasPending) ? (
              <SettlementBoard
                round={settledView}
                unclaimed={board.unclaimed}
                onNew={() => setDismissed(board.lastSettled?.id ?? null)}
              />
            ) : null}

            {lobby || (!round && !settledView) ? (
              <section aria-labelledby="peserta" className="flex flex-col gap-3">
                <h2 id="peserta" className="text-ink text-xl font-bold">
                  Peserta{entries.length ? ` (${entries.length})` : ""}
                </h2>
                {entries.length === 0 ? (
                  <p className="text-ink-muted text-base">
                    Belum ada tim. Pindai kartu tim, tentukan bid, lalu ikutkan. Tekan Mulai bila semua tim
                    sudah masuk.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {entries.map((e) => (
                      <li
                        key={e.teamId}
                        className={cn(
                          "rounded-panel bg-card shadow-card flex flex-wrap items-center gap-x-3 gap-y-2 border-2 px-4 py-3",
                          cardsMode && firstTeam?.teamId === e.teamId
                            ? "border-cyan-text"
                            : "border-transparent",
                        )}
                      >
                        <div className="min-w-0 flex-1 basis-40">
                          <p className="text-ink truncate text-lg font-semibold">{e.teamName}</p>
                          <p className="money text-ink-muted text-base font-medium">
                            Bid {formatRupiah(e.amount)}
                          </p>
                          {cardsMode && firstTeam?.teamId === e.teamId ? (
                            <p className="text-brand-text text-sm font-semibold">
                              Menebak pertama (hasil suit)
                            </p>
                          ) : null}
                        </div>
                        <div className="flex w-full gap-2 sm:w-auto">
                          {cardsMode && entries.length > 1 && firstTeam?.teamId !== e.teamId ? (
                            <Button
                              variant="secondary"
                              size="md"
                              className="flex-1 sm:flex-none"
                              disabled={busy}
                              onClick={() => chooseFirst(e.teamId)}
                            >
                              Jadikan pertama
                            </Button>
                          ) : null}
                          <Button
                            variant="secondary"
                            size="md"
                            className="flex-1 sm:flex-none"
                            disabled={busy}
                            onClick={() => leave(e.teamId)}
                          >
                            Keluarkan
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {lobby && cardsMode && round ? (
                  <div className="rounded-panel bg-card shadow-card flex flex-col gap-3 px-4 py-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="text-ink text-lg font-bold">Kartu</h3>
                      <p className="text-ink-muted text-sm font-semibold">
                        {!round.cardsReady
                          ? "Belum diacak"
                          : memorizing
                            ? "Waktu Mengingat berjalan"
                            : memorizeStarted
                              ? "Mengingat selesai, kartu tertutup"
                              : "Tertutup, siap mengingat"}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
                      <Button size="lg" variant="secondary" disabled={busy || memorizing} onClick={shuffle}>
                        <Shuffle className="size-5" aria-hidden />
                        {round.cardsReady ? "Acak ulang" : "Acak"}
                      </Button>
                      <Button
                        size="lg"
                        variant="secondary"
                        disabled={busy || !round.cardsReady || memorizeStarted}
                        onClick={beginMemorize}
                      >
                        <Brain className="size-5" aria-hidden />
                        Mulai Waktu Mengingat
                      </Button>
                    </div>
                    {memorizing && round.memorizeEndsAt ? (
                      <JudiClock
                        compact
                        endsAt={round.memorizeEndsAt}
                        serverNowMs={board.serverNowMs}
                        fetchedAt={fetchedAt}
                        caption="waktu mengingat"
                        overCaption="selesai, kartu menutup"
                      />
                    ) : null}
                    <p className="text-ink-muted text-sm">
                      Acak, lalu Mulai Waktu Mengingat: semua kartu terbuka selama{" "}
                      {formatClock(round.memorizeSec * 1000)} agar tim mengingat, lalu menutup sendiri.
                      Setelah itu Mulai. Waktu ronde {formatClock((round.durationSec ?? 0) * 1000)} berjalan
                      saat Mulai.
                    </p>
                  </div>
                ) : null}

                <Button
                  size="lg"
                  block
                  disabled={!lobby || entries.length === 0 || !playable || startBlock !== null}
                  loading={busy}
                  onClick={() => setConfirm("start")}
                  className="min-h-14 text-[17px] font-bold"
                >
                  Mulai
                </Button>
                {startBlock ? <p className="text-ink-muted text-sm font-medium">{startBlock}</p> : null}
              </section>
            ) : null}

            {running && round && !cardsMode ? (
              <section aria-labelledby="berjalan" className="flex flex-col gap-3">
                <h2 id="berjalan" className="text-ink text-xl font-bold">
                  Ronde berjalan · {entries.length} tim
                </h2>
                <ul className="flex flex-col gap-3">
                  {entries.map((e) => (
                    <RunningRow
                      key={e.teamId}
                      entry={e}
                      target={round.targetBenar}
                      busy={busy}
                      onAdjust={adjust}
                    />
                  ))}
                </ul>
                {finishBlock}
              </section>
            ) : null}

            {hasPending && round ? (
              <p className="text-ink-muted money text-sm font-medium">
                Belum diambil dari ronde sebelumnya: {formatRupiah(unclaimedTotal(board.unclaimed))} (
                {board.unclaimed.length} tim). Tim itu memindai kartunya untuk menerima.
              </p>
            ) : null}
          </div>
        </div>
      )}

      <JudiBidSheet
        team={team}
        config={config}
        busy={joining}
        error={joinError}
        onJoin={(t, a) => void join(t, a)}
        onCancel={closeSheet}
      />

      <Dialog open={confirm === "start"} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="w-[min(420px,92vw)]">
          <div className="flex flex-col gap-4">
            <div className="pr-12">
              <DialogTitle className="text-ink text-2xl leading-tight font-semibold">
                Mulai ronde?
              </DialogTitle>
              <DialogDescription className="text-ink-muted mt-2 text-base leading-[1.5]">
                {entries.length} tim ikut dengan total bid {formatRupiah(totals.totalBid)}. Setelah dimulai,
                tim baru tidak bisa masuk dan bid tidak bisa ditarik.
                {cardsMode && round?.durationSec
                  ? ` Waktu ${formatClock(round.durationSec * 1000)} langsung berjalan.`
                  : ""}
                {cardsMode && (firstTeam ?? (entries.length === 1 ? entries[0] : null))
                  ? ` Yang menebak pertama: ${(firstTeam ?? entries[0]).teamName}, lalu bergiliran dari atas daftar.`
                  : ""}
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
              <DialogTitle className="text-ink text-2xl leading-tight font-semibold">
                Selesaikan ronde?
              </DialogTitle>
              <DialogDescription className="text-ink-muted mt-2 text-base leading-[1.5]">
                Hasil tiap tim ditetapkan menurut jumlah benar. Saldo belum masuk: tiap tim harus memindai
                kartunya lagi untuk menerima. Setelah selesai tidak bisa diubah.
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
              Selesai
            </Button>
            <Button variant="secondary" size="lg" block onClick={() => setConfirm(null)}>
              Kembali
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm === "turn"} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="w-[min(420px,92vw)]">
          <div className="flex flex-col gap-4">
            <div className="pr-12">
              <DialogTitle className="text-ink text-2xl leading-tight font-semibold">
                Pindahkan giliran?
              </DialogTitle>
              <DialogDescription className="text-ink-muted mt-2 text-base leading-[1.5]">
                Giliran menebak berputar sendiri sesudah tiap tebakan. Pindahkan ke {turnTarget?.name} hanya
                bila giliran salah. Pemindahan dicatat di Audit.
              </DialogDescription>
            </div>
            <Button size="lg" block loading={busy} onClick={() => void moveTurn()}>
              Pindahkan ke {turnTarget?.name}
            </Button>
            <Button variant="secondary" size="lg" block onClick={() => setConfirm(null)}>
              Kembali
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm === "undo"} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="w-[min(420px,92vw)]">
          <div className="flex flex-col gap-4">
            <div className="pr-12">
              <DialogTitle className="text-ink text-2xl leading-tight font-semibold">
                Batalkan pasangan terakhir?
              </DialogTitle>
              <DialogDescription className="text-ink-muted mt-2 text-base leading-[1.5]">
                Dua kartu pasangan benar yang terakhir kembali bebas dan poin timnya berkurang 1. Pakai hanya
                bila nomor salah diketik.
              </DialogDescription>
            </div>
            <Button size="lg" block loading={busy} onClick={() => void undo()}>
              Batalkan pasangan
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

/** Baris tim di ronde kartu: jumlah pasangan (otomatis), proyeksi hasil, dan penanda GILIRAN; klik tim lain untuk memindahkan giliran. */
function CardsRow({
  entry,
  target,
  turn,
  disabled,
  onSelect,
}: {
  entry: JudiEntry;
  target: number;
  turn: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const net = netOf(entry);
  const reached = entry.correctCount >= target;
  return (
    <li>
      <button
        type="button"
        disabled={disabled}
        aria-current={turn ? "step" : undefined}
        onClick={onSelect}
        className={cn(
          "rounded-panel bg-card shadow-card flex w-full items-center gap-3 border-2 px-3 py-3 text-left transition-colors disabled:opacity-60 sm:gap-4 sm:px-4",
          turn ? "border-cyan-text" : "hover:bg-soft border-transparent",
        )}
      >
        <div className="min-w-0 flex-1">
          <p className="text-ink flex items-center gap-2 text-lg font-semibold">
            <span className="min-w-0 truncate">{entry.teamName}</span>
            {turn ? (
              <span className="bg-primary text-on-primary shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold">
                GILIRAN
              </span>
            ) : null}
          </p>
          <p className="money text-ink-muted text-sm font-medium">
            Bid {formatRupiah(entry.amount)} · {formatPercent(entry.pctBps)} · {formatRupiah(entry.payout)}
          </p>
          <p className={cn("text-sm font-semibold", reached ? "text-ok-text" : "text-ink-muted")}>
            {reached
              ? net > 0
                ? "untung"
                : "balik modal"
              : `kurang ${target - entry.correctCount} pasangan untuk balik modal`}
          </p>
        </div>
        <p
          aria-live="polite"
          className="tnum text-ink shrink-0 text-center text-[40px] leading-none font-bold"
        >
          {entry.correctCount}
          <span className="text-ink-muted block text-sm font-medium">pasangan</span>
        </p>
      </button>
    </li>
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
        <p className="money text-ink-muted shrink-0 text-base font-medium">
          Bid {formatRupiah(entry.amount)}
        </p>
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
        <p
          aria-live="polite"
          className="tnum text-ink min-w-0 flex-1 text-center text-[40px] leading-none font-bold"
        >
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
          {reached
            ? net > 0
              ? "untung"
              : "balik modal"
            : `kurang ${target - entry.correctCount} benar untuk balik modal`}
        </span>
      </p>
    </li>
  );
}
