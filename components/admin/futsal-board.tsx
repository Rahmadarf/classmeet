"use client";

import { Coins, Eraser, FileUp, GitBranch, Plus, RotateCcw, Trash2, Trash } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  deleteAllFutsal,
  generateKnockout,
  reopenMatch,
  resetFutsal,
  setCoinOrder,
} from "@/app/admin/futsal/actions";
import { deleteMatch } from "@/lib/futsal/actions";
import { FutsalImportDialog } from "@/components/admin/futsal-import-dialog";
import { FutsalMatchDialog } from "@/components/admin/futsal-match-dialog";
import { CardTally } from "@/components/futsal/card-tally";
import { MatchControlList } from "@/components/futsal/match-control";
import { StandingsTable } from "@/components/futsal/standings-table";
import { useFutsalBoard } from "@/components/futsal/use-futsal-board";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { useRealtime } from "@/lib/query/use-realtime";
import { createClient } from "@/lib/supabase/client";
import { formatRupiah } from "@/lib/money";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconButton } from "@/components/ui/icon-button";
import { fetchFutsalSanctions } from "@/lib/futsal/data";
import {
  SANCTION_FIRST_YELLOW,
  SANCTION_RED,
  SANCTION_SECOND_YELLOW,
  FUTSAL_PRIZES,
  type TeamSanction,
} from "@/lib/futsal/sanctions";
import {
  coinTossGroups,
  groupTitle,
  matchTitle,
  type FutsalBoard,
  type FutsalMatch,
  type TeamOption,
} from "@/lib/futsal/standings";
import type { ActionResult } from "@/lib/schemas/common";

/**
 * Futsal (admin): impor jadwal dari Google Sheet, kelola pertandingan (tambah, hapus, buka ulang yang selesai untuk koreksi), kontrol live yang sama dengan
 * halaman PIC, klasemen per grup (A dan B), undian lempar koin untuk tim yang sama persis, dan daftar pemain terkena kartu. Berubah lewat sinyal realtime `futsal`.
 * Klasemen: menang 3, seri 1, kalah 0, WO −1 → poin → selisih gol → kartu tersedikit → lempar koin; hanya pertandingan fase grup yang Selesai dihitung.
 */
