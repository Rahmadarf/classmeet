"use client";

import { Coins, Eraser, FileUp, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { reopenMatch, resetFutsal, setCoinOrder } from "@/app/admin/futsal/actions";
import { deleteMatch } from "@/lib/futsal/actions";
import { FutsalImportDialog } from "@/components/admin/futsal-import-dialog";
import { FutsalMatchDialog } from "@/components/admin/futsal-match-dialog";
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
import { SANCTION_FIRST_YELLOW, SANCTION_RED, SANCTION_SECOND_YELLOW, FUTSAL_PRIZES, type TeamSanction } from "@/lib/futsal/sanctions";
import { coinTossGroups, groupTitle, matchTitle, type FutsalBoard, type FutsalMatch, type TeamOption } from "@/lib/futsal/standings";
import type { ActionResult } from "@/lib/schemas/common";

/**
 * Futsal (admin): impor jadwal dari Google Sheet, kelola pertandingan (tambah, hapus, buka ulang yang selesai untuk koreksi), kontrol live yang sama dengan
 * halaman PIC, klasemen per grup (A dan B), undian lempar koin untuk tim yang sama persis, dan daftar pemain terkena kartu. Berubah lewat sinyal realtime `futsal`.
 * Klasemen: menang 3, seri 1, kalah 0, WO −1 → poin → gol masuk → kartu tersedikit → lempar koin; hanya pertandingan fase grup yang Selesai dihitung.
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
  useRealtime("admin-futsal-sanctions", [{ event: "*", table: "futsal", onEvent: () => void refreshSanctions() }]);
  const refresh = async () => {
    await Promise.all([refreshBoard(), refreshSanctions()]);
  };
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetText, setResetText] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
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

  const runReset = async () => {
    setResetBusy(true);
    setResetError(null);
    const res = await resetFutsal().catch((): ActionResult<never> => ({
      ok: false,
      message: "Koneksi bermasalah. Coba lagi.",
      code: null,
      retryable: true,
    }));
    setResetBusy(false);
    if (res.ok) {
      toast.success(`Futsal di-reset: ${res.data.matches} pertandingan dan ${res.data.cards} kartu dihapus.`);
      setResetting(false);
      setResetText("");
    } else {
      setResetError(res.message);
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
            <Button
              variant="danger"
              onClick={() => {
                setResetError(null);
                setResetText("");
                setResetting(true);
              }}
              disabled={board.matches.length === 0 && board.groups.length === 0}
            >
              <Eraser className="size-5" aria-hidden />
              Reset semua
            </Button>
            <IconButton icon={Plus} size="icon" label="Tambah pertandingan" onClick={() => setCreating(true)} />
          </>
        }
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,520px)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          <h2 className="text-ink text-2xl font-semibold">Pertandingan berjalan</h2>
          <MatchControlList matches={running} onChanged={() => void refresh()} />
          {scheduled.length > 0 ? (
            <details className="bg-card rounded-panel border-line border p-3">
              <summary className="text-ink cursor-pointer text-base font-semibold">Jadwal ({scheduled.length} belum mulai)</summary>
              <ul className="mt-2 flex flex-col gap-2" aria-label="Pertandingan terjadwal">
                {scheduled.map((m) => (
                  <li key={m.id} className="bg-field rounded-row flex items-center justify-between gap-3 px-4 py-2">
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
                          <span className="text-bad-text ml-2 text-xs font-semibold">WO {m.woSide === "a" ? m.teamA.name : m.teamB.name}</span>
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
                      {c.yellow} kuning · {c.red} merah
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
        open={resetting}
        onOpenChange={(o) => {
          if (!o) {
            setResetting(false);
            setResetText("");
            setResetError(null);
          }
        }}
        title="Reset semua pertandingan futsal?"
        description={
          <>
            Semua <strong className="text-ink">{board.matches.length} pertandingan</strong>, kartu, grup, dan urutan lempar koin dihapus; klasemen kosong. Tim dan daftar
            pemain tidak terhapus. Setelah itu impor jadwal lagi. Ini tidak bisa dibatalkan.
          </>
        }
        confirmLabel="Reset semua"
        tone="danger"
        loading={resetBusy}
        error={resetError}
        confirmDisabled={resetText.trim().toUpperCase() !== "RESET"}
        onConfirm={() => void runReset()}
      >
        <label className="mt-3 flex flex-col gap-1.5">
          <span className="text-ink text-base font-semibold">
            Ketik <strong>RESET</strong> untuk melanjutkan
          </span>
          <input
            value={resetText}
            onChange={(e) => setResetText(e.target.value)}
            autoComplete="off"
            disabled={resetBusy}
            className="rounded-control border-line bg-field text-ink min-h-12 w-full border px-4 text-lg focus:border-brand-text"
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
              {pending.match.status === "finished" ? ` (${pending.match.goalsA}–${pending.match.goalsB})` : ""} dihapus beserta kartunya
              {pending.match.status === "finished" ? "; klasemen dihitung ulang" : ""}. Tidak bisa dibatalkan.
            </>
          ) : pending ? (
            <>
              {pending.match.teamA.name} {pending.match.goalsA}–{pending.match.goalsB} {pending.match.teamB.name} kembali berjalan untuk dikoreksi.
              Poinnya ditarik dari klasemen sampai kamu menekan Selesai lagi.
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
 * Kriteria 4 juknis: lempar koin. Hanya tampil bila ada tim yang SAMA PERSIS pada poin, gol masuk, dan kartu (atau urutan koin sudah diisi).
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
    const res = await setCoinOrder({ teamId, order: value === "" ? null : Number(value) }).catch((): ActionResult => ({
      ok: false,
      message: "Koneksi bermasalah. Coba lagi.",
      code: null,
      retryable: true,
    }));
    setBusyTeam(null);
    if (res.ok) toast.success("Urutan lempar koin disimpan.");
    else toast.error(res.message);
    onChanged();
  };

  return (
    <Card>
      <CardHeader eyebrow="Kriteria 4" title="Lempar koin" />
      <p className="text-ink-muted mb-3 text-sm">
        Tim di bawah sama persis pada poin, gol masuk, dan kartu. Isi urutan hasil lempar koin (1 = peringkat lebih baik); klasemen langsung mengikutinya.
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
            <li key={r.teamId} className="bg-field rounded-row flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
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
        Kuning pertama pemain {formatRupiah(SANCTION_FIRST_YELLOW)}, kuning kedua pemain yang sama {formatRupiah(SANCTION_SECOND_YELLOW)} (otomatis jadi kartu merah; dua kuning = 600rb), merah langsung{" "}
        {formatRupiah(SANCTION_RED)}. Dipotong panitia dari hadiah (juara 1 {formatRupiah(FUTSAL_PRIZES[0])}, juara 2 {formatRupiah(FUTSAL_PRIZES[1])}, juara 3 {formatRupiah(FUTSAL_PRIZES[2])}).
        {grand > 0 ? ` Total semua sanksi ${formatRupiah(grand)}.` : ""}
      </p>
    </Card>
  );
}
