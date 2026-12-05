"use client";

import { Minus, Plus, Square, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { addCard, changeGoal, deleteMatch, finishMatch, loadRoster, removeCard, startMatch } from "@/lib/futsal/actions";
import {
  matchTitle,
  resultFromScore,
  type FutsalMatch,
  type MatchCard,
  type MatchResult,
  type RosterPlayer,
} from "@/lib/futsal/standings";
import type { ActionResult } from "@/lib/schemas/common";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";

/** Pesan sukses tetap, atau dibuat dari data hasil aksi. */
type Success = string | ((data: unknown) => string | undefined);
type Run = (task: () => Promise<ActionResult<unknown>>, success?: Success) => Promise<boolean>;

/** Akibat kartu merah di pertandingan ini (untuk konfirmasi dan toast): poin hanya di fase grup, skorsing kecuali di final. */
function redConsequence(match: Pick<FutsalMatch, "phase">): string {
  const parts: string[] = [];
  if (match.phase === "group") parts.push("tim −1 poin (skor tidak berubah)");
  if (match.phase !== "final") parts.push("pemain tidak boleh main di pertandingan berikutnya timnya");
  else parts.push("pemain keluar dari pertandingan final");
  return parts.join("; ");
}

/** Jumlah pertandingan terjadwal yang ditampilkan di kontrol (yang berikutnya menurut nomor match). */
const NEXT_SHOWN = 3;

const NETWORK_ERROR: ActionResult<never> = {
  ok: false,
  message: "Koneksi bermasalah. Coba lagi.",
  code: null,
  retryable: true,
};

/**
 * Kontrol pertandingan berjalan (dipakai admin dan PIC): Mulai untuk pertandingan terjadwal; untuk pertandingan live: gol +/- tiap tim,
 * pilihan hasil (menang A / seri / menang B, awalnya mengikuti skor; yang tidak cocok skor menonaktifkan Selesai) dan kartu per pemain.
 * Setiap aksi memanggil `onChanged` (ambil ulang papan) dan database menegakkan semua aturan; tombol dikunci selama aksi berjalan supaya tidak
 * tertekan dua kali.
 */
export function MatchControlList({
  matches,
  onChanged,
  canDelete = false,
}: {
  matches: FutsalMatch[];
  onChanged: () => void;
  /** Tampilkan "Hapus jadwal" pada pertandingan terjadwal (PIC menghapus jadwal yang salah buat; admin punya daftar sendiri). */
  canDelete?: boolean;
}) {
  const live = matches.filter((m) => m.status === "live");
  const scheduled = matches.filter((m) => m.status === "scheduled");
  if (live.length === 0 && scheduled.length === 0) {
    return (
      <p className="text-ink-muted text-lg" role="status">
        Belum ada pertandingan yang berjalan atau terjadwal. Tambahkan lewat tombol Tambah pertandingan.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {live.map((m) => (
        <LiveMatch key={m.id} match={m} onChanged={onChanged} />
      ))}
      {/* Jadwal penuh bisa 20 pertandingan: tampilkan yang berikutnya saja (urut nomor match), sisanya cukup dihitung. */}
      {scheduled.slice(0, NEXT_SHOWN).map((m) => (
        <ScheduledMatch key={m.id} match={m} onChanged={onChanged} canDelete={canDelete} />
      ))}
      {scheduled.length > NEXT_SHOWN ? (
        <p className="text-ink-muted px-1 text-sm" role="status">
          + {scheduled.length - NEXT_SHOWN} pertandingan terjadwal lainnya. Muncul di sini setelah yang di atas dimulai.
        </p>
      ) : null}
    </div>
  );
}

/** Jalankan satu aksi dengan penguncian tombol, toast galat, dan ambil ulang papan. */
function useRunner(onChanged: () => void) {
  const [busy, setBusy] = useState(false);
  const run: Run = async (task, success) => {
    if (busy) return false;
    setBusy(true);
    const res = await task().catch((): ActionResult<unknown> => NETWORK_ERROR);
    setBusy(false);
    if (res.ok) {
      const text = typeof success === "function" ? success(res.data) : success;
      if (text) toast.success(text);
    } else {
      toast.error(res.message);
    }
    onChanged();
    return res.ok;
  };
  return { busy, run };
}

function MatchHeader({ match }: { match: FutsalMatch }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-brand-text text-[13px] font-semibold tracking-[0.12em] uppercase">
        {match.matchNo ? `${matchTitle(match)} · #${match.matchNo}` : matchTitle(match)}
      </p>
      <Chip tone={match.status === "live" ? "ok" : "neutral"}>
        {match.status === "live" ? "Sedang berlangsung" : match.status === "finished" ? "Selesai" : "Terjadwal"}
      </Chip>
    </div>
  );
}

/** Pemain skorsing (kena merah di pertandingan sebelumnya timnya): tidak boleh main di pertandingan ini. */
function SuspendedNote({ match }: { match: FutsalMatch }) {
  if (match.suspended.length === 0) return null;
  const teamOf = (id: string) => (id === match.teamA.id ? match.teamA.name : match.teamB.name);
  return (
    <div role="status" className="border-bad-text/40 bg-bad/12 rounded-row border px-3 py-2">
      <p className="text-bad-text text-sm font-semibold">Skorsing, tidak boleh main di pertandingan ini:</p>
      <ul className="text-ink mt-0.5 text-base font-medium">
        {match.suspended.map((p) => (
          <li key={p.memberId}>
            {p.player} <span className="text-ink-muted text-sm font-normal">({teamOf(p.teamId)})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ScheduledMatch({ match, onChanged, canDelete }: { match: FutsalMatch; onChanged: () => void; canDelete: boolean }) {
  const { busy, run } = useRunner(onChanged);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  return (
    <article className="rounded-panel border-line bg-card shadow-card flex flex-col gap-3 border p-4">
      <MatchHeader match={match} />
      <p className="text-ink text-xl font-bold">
        {match.teamA.name} <span className="text-ink-muted font-medium">vs</span> {match.teamB.name}
      </p>
      {match.slot ? <p className="text-ink-muted text-sm">Jadwal {match.slot} WIB</p> : null}
      <SuspendedNote match={match} />
      {match.phase === "final" ? <p className="text-ink-muted text-sm">Final: pemutihan, kartu dan skorsing sebelumnya tidak dihitung.</p> : null}
      {match.kickoffAt ? (
        <p className="text-ink-muted text-sm">
          Jadwal{" "}
          {new Date(match.kickoffAt).toLocaleString("id-ID", { weekday: "short", hour: "2-digit", minute: "2-digit" })}
        </p>
      ) : null}
      <Button
        size="lg"
        block
        loading={busy}
        onClick={() => void run(() => startMatch({ matchId: match.id }), "Pertandingan dimulai.")}
      >
        Mulai pertandingan
      </Button>
      {canDelete ? (
        <>
          <button
            type="button"
            onClick={() => {
              setDeleteError(null);
              setConfirmDelete(true);
            }}
            className="text-bad-text min-h-11 self-start text-base font-semibold underline"
          >
            Hapus jadwal ini
          </button>
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={(o) => {
              if (!o) setConfirmDelete(false);
            }}
            title="Hapus jadwal pertandingan?"
            description={
              <>
                {match.teamA.name} vs {match.teamB.name} dihapus dari jadwal. Hanya bisa untuk pertandingan yang belum dimulai.
              </>
            }
            confirmLabel="Hapus"
            tone="danger"
            loading={busy}
            error={deleteError}
            onConfirm={() =>
              void (async () => {
                const ok = await run(() => deleteMatch({ matchId: match.id }), "Jadwal dihapus.");
                if (ok) setConfirmDelete(false);
                else setDeleteError("Gagal menghapus. Muat ulang halaman lalu coba lagi.");
              })()
            }
          />
        </>
      ) : null}
    </article>
  );
}

function LiveMatch({ match, onChanged }: { match: FutsalMatch; onChanged: () => void }) {
  const { busy, run } = useRunner(onChanged);
  const [picked, setPicked] = useState<MatchResult | null>(null);
  const [wo, setWo] = useState<"a" | "b" | null>(null);
  const [woOpen, setWoOpen] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const derived = resultFromScore(match.goalsA, match.goalsB);
  const result = picked ?? derived;
  const mismatch = result !== derived;
  // Juknis: tim WO kalah (skor 0–3 untuk tim WO, diisi manual dengan tombol gol). Tim WO harus yang kalah menurut skor.
  const woMismatch = wo !== null && derived !== (wo === "a" ? "b" : "a");

  const goal = async (side: "a" | "b", delta: 1 | -1) => {
    const ok = await run(() => changeGoal({ matchId: match.id, side, delta }));
    if (ok) setPicked(null);
  };

  return (
    <article className="rounded-panel border-line bg-card shadow-card flex flex-col gap-4 border p-4">
      <MatchHeader match={match} />
      <SuspendedNote match={match} />

      <div className="grid grid-cols-2 gap-3">
        <GoalCounter
          name={match.teamA.name}
          goals={match.goalsA}
          busy={busy}
          onPlus={() => void goal("a", 1)}
          onMinus={() => void goal("a", -1)}
        />
        <GoalCounter
          name={match.teamB.name}
          goals={match.goalsB}
          busy={busy}
          onPlus={() => void goal("b", 1)}
          onMinus={() => void goal("b", -1)}
        />
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-ink-muted mb-1 text-sm font-semibold">Hasil pertandingan</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(
            [
              ["a", `Menang ${match.teamA.name}`],
              ["draw", "Seri"],
              ["b", `Menang ${match.teamB.name}`],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={result === value}
              onClick={() => setPicked(value)}
              className={cn(
                "rounded-control min-h-12 px-3 py-2 text-base leading-tight font-semibold break-words sm:px-2 sm:text-sm",
                result === value ? "bg-primary text-on-primary" : "border-line bg-field text-ink border",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {mismatch ? (
          <p role="alert" className="text-bad-text text-sm font-medium">
            Pilihan tidak cocok dengan skor {match.goalsA}–{match.goalsB}. Ubah skor atau pilih hasil yang sesuai.
          </p>
        ) : (
          <p className="text-ink-muted text-sm">
            {result === "draw"
              ? "Seri: kedua tim mendapat 1 poin."
              : `Menang ${result === "a" ? match.teamA.name : match.teamB.name}: 3 poin, lawan 0 poin.`}
          </p>
        )}
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            aria-expanded={woOpen || wo !== null}
            onClick={() => setWoOpen((v) => !v)}
            className="text-brand-text min-h-11 self-start text-base font-semibold underline"
          >
            {wo !== null ? `WO: ${wo === "a" ? match.teamA.name : match.teamB.name}` : woOpen ? "Tutup pilihan WO" : "Ada tim WO / surrender?"}
          </button>
          {woOpen || wo !== null ? (
            <>
              <p className="text-ink-muted text-sm">Kalah WO: poin −1. Isi skor 0–3 untuk tim WO dengan tombol gol.</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {(
                  [
                    [null, "Tidak ada WO"],
                    ["a", `${match.teamA.name} WO`],
                    ["b", `${match.teamB.name} WO`],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={String(value)}
                    type="button"
                    aria-pressed={wo === value}
                    onClick={() => setWo(value)}
                    className={cn(
                      "rounded-control min-h-11 px-3 py-2 text-base leading-tight font-semibold break-words sm:px-2 sm:text-sm",
                      wo === value ? (value === null ? "bg-primary text-on-primary" : "bg-bad-text text-on-primary") : "border-line bg-field text-ink border",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {woMismatch ? (
            <p role="alert" className="text-bad-text text-sm font-medium">
              Tim WO harus yang kalah menurut skor. Isi skor 0–3 untuk tim WO dengan tombol gol (skor sekarang {match.goalsA}–{match.goalsB}).
            </p>
          ) : null}
        </div>
        <Button
          size="lg"
          block
          disabled={mismatch || woMismatch}
          loading={busy}
          onClick={() => void run(() => finishMatch({ matchId: match.id, result, wo }), "Pertandingan selesai. Klasemen diperbarui.")}
        >
          Selesai · {match.goalsA}–{match.goalsB}
        </Button>
      </fieldset>

      <section aria-label="Kartu" className="border-line flex flex-col gap-2 border-t pt-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-ink text-base font-bold">Kartu pemain</h3>
          <Button size="md" variant="secondary" onClick={() => setCardOpen((v) => !v)} aria-expanded={cardOpen}>
            {cardOpen ? "Tutup" : "Tambah kartu"}
          </Button>
        </div>
        {match.phase === "final" ? (
          <p className="text-ink-muted text-sm">Final: pemutihan. Kartu dan skorsing sebelumnya tidak dihitung; kuning mulai dari nol.</p>
        ) : null}
        {match.cards.length === 0 ? (
          <p className="text-ink-muted text-sm">Belum ada kartu.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {match.cards.map((c) => (
              <CardRow key={c.id} card={c} match={match} busy={busy} run={run} />
            ))}
          </ul>
        )}
        {cardOpen ? <AddCardPanel match={match} busy={busy} run={run} onAdded={() => setCardOpen(false)} /> : null}
      </section>
    </article>
  );
}

function GoalCounter({
  name,
  goals,
  busy,
  onPlus,
  onMinus,
}: {
  name: string;
  goals: number;
  busy: boolean;
  onPlus: () => void;
  onMinus: () => void;
}) {
  return (
    <div className="bg-field rounded-row flex min-w-0 flex-col items-center gap-2 p-2.5 sm:p-3">
      <p className="text-ink line-clamp-2 min-h-10 text-center text-base leading-tight font-semibold break-words">{name}</p>
      <p className="text-ink text-6xl leading-none font-bold tabular-nums" aria-label={`Gol ${name}: ${goals}`}>
        {goals}
      </p>
      <div className="flex w-full gap-2">
        <Button
          size="lg"
          variant="secondary"
          className="min-w-0 flex-1 px-0"
          disabled={busy || goals === 0}
          onClick={onMinus}
          aria-label={`Kurangi gol ${name}`}
        >
          <Minus className="size-6" aria-hidden />
        </Button>
        <Button size="lg" className="min-w-0 flex-1 px-0" disabled={busy} onClick={onPlus} aria-label={`Tambah gol ${name}`}>
          <Plus className="size-6" aria-hidden />
        </Button>
      </div>
    </div>
  );
}

function CardBadge({ kind }: { kind: MatchCard["kind"] }) {
  return (
    <span
      role="img"
      aria-label={kind === "red" ? "Kartu merah" : "Kartu kuning"}
      className={cn("inline-block h-5 w-3.5 shrink-0 rounded-[3px]", kind === "red" ? "bg-bad" : "bg-accent")}
    />
  );
}

function CardRow({
  card,
  match,
  busy,
  run,
}: {
  card: MatchCard;
  match: FutsalMatch;
  busy: boolean;
  run: Run;
}) {
  const team = card.teamId === match.teamA.id ? match.teamA.name : match.teamB.name;
  return (
    <li className="bg-field rounded-row flex items-center gap-3 px-3 py-2">
      <CardBadge kind={card.kind} />
      <div className="min-w-0 flex-1">
        <p className="text-ink truncate text-base font-semibold">{card.player}</p>
        <p className="text-ink-muted text-xs break-words">
          {team}
          {card.secondYellow ? " · kuning kedua → merah" : ""}
        </p>
      </div>
      <Button
        size="icon"
        variant="danger"
        disabled={busy}
        aria-label={`Hapus kartu ${card.kind === "red" ? "merah" : "kuning"} ${card.player}`}
        onClick={() => void run(() => removeCard({ cardId: card.id }), "Kartu dihapus.")}
      >
        <Trash2 className="size-5" aria-hidden />
      </Button>
    </li>
  );
}

/** Tambah kartu: pilih tim -> pemain (daftar diambil lewat `futsal_roster`) -> jenis. */
function AddCardPanel({
  match,
  busy,
  run,
  onAdded,
}: {
  match: FutsalMatch;
  busy: boolean;
  run: Run;
  onAdded: () => void;
}) {
  const [teamId, setTeamId] = useState<string | null>(null);
  const [roster, setRoster] = useState<RosterPlayer[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Konfirmasi dahulu untuk kartu yang berakibat merah (merah langsung atau kuning kedua): ada pengurangan poin dan skorsing.
  const [confirming, setConfirming] = useState<{ player: RosterPlayer; kind: "yellow" | "red" } | null>(null);

  const pickTeam = async (id: string) => {
    setTeamId(id);
    setRoster(null);
    setError(null);
    setLoading(true);
    const res = await loadRoster({ teamId: id, matchId: match.id }).catch((): ActionResult<RosterPlayer[]> => NETWORK_ERROR);
    setLoading(false);
    if (res.ok) setRoster(res.data);
    else setError(res.message);
  };

  const give = async (memberId: number, kind: "yellow" | "red") => {
    const ok = await run(
      () => addCard({ matchId: match.id, memberId, kind }),
      (data) => {
        const r = data as { kind?: string; secondYellow?: boolean } | null;
        if (r?.kind === "red") return `${r.secondYellow ? "Kuning kedua → kartu MERAH" : "Kartu merah"} dicatat: ${redConsequence(match)}.`;
        return "Kartu kuning dicatat.";
      },
    );
    setConfirming(null);
    if (ok) onAdded();
  };

  // Kuning untuk pemain yang sudah punya kuning, dan merah, butuh konfirmasi (berakibat merah).
  const ask = (player: RosterPlayer, kind: "yellow" | "red") => {
    if (kind === "red" || player.yellows >= 1) setConfirming({ player, kind });
    else void give(player.id, kind);
  };

  return (
    <div className="bg-field rounded-row flex flex-col gap-3 p-3">
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Pilih tim">
        {[match.teamA, match.teamB].map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={teamId === t.id}
            onClick={() => void pickTeam(t.id)}
            className={cn(
              "rounded-control min-h-12 px-2 py-2 text-base leading-tight font-semibold break-words sm:text-sm",
              teamId === t.id ? "bg-primary text-on-primary" : "border-line bg-card text-ink border",
            )}
          >
            {t.name}
          </button>
        ))}
      </div>
      {loading ? (
        <p role="status" className="text-ink-muted text-sm">
          Memuat pemain…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-bad-text text-sm font-medium">
          {error}
        </p>
      ) : null}
      {roster && roster.length === 0 ? (
        <p className="text-ink-muted text-sm">Tim ini belum punya daftar pemain. Admin mengisinya di /admin/participants.</p>
      ) : null}
      {roster && roster.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {roster.map((p) => (
            <li key={p.id} className={cn("bg-card rounded-row flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center", p.suspended && "opacity-70")}>
              <div className="min-w-0 flex-1">
                <p className="text-ink text-base font-semibold break-words">
                  {p.name}
                  {p.isCaptain ? <span className="text-ink-muted ml-1.5 text-xs font-medium">kapten</span> : null}
                </p>
                {p.suspended ? (
                  <p className="text-bad-text text-sm font-semibold">Skorsing: tidak boleh main di pertandingan ini</p>
                ) : p.yellows >= 1 ? (
                  <p className="text-ink-muted text-xs">Sudah {p.yellows} kuning: kuning berikutnya jadi MERAH</p>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex">
                <Button size="md" variant="soft" disabled={busy || p.suspended} onClick={() => ask(p, "yellow")} aria-label={`Kartu kuning untuk ${p.name}`}>
                  <Square className="fill-accent text-accent size-4" aria-hidden />
                  Kuning
                </Button>
                <Button size="md" variant="soft" disabled={busy || p.suspended} onClick={() => ask(p, "red")} aria-label={`Kartu merah untuk ${p.name}`}>
                  <Square className="fill-bad text-bad size-4" aria-hidden />
                  Merah
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {confirming ? (
        <div role="alertdialog" aria-label="Konfirmasi kartu merah" className="border-bad-text/50 bg-card rounded-row flex flex-col gap-2 border-2 p-3">
          <p className="text-ink text-base font-bold">
            {confirming.kind === "yellow" ? `Kuning kedua ${confirming.player.name} → otomatis jadi kartu MERAH.` : `Kartu MERAH untuk ${confirming.player.name}?`}
          </p>
          <p className="text-ink-muted text-sm">Akibatnya: {redConsequence(match)}.</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" size="md" disabled={busy} onClick={() => setConfirming(null)}>
              Batal
            </Button>
            <Button variant="danger" size="md" loading={busy} onClick={() => void give(confirming.player.id, confirming.kind)}>
              Ya, catat
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
