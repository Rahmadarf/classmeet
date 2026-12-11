"use client";

import type { IDetectedBarcode, IScannerError } from "@yudiel/react-qr-scanner";
import { AlertCircle, Ban, Check, Flag, Play, Timer, Undo2, Users, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  cancelLobby,
  claimPrize,
  closeRound,
  endEarly,
  joinPos,
  leavePos,
  pickWinner,
  startRound,
  undoWinner,
} from "@/app/guard/pos-actions";
import { AlarmControl } from "@/components/guard/alarm-control";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useQrPasteEnabled } from "@/lib/auth/use-qr-paste";
import { useRoundAlarm } from "@/lib/guard/use-round-alarm";
import { isNetworkError } from "@/lib/errors";
import { splitPostName } from "@/lib/guard/data";
import { useTick } from "@/lib/hooks/use-tick";
import { formatClock, remainingMs } from "@/lib/judi/cards";
import { formatRupiah } from "@/lib/money";
import { parseTeamQr } from "@/lib/qr";
import { qk } from "@/lib/query/keys";
import { must, pollOptions, seed } from "@/lib/query/options";
import { fetchRallyState } from "@/lib/rally/data";
import {
  claimedCount,
  derivePhase,
  nextPlace,
  placedCount,
  placeTag,
  type RallyPhase,
  type RallyResult,
  type RallyRound,
  type RallyState,
  type RallyTeam,
} from "@/lib/rally/round";
import type { ActionResult } from "@/lib/schemas/common";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

/**
 * Papan penjaga pos rally biasa (ronde; scripts/sql/pos-rounds.sql). Satu halaman, enam fase yang diturunkan dari keadaan server (`derivePhase`):
 *   lobi     : scanner aktif; tiap tim memindai kartunya untuk mengambil slot; penjaga bisa mengeluarkan tim yang tidak jadi bermain.
 *   penuh    : kuota terpenuhi; pos otomatis Tidak tersedia, scanner mati, penjaga menekan Mulai (hanya bisa saat penuh).
 *   berjalan : hitung mundur dari jam SERVER; penjaga boleh mengakhiri lebih awal.
 *   waktu habis : penjaga mengetuk tim juara berurutan dari Juara 1 (bisa diurungkan).
 *   klaim    : juara lengkap; scanner aktif lagi, tiap tim juara memindai ulang kartunya untuk menerima hadiah; ronde menutup di klaim terakhir.
 * Tidak ada saklar Tersedia/Tidak tersedia dan tidak ada nominal manual: semua aturan (kuota, urutan, uang) ada di database.
 *
 * KEAMANAN: isi QR adalah kredensial tim. Hanya bagian rahasia (`token`) yang dikirim ke server, hidup sebagai variabel lokal di `handle()`,
 * dan tidak masuk state, log, atau URL.
 */

const POLL_MS = 5_000;
const POLL_RUNNING_MS = 3_000;
const COOLDOWN_MS = 1_500;
const MESSAGE_MS = 6_000;

const MSG_UNKNOWN = "Kartu tidak dikenali. Coba lagi atau minta bantuan panitia.";
const MSG_NETWORK = "Koneksi bermasalah. Coba lagi sebentar lagi.";
const MSG_CAMERA = "Kamera tidak bisa dipakai. Izinkan kamera untuk halaman ini, atau hubungi panitia.";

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

const BANNER: Partial<Record<RallyPhase, string>> = {
  unconfigured: "Pos ini belum punya aturan (kuota tim, batas waktu, hadiah). Minta admin mengaturnya di /admin/posts.",
  inactive: "Game belum berjalan. Tim belum bisa mengambil slot.",
};

const failText = (res: Extract<ActionResult<RallyResult>, { ok: false }>) =>
  res.retryable ? MSG_NETWORK : res.code === "team_not_found" ? MSG_UNKNOWN : res.message;

type Confirm = "cancel" | "early" | "close" | { leave: RallyTeam };