export function FutsalAdminBoard({
  initial,
  teams,
  initialSanctions,
}: {
  initial: FutsalBoard;
  teams: TeamOption[];
  initialSanctions: TeamSanction[];
}) {
  const { data: board, stale, refresh: refreshBoard } = useFutsalBoard("admin-futsal", initial);
  // Sanksi uang per kartu (admin saja): diambil terpisah dan ikut tersegarkan oleh sinyal realtime `futsal`.
  const supabase = useMemo(() => createClient(), []);
  const { data: sanctions, refresh: refreshSanctions } = useLivePage({
    key: qk.admin("futsal-sanctions"),
    label: "futsal-sanctions",
    initial: initialSanctions,
    pollMs: 15_000,
    fetch: () => fetchFutsalSanctions(supabase),
  });
  useRealtime("admin-futsal-sanctions", [
    { event: "*", table: "futsal", onEvent: () => void refreshSanctions() },
  ]);
  const refresh = async () => {
    await Promise.all([refreshBoard(), refreshSanctions()]);
  };
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [bracket, setBracket] = useState(false);
  const [bracketBusy, setBracketBusy] = useState(false);
  const [bracketError, setBracketError] = useState<string | null>(null);
  // Dua aksi berbahaya yang berbeda: "reset" = kosongkan HASIL (jadwal dan grup tetap), "delete" = HAPUS SEMUA pertandingan (mulai dari nol). Keduanya diketik untuk konfirmasi.
  const [danger, setDanger] = useState<"reset" | "delete" | null>(null);
  const [dangerText, setDangerText] = useState("");
  const [dangerBusy, setDangerBusy] = useState(false);
  const [dangerError, setDangerError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ kind: "delete" | "reopen"; match: FutsalMatch } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finished = board.matches.filter((m) => m.status === "finished");
  const running = board.matches.filter((m) => m.status !== "finished");
  const scheduled = board.matches.filter((m) => m.status === "scheduled");

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    const call = pending.kind === "delete" ? deleteMatch : reopenMatch;
    const res = await call({ matchId: pending.match.id }).catch((): ActionResult => ({
      ok: false,
      message: "Koneksi bermasalah. Coba lagi.",
      code: null,
      retryable: true,
    }));
    setBusy(false);
    if (res.ok) {
      toast.success(pending.kind === "delete" ? "Pertandingan dihapus." : "Pertandingan dibuka ulang.");
      setPending(null);
    } else {
      setError(res.message);
    }
    void refresh();
  };

  const failure = (): ActionResult<never> => ({
    ok: false,
    message: "Koneksi bermasalah. Coba lagi.",
    code: null,
    retryable: true,
  });
  const runDanger = async () => {
    if (!danger) return;
    setDangerBusy(true);
    setDangerError(null);
    let message: string | null = null;
    let error: string | null = null;
    if (danger === "reset") {
      const res = await resetFutsal().catch(failure);
      if (res.ok)
        message = `Hasil di-reset: ${res.data.matches} pertandingan kembali terjadwal, ${res.data.cards} kartu dan ${res.data.knockout} babak gugur dihapus.`;
      else error = res.message;
    } else {
      const res = await deleteAllFutsal().catch(failure);
      if (res.ok)
        message = `Semua data futsal dihapus: ${res.data.matches} pertandingan dan ${res.data.cards} kartu.`;
      else error = res.message;
    }
    setDangerBusy(false);
    if (message) {
      toast.success(message);
      setDanger(null);
      setDangerText("");
    } else {
      setDangerError(error);
    }
    void refresh();
  };

  // Ada yang bisa di-reset: hasil (skor/status), kartu, atau babak gugur.
  const hasResults =
    board.cards.length > 0 ||
    board.matches.some(
      (m) =>
        m.phase !== "group" || m.status !== "scheduled" || m.goalsA > 0 || m.goalsB > 0 || m.woSide !== null,
    ) ||
    board.groups.some((g) => g.rows.some((r) => r.coinOrder !== null));

  // Bracket otomatis: langkah 1 (semifinal dari klasemen grup) bila belum ada semifinal; langkah 2 (final + juara 3) bila kedua semifinal sudah ada.
  const semis = board.matches.filter((m) => m.phase === "semifinal");
  const hasKnockoutLate = board.matches.some((m) => m.phase === "third" || m.phase === "final");
  const hasGroupMatches = board.matches.some((m) => m.phase === "group");
  const bracketStage: "semifinal" | "final" | null =
    semis.length === 0 && hasGroupMatches
      ? "semifinal"
      : semis.length === 2 && !hasKnockoutLate
        ? "final"
        : null;

  const runBracket = async () => {
    setBracketBusy(true);
    setBracketError(null);
    const res = await generateKnockout().catch((): ActionResult<never> => ({
      ok: false,
      message: "Koneksi bermasalah. Coba lagi.",
      code: null,
      retryable: true,
    }));
    setBracketBusy(false);
    if (res.ok) {
      toast.success(
        res.data.stage === "semifinal"
          ? "Semifinal 1 dan 2 dibuat dari klasemen grup."
          : "Final dan perebutan juara 3 dibuat.",
      );
      setBracket(false);
    } else {
      setBracketError(res.message);
    }
    void refresh();
  };

  const duel = (m: FutsalMatch) => `${m.teamA.name} vs ${m.teamB.name}`;

  return (
    <>
      <PageHeader
        eyebrow="Lomba hari ke-4"
        title="Futsal"
        subtitle="Jadwal, skor, WO, kartu pemain, dan klasemen per grup otomatis."
        actions={
          <>
            {stale ? <Chip tone="bad">Data lama</Chip> : null}
            <Button variant="secondary" onClick={() => setImporting(true)}>
              <FileUp className="size-5" aria-hidden />
              Impor jadwal
            </Button>
            {bracketStage ? (
              <Button
                onClick={() => {
                  setBracketError(null);
                  setBracket(true);
                }}
              >
                <GitBranch className="size-5" aria-hidden />
                {bracketStage === "semifinal" ? "Buat semifinal" : "Buat final & juara 3"}
              </Button>
            ) : null}
            <Button
              variant="danger"
              onClick={() => {
                setDangerError(null);
                setDangerText("");
                setDanger("reset");
              }}
              disabled={!hasResults}
            >
              <Eraser className="size-5" aria-hidden />
              Reset hasil
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setDangerError(null);
                setDangerText("");
                setDanger("delete");
              }}
              disabled={board.matches.length === 0 && board.groups.length === 0}
            >
              <Trash className="size-5" aria-hidden />
              Hapus semua
            </Button>
            <IconButton
              icon={Plus}
              size="icon"
              label="Tambah pertandingan"
              onClick={() => setCreating(true)}
            />
          </>
        }
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,520px)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          <h2 className="text-ink text-2xl font-semibold">Pertandingan berjalan</h2>
          <MatchControlList matches={running} onChanged={() => void refresh()} />
          {scheduled.length > 0 ? (
            <details className="bg-card rounded-panel border-line border p-3">
              <summary className="text-ink cursor-pointer text-base font-semibold">
                Jadwal ({scheduled.length} belum mulai)
              </summary>
              <ul className="mt-2 flex flex-col gap-2" aria-label="Pertandingan terjadwal">
                {scheduled.map((m) => (
                  <li
                    key={m.id}
                    className="bg-field rounded-row flex items-center justify-between gap-3 px-4 py-2"
                  >
                    <span className="min-w-0">
                      <span className="text-ink block truncate text-base">{duel(m)}</span>
                      <span className="text-ink-muted block truncate text-xs">
                        {m.matchNo ? `#${m.matchNo} · ` : ""}
                        {matchTitle(m)}
                        {m.slot ? ` · ${m.slot}` : ""}
                      </span>
                    </span>
                    <IconButton
                      size="iconSm"
                      variant="danger"
                      icon={Trash2}
                      label={`Hapus ${duel(m)}`}
                      tooltip="Hapus pertandingan"
                      onClick={() => {
                        setError(null);
                        setPending({ kind: "delete", match: m });
                      }}
                    />
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            <CardHeader eyebrow="Real-time" title="Klasemen fase grup" />
            <StandingsTable groups={board.groups} />
          </Card>

          <CoinTossCard groups={board.groups} onChanged={() => void refresh()} />

          <SanctionsCard rows={sanctions} />

          <Card>
            <CardHeader eyebrow="Selesai" title={`Hasil (${finished.length})`} />
            {finished.length === 0 ? (
              <p className="text-ink-muted text-base">Belum ada pertandingan selesai.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {finished.map((m) => (
                  <li key={m.id} className="bg-field rounded-row flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-ink text-base font-semibold break-words">
                        {m.teamA.name} {m.goalsA}–{m.goalsB} {m.teamB.name}
                        {m.woSide ? (
                          <span className="text-bad-text ml-2 text-xs font-semibold">
                            WO {m.woSide === "a" ? m.teamA.name : m.teamB.name}
                          </span>
                        ) : null}
                      </p>
                      <p className="text-ink-muted text-sm">
                        {matchTitle(m)}
                        {m.matchNo ? ` · #${m.matchNo}` : ""}
                      </p>
                    </div>
                    <IconButton
                      size="iconSm"
                      variant="secondary"
                      icon={RotateCcw}
                      label={`Buka ulang ${duel(m)}`}
                      tooltip="Buka ulang untuk koreksi"
                      onClick={() => {
                        setError(null);
                        setPending({ kind: "reopen", match: m });
                      }}
                    />
                    <IconButton
                      size="iconSm"
                      variant="danger"
                      icon={Trash2}
                      label={`Hapus ${duel(m)}`}
                      tooltip="Hapus pertandingan (klasemen dihitung ulang)"
                      onClick={() => {
                        setError(null);
                        setPending({ kind: "delete", match: m });
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader eyebrow="Per pemain" title="Kartu" />
            {board.cards.length === 0 ? (
              <p className="text-ink-muted text-base">Belum ada kartu.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {board.cards.map((c) => (
                  <li key={c.memberId} className="bg-field rounded-row flex items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-ink truncate text-base font-semibold">{c.player}</p>
                      <p className="text-ink-muted truncate text-sm">{c.teamName}</p>
                    </div>
                    <span className="text-ink text-base font-semibold tabular-nums">
                      <CardTally yellow={c.yellow} red={c.red} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <FutsalMatchDialog
        open={creating}
        teams={teams}
        onOpenChange={setCreating}
        onDone={() => {
          toast.success("Pertandingan ditambahkan.");
          void refresh();
        }}
      />
      <FutsalImportDialog
        open={importing}
        onOpenChange={setImporting}
        onDone={() => {
          void refresh();
        }}
      />
      <ConfirmDialog
        open={bracket}
        onOpenChange={(o) => {
          if (!o) {
            setBracket(false);
            setBracketError(null);
          }
        }}
        title={
          bracketStage === "final"
            ? "Buat final dan perebutan juara 3?"
            : "Buat semifinal dari klasemen grup?"
        }
        description={
          bracketStage === "final" ? (
            <>
              Final: pemenang Semifinal 1 (Home) vs pemenang Semifinal 2 (Away). Perebutan juara 3: yang kalah
              di Semifinal 2 (Home) vs yang kalah di Semifinal 1 (Away). Kedua semifinal harus sudah selesai
              dan punya pemenang.
            </>
          ) : (
            <>
              Semifinal 1: juara Grup A (Home) vs runner-up Grup B (Away). Semifinal 2: juara Grup B (Home) vs
              runner-up Grup A (Away). Syarat: semua pertandingan fase grup selesai, dan peringkat 1–3 tiap
              grup tidak sama persis (kalau sama, isi dulu kartu Lempar koin).
            </>
          )
        }
        confirmLabel="Buat"
        loading={bracketBusy}
        error={bracketError}
        onConfirm={() => void runBracket()}
      />
      <ConfirmDialog
        open={danger !== null}
        onOpenChange={(o) => {
          if (!o) {
            setDanger(null);
            setDangerText("");
            setDangerError(null);
          }
        }}
        title={danger === "delete" ? "Hapus SEMUA pertandingan futsal?" : "Reset hasil pertandingan futsal?"}
        description={
          danger === "delete" ? (
            <>
              Semua <strong className="text-ink">{board.matches.length} pertandingan</strong> (jadwal), kartu,
              grup, dan urutan lempar koin dihapus; mulai dari nol. Tim dan daftar pemain tidak terhapus.
              Setelah itu impor jadwal lagi. Ini tidak bisa dibatalkan.
            </>
          ) : (
            <>
              Skor, hasil, WO, kartu, dan urutan lempar koin dikosongkan; semua pertandingan fase grup kembali{" "}
              <strong className="text-ink">Terjadwal</strong>, dan semifinal/final yang sudah dibuat dihapus.{" "}
              <strong className="text-ink">Jadwal pertandingan, grup, tim, dan pemain tetap ada.</strong> Ini
              tidak bisa dibatalkan.
            </>
          )
        }
        confirmLabel={danger === "delete" ? "Hapus semua" : "Reset hasil"}
        tone="danger"
        loading={dangerBusy}
        error={dangerError}
        confirmDisabled={dangerText.trim().toUpperCase() !== (danger === "delete" ? "HAPUS" : "RESET")}
        onConfirm={() => void runDanger()}
      >
        <label className="mt-3 flex flex-col gap-1.5">
          <span className="text-ink text-base font-semibold">
            Ketik <strong>{danger === "delete" ? "HAPUS" : "RESET"}</strong> untuk melanjutkan
          </span>
          <input
            value={dangerText}
            onChange={(e) => setDangerText(e.target.value)}
            autoComplete="off"
            disabled={dangerBusy}
            className="rounded-control border-line bg-field text-ink focus:border-brand-text min-h-12 w-full border px-4 text-lg"
          />
        </label>
      </ConfirmDialog>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(o) => {
          if (!o) {
            setPending(null);
            setError(null);
          }
        }}
        title={pending?.kind === "delete" ? "Hapus pertandingan?" : "Buka ulang pertandingan?"}
        description={
          pending?.kind === "delete" ? (
            <>
              {duel(pending.match)}
              {pending.match.status === "finished"
                ? ` (${pending.match.goalsA}–${pending.match.goalsB})`
                : ""}{" "}
              dihapus beserta kartunya
              {pending.match.status === "finished" ? "; klasemen dihitung ulang" : ""}. Tidak bisa dibatalkan.
            </>
          ) : pending ? (
            <>
              {pending.match.teamA.name} {pending.match.goalsA}–{pending.match.goalsB}{" "}
              {pending.match.teamB.name} kembali berjalan untuk dikoreksi. Poinnya ditarik dari klasemen
              sampai kamu menekan Selesai lagi.
            </>
          ) : null
        }
        confirmLabel={pending?.kind === "delete" ? "Hapus" : "Buka ulang"}
        tone={pending?.kind === "delete" ? "danger" : undefined}
        loading={busy}
        error={error}
        onConfirm={() => void confirm()}
      />
    </>
  );
}

/**
 * Kriteria 4 juknis: lempar koin. Hanya tampil bila ada tim yang SAMA PERSIS pada poin, selisih gol, dan kartu (atau urutan koin sudah diisi).
 * Admin mengisi urutan hasil undian (1 = peringkat lebih baik) per tim; urutan itu dipakai klasemen.
 */
function CoinTossCard({ groups, onChanged }: { groups: FutsalBoard["groups"]; onChanged: () => void }) {
  const [busyTeam, setBusyTeam] = useState<string | null>(null);
  const sets = groups.flatMap((g) =>
    coinTossGroups(g.rows)
      .map((tied) => ({ grp: g.grp, tied }))
      .concat(
        // tim yang urutan koinnya sudah diisi tetap ditampilkan (supaya bisa diubah/dikosongkan) walau sudah tidak sama persis
        g.rows.some((r) => r.coinOrder !== null) && coinTossGroups(g.rows).length === 0
          ? [{ grp: g.grp, tied: g.rows.filter((r) => r.coinOrder !== null) }]
          : [],
      ),
  );
  if (sets.length === 0) return null;

  const choose = async (teamId: string, value: string) => {
    setBusyTeam(teamId);
    const res = await setCoinOrder({ teamId, order: value === "" ? null : Number(value) }).catch(
      (): ActionResult => ({
        ok: false,
        message: "Koneksi bermasalah. Coba lagi.",
        code: null,
        retryable: true,
      }),
    );
    setBusyTeam(null);
    if (res.ok) toast.success("Urutan lempar koin disimpan.");
    else toast.error(res.message);
    onChanged();
  };

  return (
    <Card>
      <CardHeader eyebrow="Kriteria 4" title="Lempar koin" />
      <p className="text-ink-muted mb-3 text-sm">
        Tim di bawah sama persis pada poin, selisih gol, dan kartu. Isi urutan hasil lempar koin (1 =
        peringkat lebih baik); klasemen langsung mengikutinya.
      </p>
      <div className="flex flex-col gap-4">
        {sets.map((s, i) => (
          <div key={`${s.grp}-${i}`} className="flex flex-col gap-2">
            <p className="text-ink flex items-center gap-2 text-base font-semibold">
              <Coins className="size-5" aria-hidden />
              {groupTitle(s.grp)}
            </p>
            <ul className="flex flex-col gap-2">
              {s.tied.map((r) => (
                <li key={r.teamId} className="bg-field rounded-row flex items-center gap-3 px-4 py-2">
                  <span className="text-ink min-w-0 flex-1 truncate text-base font-semibold">{r.name}</span>
                  <label className="text-ink-muted flex items-center gap-2 text-sm">
                    Urutan
                    <select
                      value={r.coinOrder === null ? "" : String(r.coinOrder)}
                      disabled={busyTeam === r.teamId}
                      onChange={(e) => void choose(r.teamId, e.target.value)}
                      className="rounded-control border-line bg-card text-ink min-h-10 border px-2 text-base"
                    >
                      <option value="">–</option>
                      {Array.from({ length: Math.max(s.tied.length, 2) }, (_, n) => n + 1).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Card>
  );
}

/**
 * Sanksi uang per kartu (sheet Day 4 Futsal): kuning pertama pemain Rp250.000, kuning kedua pemain Rp350.000, merah langsung Rp400.000. Panitia memotongnya
 * dari hadiah tim (juara 1 Rp1.500.000, 2 Rp750.000, 3 Rp400.000). Tidak mengubah saldo trading.
 */
function SanctionsCard({ rows }: { rows: TeamSanction[] }) {
  const grand = rows.reduce((n, r) => n + r.total, 0);
  return (
    <Card>
      <CardHeader eyebrow="Potongan hadiah" title="Sanksi kartu" />
      {rows.length === 0 ? (
        <p className="text-ink-muted text-base">Belum ada kartu, jadi belum ada sanksi.</p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Sanksi kartu per tim">
          {rows.map((r) => (
            <li
              key={r.teamId}
              className="bg-field rounded-row flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3"
            >
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-ink text-base font-semibold break-words">{r.name}</p>
                <p className="text-ink-muted text-sm">
                  {[
                    r.firstYellow > 0 ? `${r.firstYellow} kuning` : null,
                    r.secondYellow > 0 ? `${r.secondYellow} kuning kedua` : null,
                    r.red > 0 ? `${r.red} merah` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <p className="money text-bad-text text-lg font-bold">−{formatRupiah(r.total)}</p>
            </li>
          ))}
        </ul>
      )}
      <p className="text-ink-muted mt-3 text-sm">
        Kuning pertama pemain {formatRupiah(SANCTION_FIRST_YELLOW)}, kuning kedua pemain yang sama{" "}
        {formatRupiah(SANCTION_SECOND_YELLOW)} (otomatis jadi kartu merah; dua kuning = 600rb), merah langsung{" "}
        {formatRupiah(SANCTION_RED)}. Dipotong panitia dari hadiah (juara 1 {formatRupiah(FUTSAL_PRIZES[0])},
        juara 2 {formatRupiah(FUTSAL_PRIZES[1])}, juara 3 {formatRupiah(FUTSAL_PRIZES[2])}).
        {grand > 0 ? ` Total semua sanksi ${formatRupiah(grand)}.` : ""}
      </p>
    </Card>
  );
}