export function PosBoard({ initial }: { initial: RallyState }) {
  const supabase = useMemo(() => createClient(), []);
  const queryClient = useQueryClient();
  const key = qk.rally.guard;
  const stateQ = useQuery({
    queryKey: key,
    queryFn: () => must(fetchRallyState(supabase), "rally"),
    ...pollOptions(POLL_MS),
    // lebih rapat selama ronde berjalan (timer dan juara)
    refetchInterval: (q) => (q.state.data?.round?.status === "running" ? POLL_RUNNING_MS : POLL_MS),
    ...seed(initial),
  });
  const state = stateQ.data;
  const fetchedAt = stateQ.dataUpdatedAt;
  const round = state.round;
  const running = round !== null && round.status === "running";

  // Hitung mundur dari jam server: `endsAt` dan `serverNowMs` saat data diambil, jam peramban hanya untuk selisih.
  const now = useTick(250, running);
  const remaining = round && running ? remainingMs(round.endsAt, state.serverNowMs, fetchedAt, now ?? fetchedAt) : null;
  const phase = derivePhase(state, remaining);
  // Alarm waktu habis (bunyi + getar + layar tetap menyala; push ke HP di server): tanpa tampilan tambahan.
  useRoundAlarm({
    phase,
    roundId: round?.id ?? null,
    hasTimer: round !== null && round.durationSec !== null,
    remainingMs: remaining,
    durationSec: round?.durationSec ?? null,
    placed: round ? placedCount(round) : 0,
  });

  const [busy, setBusy] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<IScannerError | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const pasteEnabled = useQrPasteEnabled();

  const scanning = phase === "lobby" || phase === "claiming";
  const busyScan = useRef(false);
  const timers = useRef<number[]>([]);
  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((t) => window.clearTimeout(t));
  }, []);

  const release = useCallback(() => {
    // Jeda singkat: kartu yang sama masih di depan kamera jangan langsung terbaca lagi.
    later(() => {
      busyScan.current = false;
    }, COOLDOWN_MS);
  }, [later]);

  const show = useCallback(
    (tone: "ok" | "error", text: string) => {
      // Sukses = toast (sama dengan notifikasi sukses di halaman admin); galat tetap kotak merah di halaman sampai hilang sendiri.
      if (tone === "ok") {
        toast.success(text);
        return;
      }
      setMessage(text);
      later(() => setMessage((m) => (m === text ? null : m)), MESSAGE_MS);
    },
    [later],
  );

  const apply = useCallback(
    (res: ActionResult<RallyResult>): RallyResult | null => {
      if (!res.ok) return null;
      queryClient.setQueryData(key, res.data.state);
      return res.data;
    },
    [queryClient, key],
  );

  // ---------- pindai kartu: ambil slot (lobi) atau klaim hadiah (klaim) ----------
  const handle = useCallback(
    async (raw: string) => {
      const qr = parseTeamQr(raw);
      if (!qr) {
        show("error", MSG_UNKNOWN);
        release();
        return;
      }
      setResolving(true);
      try {
        if (phase === "claiming") {
          const res = await claimPrize({ token: qr.token });
          const data = apply(res);
          if (data?.claim) {
            setMessage(null);
            // Toast sama dengan notifikasi sukses di halaman admin (garis hijau + centang), lebar menyesuaikan ponsel.
            toast.success(`${data.claim.teamName} · ${placeTag(data.claim.place)}`, {
              description: `+${formatRupiah(data.claim.amount)} · saldo ${formatRupiah(data.claim.cash)}`,
            });
          } else if (!res.ok) {
            show("error", failText(res));
            void stateQ.refetch();
          }
        } else {
          const res = await joinPos({ token: qr.token });
          const data = apply(res);
          if (data?.team) {
            const r = data.state.round;
            const slot = r ? `${r.teams.length}/${r.maxTeams}` : "";
            show("ok", data.already ? `${data.team.teamName} sudah ada di ronde ini.` : `${data.team.teamName} mengambil slot (${slot}).`);
          } else if (!res.ok) {
            show("error", failText(res));
            void stateQ.refetch();
          }
        }
      } catch (error) {
        show("error", isNetworkError(error) ? MSG_NETWORK : MSG_UNKNOWN);
      } finally {
        setResolving(false);
      }
      release();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [phase, apply, release, show, later],
  );

  const submitRaw = useCallback(
    (raw: string) => {
      if (busyScan.current || !scanning) return;
      busyScan.current = true;
      void handle(raw);
    },
    [handle, scanning],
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
    show("error", MSG_UNKNOWN);
    release();
  }, [release, show]);

  // ---------- aksi penjaga ----------
  const run = useCallback(
    async (task: () => Promise<ActionResult<RallyResult>>, okText?: (r: RallyResult) => string | null) => {
      if (busy) return false;
      setBusy(true);
      try {
        const res = await task();
        const data = apply(res);
        if (data) {
          const text = okText?.(data);
          if (text) show("ok", text);
          return true;
        }
        if (!res.ok) {
          show("error", failText(res));
          void stateQ.refetch();
        }
        return false;
      } catch {
        show("error", MSG_NETWORK);
        return false;
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, apply, show],
  );

  const runConfirmed = async (task: () => Promise<ActionResult<RallyResult>>, okText?: (r: RallyResult) => string | null) => {
    setConfirmError(null);
    if (busy) return;
    setBusy(true);
    try {
      const res = await task();
      const data = apply(res);
      if (data) {
        setConfirm(null);
        const text = okText?.(data);
        if (text) show("ok", text);
      } else if (!res.ok) {
        setConfirmError(failText(res));
        void stateQ.refetch();
      }
    } catch {
      setConfirmError(MSG_NETWORK);
    } finally {
      setBusy(false);
    }
  };

  const { number, title, label } = splitPostName(state.post.name);
  const teams = round?.teams ?? [];
  const maxTeams = round?.maxTeams ?? state.post.maxTeams ?? 0;
  const filled = teams.length;
  const next = round ? nextPlace(round) : null;
  const placed = round ? placedCount(round) : 0;
  const claimed = round ? claimedCount(round) : 0;
  const unclaimed = round ? Math.max(0, round.winnerSlots - claimed) : 0;
  const prizes = round?.prizeAmounts ?? state.post.prizeAmounts ?? [];
  const hasActions =
    phase === "full" ||
    phase === "running" ||
    phase === "claiming" ||
    phase === "judging" ||
    (phase === "lobby" && filled > 0);
  const noTimer = state.post.configured && state.post.durationSec === null;
  const minutes = state.post.durationSec ? Math.round(state.post.durationSec / 60) : null;

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-ink min-w-0 text-[26px] leading-[1.15] font-bold tracking-tight text-balance">
            {number ? title : state.post.name}
          </h1>
          {label ? (
            <p className="text-brand-text shrink-0 text-[13px] font-semibold tracking-[0.12em] uppercase">{label}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <p
            className={cn(
              "rounded-control px-3 py-1 text-sm font-semibold",
              state.post.open ? "bg-ok/15 text-ok-text" : "bg-bad/15 text-bad-text",
            )}
          >
            {state.post.open ? "Tersedia" : "Tidak tersedia"} · otomatis
          </p>
          {state.post.configured ? (
            <p className="rounded-control bg-tint text-brand-text px-3 py-1 text-sm font-semibold">
              {maxTeams} tim · {noTimer ? "tanpa timer" : `${minutes} menit`}
            </p>
          ) : null}
          {state.gameState === "paused" ? (
            <p className="rounded-control bg-accent/20 text-accent-text px-3 py-1 text-sm font-semibold">Game dijeda</p>
          ) : null}
        </div>
        <AlarmControl />
      </div>

      {BANNER[phase] ? (
        <p role="status" className="rounded-panel border-accent bg-accent/12 text-ink border px-4 py-3 text-base font-semibold">
          {state.gameState === "finished" ? "Game sudah selesai. Ronde baru tidak bisa dimulai." : BANNER[phase]}
        </p>
      ) : null}

      {/* ---------- scanner / panel fase ---------- */}
      {scanning ? (
        <ScannerPanel
          phase={phase}
          cameraError={cameraError}
          onError={setCameraError}
          onScan={onScan}
          resolving={resolving}
        />
      ) : null}
      {phase === "full" ? (
        <div role="status" className="rounded-panel bg-card shadow-card border-line flex flex-col items-center gap-2 border px-5 py-6 text-center">
          <Users className="text-brand-text size-10" aria-hidden />
          <p className="text-ink text-xl font-bold">Slot penuh · scanner nonaktif</p>
          <p className="text-ink-muted text-base">Semua {maxTeams} tim sudah masuk. Tekan Mulai untuk memulai permainan.</p>
        </div>
      ) : null}

      {phase === "running" && round ? <Clock ms={remaining} /> : null}
      {phase === "judging" && round ? (
        <div role="status" className="rounded-panel bg-accent/12 border-accent flex flex-col gap-1 border px-4 py-3">
          <p className="text-ink flex items-center gap-2 text-xl font-bold">
            <Flag className="size-6" aria-hidden /> {round.durationSec === null ? "Permainan berjalan" : "Waktu habis"}
          </p>
          <p className="text-ink-muted text-base">
            {round.durationSec === null
              ? "Tanpa timer. Ketuk tim sesuai urutan finis, mulai dari yang tiba duluan (#1)."
              : "Ketuk tim juara berurutan, mulai dari #1."}
            {next ? (
              <>
                {" "}
                Berikutnya: <strong className="text-ink">{placeTag(next)}</strong> ({formatRupiah(round.prizeAmounts[next - 1])}).
              </>
            ) : null}
          </p>
        </div>
      ) : null}
      <div aria-live="polite" className="min-h-0">
        {message ? (
          <div className="rounded-panel border-bad-text/40 bg-bad/16 text-bad-text flex items-start gap-3 border px-4 py-3 text-base">
            <AlertCircle className="mt-0.5 size-5 shrink-0" aria-hidden />
            <p className="font-semibold text-balance">{message}</p>
          </div>
        ) : null}
      </div>

      {stateQ.isError ? (
        <p role="status" className="text-ink-muted text-sm font-medium">
          Data belum diperbarui. Menampilkan data terakhir.
        </p>
      ) : null}

      {/* ---------- daftar tim / slot ---------- */}
      {state.post.configured && phase !== "unconfigured" ? (
        <section aria-label="Slot tim" className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-ink text-xl font-bold">
              {phase === "judging" || phase === "claiming" ? "Tim peserta" : "Slot tim"}
            </h2>
            <p className="text-ink-muted tnum text-base font-semibold">
              {filled}/{maxTeams}
            </p>
          </div>
          <TeamList
            round={round}
            maxTeams={maxTeams}
            phase={phase}
            busy={busy}
            onLeave={(t) => {
              setConfirmError(null);
              setConfirm({ leave: t });
            }}
            onPick={(t) => void run(() => pickWinner({ teamId: t.teamId }))}
          />
          {prizes.length > 0 ? (
            <p className="text-ink-muted text-sm">
              Hadiah: {prizes.map((p, i) => `${placeTag(i + 1)} ${formatRupiah(p)}`).join(" · ")}
            </p>
          ) : null}
        </section>
      ) : null}

      {scanning && pasteEnabled ? (
        <QrPasteDrop title="Pindai tanpa kamera" onRaw={submitRaw} onUnreadable={onUnreadable} disabled={false} />
      ) : null}

      {/* ---------- tombol aksi per fase: menempel di dasar layar supaya selalu terjangkau tanpa menggulir ---------- */}
      {hasActions ? (
        <div className="border-line bg-page/95 sticky bottom-0 z-20 -mx-5 mt-auto flex flex-col gap-2 border-t px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
          {phase === "full" ? (
            <Button
              size="lg"
              block
              loading={busy}
              onClick={() => void run(() => startRound(), () => "Permainan dimulai. Timer berjalan.")}
              className="min-h-14 text-xl font-bold"
            >
              <Play className="size-6" aria-hidden /> Mulai
            </Button>
          ) : null}
          {phase === "lobby" && filled > 0 ? (
            <Button size="lg" block disabled className="min-h-12">
              <Play className="size-5" aria-hidden /> Mulai (menunggu {filled}/{maxTeams} tim)
            </Button>
          ) : null}
          {(phase === "lobby" || phase === "full") && filled > 0 ? (
            <Button variant="danger" size="sm" block disabled={busy} onClick={() => { setConfirmError(null); setConfirm("cancel"); }}>
              <Ban className="size-4" aria-hidden /> Batalkan ronde
            </Button>
          ) : null}
          {phase === "running" ? (
            <Button variant="secondary" block disabled={busy} onClick={() => { setConfirmError(null); setConfirm("early"); }}>
              <Timer className="size-5" aria-hidden /> Akhiri lebih awal
            </Button>
          ) : null}
          {phase === "judging" && placed > 0 ? (
            <Button variant="secondary" block loading={busy} onClick={() => void run(() => undoWinner())}>
              <Undo2 className="size-5" aria-hidden /> Urungkan {placeTag(placed)}
            </Button>
          ) : null}
          {phase === "judging" ? (
            <Button variant="danger" size="sm" block disabled={busy} onClick={() => { setConfirmError(null); setConfirm("close"); }}>
              <X className="size-4" aria-hidden /> Tutup ronde
            </Button>
          ) : null}
          {phase === "claiming" ? (
            <Button variant="danger" block disabled={busy} onClick={() => { setConfirmError(null); setConfirm("close"); }}>
              <X className="size-5" aria-hidden /> Tutup ronde{unclaimed > 0 ? ` (${unclaimed} belum klaim)` : ""}
            </Button>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={confirm === "cancel"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Batalkan ronde?"
        description="Semua tim dilepas dari ronde ini dan slot kosong lagi. Tim boleh mengambil slot lagi dari awal."
        confirmLabel="Batalkan ronde"
        tone="danger"
        loading={busy}
        error={confirmError}
        onConfirm={() => void runConfirmed(() => cancelLobby(), () => "Ronde dibatalkan.")}
      />
      <ConfirmDialog
        open={confirm === "early"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Akhiri ronde lebih awal?"
        description="Waktu langsung habis. Setelah itu kamu menetapkan juara berurutan."
        confirmLabel="Akhiri sekarang"
        loading={busy}
        error={confirmError}
        onConfirm={() => void runConfirmed(() => endEarly(), () => "Waktu habis. Tetapkan juara.")}
      />
      <ConfirmDialog
        open={confirm === "close"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Tutup ronde?"
        description={
          phase === "judging"
            ? `Juara baru ditetapkan ${placed} dari ${round?.winnerSlots ?? 0}. Ronde ditutup sekarang; hadiah yang belum ditetapkan atau belum diambil hangus dan tidak bisa diambil lagi.`
            : unclaimed > 0
              ? `${unclaimed} juara belum menerima hadiah. Hadiah yang belum diambil hangus dan tidak bisa diambil lagi.`
              : "Semua hadiah sudah diambil."
        }
        confirmLabel="Tutup ronde"
        tone="danger"
        loading={busy}
        error={confirmError}
        onConfirm={() => void runConfirmed(() => closeRound(), () => "Ronde ditutup. Pos tersedia lagi.")}
      />
      <ConfirmDialog
        open={typeof confirm === "object" && confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Keluarkan tim dari pos?"
        description={
          <>
            <strong className="text-ink">{typeof confirm === "object" && confirm ? confirm.leave.teamName : ""}</strong> dikeluarkan dari ronde ini
            dan slotnya kosong lagi.
          </>
        }
        confirmLabel="Keluarkan"
        tone="danger"
        loading={busy}
        error={confirmError}
        onConfirm={() => {
          if (typeof confirm !== "object" || !confirm) return;
          const t = confirm.leave;
          void runConfirmed(() => leavePos({ teamId: t.teamId }), () => `${t.teamName} dikeluarkan.`);
        }}
      />
    </div>
  );
}

/** Kamera + bingkai bidik, dipakai saat lobi (ambil slot) dan klaim (juara scan ulang). */
function ScannerPanel({
  phase,
  cameraError,
  onError,
  onScan,
  resolving,
}: {
  phase: RallyPhase;
  cameraError: IScannerError | null;
  onError: (e: IScannerError) => void;
  onScan: (codes: IDetectedBarcode[]) => void;
  resolving: boolean;
}) {
  const hint = phase === "claiming" ? "Juara: pindai ulang kartu" : "Arahkan kamera ke QR kartu";
  return (
    <div
      role="group"
      aria-label="Pratinjau kamera"
      className="rounded-panel bg-card shadow-card border-cyan-text relative h-[min(34svh,340px)] min-h-[200px] w-full shrink-0 overflow-hidden border-[3px]"
    >
      {!cameraError ? (
        <Scanner
          onScan={onScan}
          onError={onError}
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
          <AlertCircle className="text-bad-text size-14" aria-hidden />
          <p className="text-ink-muted text-base font-medium">{MSG_CAMERA}</p>
        </div>
      )}
      {!cameraError ? (
        <>
          {/* Bingkai bidik: persegi sungguhan (aspect-square, tinggi relatif terhadap panel) di tengah atas; teks petunjuk satu baris di bawahnya, tanpa menimpa sudut bingkai. */}
          <div aria-hidden className="absolute top-[44%] left-1/2 aspect-square h-[54%] -translate-x-1/2 -translate-y-1/2">
            <span className="border-cyan-text absolute top-0 left-0 size-7 rounded-tl-[16px] border-t-[3px] border-l-[3px]" />
            <span className="border-cyan-text absolute top-0 right-0 size-7 rounded-tr-[16px] border-t-[3px] border-r-[3px]" />
            <span className="border-cyan-text absolute bottom-0 left-0 size-7 rounded-bl-[16px] border-b-[3px] border-l-[3px]" />
            <span className="border-cyan-text absolute right-0 bottom-0 size-7 rounded-br-[16px] border-r-[3px] border-b-[3px]" />
          </div>
          <p role="status" className="bg-card/90 text-ink-muted absolute inset-x-4 bottom-3 truncate rounded-full px-4 py-1.5 text-center text-sm font-medium">
            {resolving ? "Membaca kartu…" : hint}
          </p>
        </>
      ) : null}
    </div>
  );
}

/** Hitung mundur besar; berhenti di 00:00 (ms null = belum ada data). */
function Clock({ ms }: { ms: number | null }) {
  if (ms === null) return null;
  const urgent = ms > 0 && ms <= 10_000;
  return (
    <div role="timer" aria-label="Sisa waktu ronde" className="rounded-panel bg-card shadow-card border-line flex items-center gap-3 border px-5 py-4">
      <Timer className={cn("size-10 shrink-0", urgent ? "text-bad-text" : "text-brand-text")} aria-hidden />
      <div>
        <p className={cn("tnum font-mono text-[56px] leading-none font-bold tracking-tight", urgent ? "text-bad-text" : "text-ink")}>
          {formatClock(ms)}
        </p>
        <p className="text-ink-muted text-sm font-medium">sisa waktu permainan</p>
      </div>
    </div>
  );
}

/**
 * Daftar slot/tim menurut fase. Lobi dan penuh: slot kosong + tombol Keluarkan. Berjalan: hanya tampil. Waktu habis: tiap tim jadi tombol
 * untuk ditetapkan juara berikutnya. Klaim: lencana juara, hadiah, dan status sudah/belum diterima.
 */
function TeamList({
  round,
  maxTeams,
  phase,
  busy,
  onLeave,
  onPick,
}: {
  round: RallyRound | null;
  maxTeams: number;
  phase: RallyPhase;
  busy: boolean;
  onLeave: (t: RallyTeam) => void;
  onPick: (t: RallyTeam) => void;
}) {
  const teams = round?.teams ?? [];
  const lobby = phase === "lobby" || phase === "full";
  const rows: (RallyTeam | null)[] = lobby ? Array.from({ length: maxTeams }, (_, i) => teams[i] ?? null) : teams;
  const canPick = phase === "judging" && round !== null && nextPlace(round) !== null;
  return (
    <ol className="flex flex-col gap-2">
      {rows.map((t, i) => (
        <li key={t?.teamId ?? `kosong-${i}`}>
          {t === null ? (
            <div className="rounded-control border-line text-ink-muted flex min-h-14 items-center gap-3 border border-dashed px-4 text-base">
              <span className="bg-tint text-ink-muted grid size-8 place-items-center rounded-full text-sm font-bold">{i + 1}</span>
              Slot kosong
            </div>
          ) : (
            <TeamRow team={t} index={i + 1} phase={phase} busy={busy} canPick={canPick} onLeave={onLeave} onPick={onPick} />
          )}
        </li>
      ))}
    </ol>
  );
}

function TeamRow({
  team,
  index,
  phase,
  busy,
  canPick,
  onLeave,
  onPick,
}: {
  team: RallyTeam;
  index: number;
  phase: RallyPhase;
  busy: boolean;
  canPick: boolean;
  onLeave: (t: RallyTeam) => void;
  onPick: (t: RallyTeam) => void;
}) {
  const badge =
    team.place !== null ? (
      <span className="bg-accent/25 text-accent-text tnum rounded-full px-2.5 py-0.5 text-sm font-bold">{placeTag(team.place)}</span>
    ) : null;
  const showPrize = team.prize !== null && (phase === "judging" || phase === "claiming");
  const showClaim = phase === "claiming" && team.place !== null;
  // Nama tim di baris sendiri (boleh turun baris, tidak terpotong); penanda juara, hadiah, dan status di baris kedua.
  const body = (
    <>
      <span className="bg-tint text-ink grid size-8 shrink-0 place-items-center self-start rounded-full text-sm font-bold">{index}</span>
      <span className="min-w-0 flex-1">
        <span className="text-ink block text-lg leading-snug font-semibold break-words">{team.teamName}</span>
        {badge || showPrize || showClaim ? (
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            {badge}
            {showPrize ? <span className="money text-ink-muted text-sm font-semibold">{formatRupiah(team.prize as number)}</span> : null}
            {showClaim ? (
              team.claimed ? (
                <span className="text-ok-text ml-auto flex items-center gap-1 text-sm font-bold">
                  <Check className="size-4" aria-hidden /> Diterima
                </span>
              ) : (
                <span className="text-bad-text ml-auto text-sm font-bold">Belum</span>
              )
            ) : null}
          </span>
        ) : null}
      </span>
    </>
  );
  if (phase === "judging") {
    const pickable = canPick && team.place === null;
    return (
      <button
        type="button"
        disabled={!pickable || busy}
        onClick={() => onPick(team)}
        aria-label={pickable ? `Tetapkan ${team.teamName} sebagai juara berikutnya` : team.teamName}
        className={cn(
          "rounded-control flex min-h-16 w-full items-center gap-3 border px-4 py-2.5 text-left transition-colors",
          pickable ? "border-brand-text bg-card hover:bg-soft active:bg-tint" : "border-line bg-tint/50",
        )}
      >
        {body}
      </button>
    );
  }
  return (
    <div className="rounded-control border-line bg-card flex min-h-14 items-center gap-3 border px-4 py-2.5">
      {body}
      {phase === "lobby" || phase === "full" ? (
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => onLeave(team)} aria-label={`Keluarkan ${team.teamName}`}>
          <X className="size-4" aria-hidden /> Keluarkan
        </Button>
      ) : null}
    </div>
  );
}
