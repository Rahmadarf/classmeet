"use client";

import { Flag, Megaphone, Pause, Play, Plus, RotateCcw, Snowflake, Square, Trash2, Tv } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  adjustScore,
  postAnnouncement,
  resetCtf,
  savePhases,
  saveScoring,
  setCtfState,
  setScoreboardFreeze,
  startPhaseNow,
} from "@/app/admin/ctf/actions";
import { CtfTimer } from "@/components/ctf/ctf-timer";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { fetchAdminCtfOverview, type AdminCtfOverview } from "@/lib/ctf/data";
import { activityLine, dynamicPoints, firstBloodBonus, STATE_LABEL } from "@/lib/ctf/view";
import { formatTimeWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";

const POLL_MS = 5_000;

const field =
  "rounded-control border-line bg-field text-ink min-h-11 w-full border px-3 text-base focus:border-brand-text disabled:opacity-60";

type Action = "start" | "pause" | "resume" | "end";

const ACTION_COPY: Record<
  Action,
  { title: string; body: string; label: string; tone: "primary" | "danger" }
> = {
  start: {
    title: "Mulai kompetisi?",
    body: "Timer resmi mulai berjalan dan challenge terbuka untuk semua tim. Pastikan briefing selesai dan semua tim siap.",
    label: "Mulai",
    tone: "primary",
  },
  pause: {
    title: "Jeda kompetisi?",
    body: "Timer berhenti dan pengiriman flag ditutup sampai kamu melanjutkan.",
    label: "Jeda",
    tone: "primary",
  },
  resume: {
    title: "Lanjutkan kompetisi?",
    body: "Timer berjalan lagi dari sisa waktu yang tersimpan. Waktu jeda tidak dihitung.",
    label: "Lanjutkan",
    tone: "primary",
  },
  end: {
    title: "Akhiri kompetisi?",
    body: "Pengiriman flag ditutup untuk semua tim dan hasil akhir dibekukan. Tidak bisa dimulai lagi kecuali dengan reset latihan.",
    label: "Akhiri",
    tone: "danger",
  },
};

type PhaseDraft = { id?: number; name: string; durationMin: string; hintsFree: boolean };

/**
 * Sel aksi satu fase saat kompetisi berjalan: fase di depan punya tombol "Mulai sekarang" (jam maju ke awal fase itu);
 * fase yang sedang berjalan diberi penanda; yang sudah lewat tidak bisa dikembalikan.
 */
function PhaseNow({
  phaseId,
  clock,
  onStart,
}: {
  phaseId: number | undefined;
  clock: AdminCtfOverview["clock"];
  onStart: (v: { id: number; name: string; skipMin: number }) => void;
}) {
  const info = phaseId === undefined ? null : clock.phases.find((x) => x.id === phaseId);
  if (!info) return <span aria-hidden />;
  if (clock.phase?.id === info.id) return <Chip tone="ok">Berjalan</Chip>;
  if (info.startsSec <= clock.elapsedSec)
    return <span className="text-ink-muted text-sm font-medium">Lewat</span>;
  return (
    <Button
      variant="soft"
      onClick={() =>
        onStart({
          id: info.id,
          name: info.name,
          skipMin: Math.max(1, Math.round((info.startsSec - clock.elapsedSec) / 60)),
        })
      }
    >
      <Play className="size-5" aria-hidden />
      Mulai sekarang
    </Button>
  );
}

/**
 * Ringkasan CTF admin: kontrol kompetisi (mulai/jeda/lanjut/akhiri dengan konfirmasi), pengaturan fase (hanya sebelum mulai),
 * pengumuman, dan skor tim dengan koreksi manual (alasan wajib, tercatat di audit). Reset latihan hanya bila tidak berjalan.
 */
export function CtfOverview({ initial }: { initial: AdminCtfOverview }) {
  const supabase = useMemo(() => createClient(), []);
  const { data, stale, refresh, updatedAt } = useLivePage({
    key: qk.admin("ctf-overview"),
    label: "ringkasan CTF",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchAdminCtfOverview(supabase),
  });
  const { clock } = data;
  const raw = clock.rawState;

  const [confirm, setConfirm] = useState<Action | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [startNow, setStartNow] = useState<{ id: number; name: string; skipMin: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const [phases, setPhases] = useState<PhaseDraft[]>(() =>
    initial.clock.phases.map((p) => ({
      id: p.id,
      name: p.name,
      durationMin: String(p.durationMin),
      hintsFree: p.hintsFree,
    })),
  );
  const [phaseBusy, setPhaseBusy] = useState(false);
  const [sc, setSc] = useState({
    decay: String(initial.clock.scoring.decayPct),
    floor: String(initial.clock.scoring.floorPct),
    fb: String(initial.clock.scoring.firstBloodPct),
  });
  const [scBusy, setScBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [adjust, setAdjust] = useState<{ teamId: string; name: string } | null>(null);
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");

  async function run(task: () => Promise<{ ok: true } | { ok: false; message: string }>, done: string) {
    setBusy(true);
    setDialogError(null);
    try {
      const res = await task();
      if (!res.ok) {
        setDialogError(res.message);
        return false;
      }
      toast.success(done);
      await refresh();
      return true;
    } catch {
      setDialogError("Koneksi bermasalah. Coba lagi.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const totalMin = phases.reduce((n, p) => n + (Number(p.durationMin) || 0), 0);
  const phaseValid =
    phases.length > 0 &&
    phases.every(
      (p) => p.name.trim() !== "" && Number.isInteger(Number(p.durationMin)) && Number(p.durationMin) >= 1,
    );
  const editable = raw === "setup";
  // Majukan jam ke awal sebuah fase: hanya saat kompetisi berjalan atau dijeda (dan waktunya belum habis).
  const running = (raw === "open" || raw === "paused") && clock.state !== "finished";

  async function submitPhases() {
    setPhaseBusy(true);
    try {
      const res = await savePhases({
        phases: phases.map((p) => ({
          ...(p.id ? { id: p.id } : {}),
          name: p.name,
          durationMin: Number(p.durationMin),
          hintsFree: p.hintsFree,
        })),
      });
      if (res.ok) {
        toast.success("Fase disimpan.");
        await refresh();
      } else toast.error(res.message);
    } catch {
      toast.error("Koneksi bermasalah. Coba lagi.");
    } finally {
      setPhaseBusy(false);
    }
  }

  const pct = (v: string) => (/^\d+$/.test(v) && Number(v) <= 100 ? Number(v) : null);
  const scoringValid = pct(sc.decay) !== null && pct(sc.floor) !== null && pct(sc.fb) !== null;
  const scoringDraft = scoringValid
    ? { decayPct: pct(sc.decay)!, floorPct: pct(sc.floor)!, firstBloodPct: pct(sc.fb)! }
    : clock.scoring;

  async function submitScoring() {
    if (!scoringValid) return;
    setScBusy(true);
    try {
      const res = await saveScoring(scoringDraft);
      if (res.ok) {
        toast.success("Skor dinamis disimpan.");
        await refresh();
      } else toast.error(res.message);
    } catch {
      toast.error("Koneksi bermasalah. Coba lagi.");
    } finally {
      setScBusy(false);
    }
  }

  async function submitNote() {
    setNoteBusy(true);
    try {
      const res = await postAnnouncement({ body: note });
      if (res.ok) {
        toast.success("Pengumuman terkirim.");
        setNote("");
        await refresh();
      } else toast.error(res.message);
    } catch {
      toast.error("Koneksi bermasalah. Coba lagi.");
    } finally {
      setNoteBusy(false);
    }
  }

  const deltaNum = Number(delta);
  const adjustValid =
    Number.isInteger(deltaNum) && deltaNum !== 0 && Math.abs(deltaNum) <= 10_000 && reason.trim().length >= 3;

  return (
    <div className="flex flex-col gap-6">
      {stale ? (
        <p role="status" className="text-ink-muted text-sm">
          Data terbaru belum bisa dimuat. Yang tampil mungkin sudah lama.
        </p>
      ) : null}

      <Card aria-label="Kontrol kompetisi">
        <CardHeader eyebrow="Kontrol" title="Kompetisi CTF" />
        <div className="flex flex-wrap items-start justify-between gap-6">
          <CtfTimer clock={clock} receivedAt={updatedAt} />
          <div className="flex flex-wrap items-center gap-3">
            {raw === "setup" ? (
              <Button size="lg" onClick={() => setConfirm("start")}>
                <Play className="size-5" aria-hidden />
                Mulai
              </Button>
            ) : null}
            {raw === "open" ? (
              <Button size="lg" variant="secondary" onClick={() => setConfirm("pause")}>
                <Pause className="size-5" aria-hidden />
                Jeda
              </Button>
            ) : null}
            {raw === "paused" ? (
              <Button size="lg" onClick={() => setConfirm("resume")}>
                <Play className="size-5" aria-hidden />
                Lanjutkan
              </Button>
            ) : null}
            {raw === "open" || raw === "paused" ? (
              <Button size="lg" variant="danger" onClick={() => setConfirm("end")}>
                <Square className="size-5" aria-hidden />
                Akhiri
              </Button>
            ) : null}
            <Button size="lg" variant="ghost" disabled={raw === "open"} onClick={() => setResetOpen(true)}>
              <RotateCcw className="size-5" aria-hidden />
              Reset latihan
            </Button>
          </div>
        </div>
        {clock.state === "finished" && raw === "open" ? (
          <p className="text-bad-text mt-4 text-base font-semibold">
            Waktu habis: pengiriman sudah ditutup otomatis. Tekan Akhiri untuk mengunci hasil resmi.
          </p>
        ) : null}
        <p className="text-ink-muted mt-4 text-sm">Status resmi: {STATE_LABEL[raw]}.</p>
      </Card>

      <Card aria-label="Fase kompetisi">
        <CardHeader
          eyebrow="Pengaturan"
          title="Fase"
          action={<span className="text-ink-muted tnum text-base font-semibold">{totalMin} menit</span>}
        />
        <ul className="flex flex-col gap-3">
          {phases.map((p, i) => (
            <li
              key={p.id ?? `new-${i}`}
              className={
                running
                  ? "grid grid-cols-[1fr_110px_auto_auto_auto] items-center gap-3"
                  : "grid grid-cols-[1fr_110px_auto_auto] items-center gap-3"
              }
            >
              <input
                aria-label={`Nama fase ${i + 1}`}
                className={field}
                value={p.name}
                maxLength={60}
                disabled={!editable}
                onChange={(e) =>
                  setPhases((ps) => ps.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                }
              />
              <input
                aria-label={`Durasi fase ${i + 1} (menit)`}
                className={field}
                inputMode="numeric"
                value={p.durationMin}
                disabled={!editable}
                onChange={(e) =>
                  setPhases((ps) =>
                    ps.map((x, j) =>
                      j === i ? { ...x, durationMin: e.target.value.replace(/\D/g, "") } : x,
                    ),
                  )
                }
              />
              <label className="text-ink-muted flex items-center gap-2 text-sm font-medium whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={p.hintsFree}
                  disabled={!editable}
                  onChange={(e) =>
                    setPhases((ps) => ps.map((x, j) => (j === i ? { ...x, hintsFree: e.target.checked } : x)))
                  }
                />
                Hint gratis
              </label>
              {running ? <PhaseNow phaseId={p.id} clock={clock} onStart={setStartNow} /> : null}
              <Button
                variant="ghost"
                size="iconSm"
                aria-label={`Hapus fase ${i + 1}`}
                disabled={!editable || phases.length <= 1}
                onClick={() => setPhases((ps) => ps.filter((_, j) => j !== i))}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <Button
            variant="soft"
            disabled={!editable || phases.length >= 8}
            onClick={() =>
              setPhases((ps) => [...ps, { name: "Fase baru", durationMin: "30", hintsFree: false }])
            }
          >
            <Plus className="size-5" aria-hidden />
            Tambah fase
          </Button>
          <div className="flex items-center gap-3">
            {!editable ? (
              <span className="text-ink-muted text-sm">Fase terkunci setelah kompetisi dimulai.</span>
            ) : null}
            <Button
              onClick={() => void submitPhases()}
              loading={phaseBusy}
              loadingText="Menyimpan…"
              disabled={!editable || !phaseValid}
            >
              Simpan fase
            </Button>
          </div>
        </div>
      </Card>

      <Card aria-label="Skor dinamis">
        <CardHeader eyebrow="Pengaturan" title="Skor dinamis" />
        <p className="text-ink-muted mb-4 text-base">
          Poin challenge turun untuk tiap tim yang sudah solve lebih dulu, lalu dikunci saat tim itu solve.
          Tim pertama mendapat bonus First Blood. Challenge Final tidak turun.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          {(
            [
              ["decay", "Turun per solve (%)"],
              ["floor", "Batas bawah (% poin dasar)"],
              ["fb", "Bonus First Blood (% poin dasar)"],
            ] as const
          ).map(([k, label]) => (
            <div key={k}>
              <label className="text-ink-muted text-base font-medium" htmlFor={`ctf-sc-${k}`}>
                {label}
              </label>
              <input
                id={`ctf-sc-${k}`}
                className={field}
                inputMode="numeric"
                value={sc[k]}
                disabled={!editable}
                aria-invalid={pct(sc[k]) === null ? true : undefined}
                onChange={(e) => setSc((s) => ({ ...s, [k]: e.target.value.replace(/\D/g, "") }))}
              />
            </div>
          ))}
        </div>
        <p className="text-ink-muted tnum mt-3 text-sm">
          Contoh soal 300 poin: tim ke-1{" "}
          {dynamicPoints(300, "medium", 0, scoringDraft) + firstBloodBonus(300, scoringDraft)}, ke-2{" "}
          {dynamicPoints(300, "medium", 1, scoringDraft)}, ke-3{" "}
          {dynamicPoints(300, "medium", 2, scoringDraft)}, ke-10{" "}
          {dynamicPoints(300, "medium", 9, scoringDraft)} (sebelum penalti hint).
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
          {!editable ? (
            <span className="text-ink-muted text-sm">Terkunci setelah kompetisi dimulai.</span>
          ) : null}
          <Button
            onClick={() => void submitScoring()}
            loading={scBusy}
            loadingText="Menyimpan…"
            disabled={!editable || !scoringValid}
          >
            Simpan skor dinamis
          </Button>
        </div>
      </Card>

      <Card aria-label="Layar publik">
        <CardHeader
          eyebrow="Ruang publik"
          title="Layar publik dan papan skor"
          action={<Tv className="text-brand-text size-6" aria-hidden />}
        />
        <p className="text-ink-muted text-base">
          Buka <code className="text-ink font-mono">/display/ctf</code> dengan akun display di proyektor:
          papan skor langsung, feed aktivitas (First Blood tampil di sini), dan pengumuman terbaru.
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-base font-semibold">
            Papan skor publik:
            {clock.frozen ? <Chip tone="accent">Dibekukan</Chip> : <Chip tone="ok">Langsung</Chip>}
          </p>
          <Button
            variant={clock.frozen ? "primary" : "secondary"}
            disabled={raw === "setup"}
            onClick={() => {
              setDialogError(null);
              setFreezeOpen(true);
            }}
          >
            <Snowflake className="size-5" aria-hidden />
            {clock.frozen ? "Buka beku" : "Bekukan papan skor"}
          </Button>
        </div>
        <p className="text-ink-muted mt-3 text-sm">
          {clock.frozen
            ? "Tim dan layar publik melihat skor dan feed sampai saat dibekukan. Skor tim sendiri tetap langsung. Panel admin dan hasil akhir selalu langsung."
            : "Bekukan menjelang akhir supaya hasilnya tetap rahasia sampai pengumuman pemenang. Panel admin dan hasil akhir tetap langsung."}
        </p>
      </Card>

      <Card aria-label="Aktivitas langsung">
        <CardHeader eyebrow="Langsung" title="Aktivitas" />
        {data.activity.length === 0 ? (
          <p className="text-ink-muted text-base">Belum ada tim yang menyelesaikan challenge.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.activity.map((a) => (
              <li
                key={a.key}
                className="bg-field rounded-control flex items-baseline justify-between gap-4 px-4 py-3 font-mono text-sm"
              >
                <span className={a.firstBlood ? "text-accent-text font-semibold" : "text-ink"}>
                  {activityLine(a)}
                </span>
                <span className="text-ink-muted tnum shrink-0">{formatTimeWib(a.solvedAt)} WIB</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card aria-label="Pengumuman">
        <CardHeader
          eyebrow="Peserta"
          title="Pengumuman"
          action={<Megaphone className="text-brand-text size-6" aria-hidden />}
        />
        <form
          className="flex flex-col gap-3 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim()) void submitNote();
          }}
        >
          <input
            aria-label="Isi pengumuman"
            className={field}
            maxLength={500}
            placeholder="Mis. Fase Main Challenge dimulai"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button type="submit" loading={noteBusy} loadingText="Mengirim…" disabled={note.trim() === ""}>
            Kirim
          </Button>
        </form>
        {data.announcements.length > 0 ? (
          <ul className="mt-4 flex flex-col gap-2">
            {data.announcements.slice(0, 5).map((a) => (
              <li
                key={a.id}
                className="bg-field rounded-control flex items-baseline justify-between gap-4 px-4 py-3"
              >
                <span className="text-ink text-base">{a.body}</span>
                <span className="text-ink-muted tnum shrink-0 text-sm">{formatTimeWib(a.createdAt)} WIB</span>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      <Card aria-label="Skor tim">
        <CardHeader
          eyebrow={clock.frozen ? "Skor langsung (publik dibekukan)" : "Skor"}
          title="Peringkat tim"
        />
        <ol className="flex flex-col gap-2">
          {data.leaderboard.map((r) => (
            <li key={r.teamId} className="bg-field rounded-control flex items-center gap-3 px-4 py-3">
              <span className="tnum text-ink-muted w-8 text-lg font-bold">{r.rank}</span>
              <span className="text-ink min-w-0 flex-1 truncate text-lg font-semibold">{r.name}</span>
              <span className="text-ink-muted tnum text-sm">{r.solved} solved</span>
              <span className="text-ink tnum w-20 text-right text-lg font-bold">{r.score}</span>
              <Button
                variant="soft"
                size="sm"
                onClick={() => {
                  setDelta("");
                  setReason("");
                  setDialogError(null);
                  setAdjust({ teamId: r.teamId, name: r.name });
                }}
              >
                <Flag className="size-4" aria-hidden />
                Koreksi
              </Button>
            </li>
          ))}
        </ol>
      </Card>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm ? ACTION_COPY[confirm].title : ""}
        description={confirm ? ACTION_COPY[confirm].body : ""}
        confirmLabel={confirm ? ACTION_COPY[confirm].label : ""}
        tone={confirm ? ACTION_COPY[confirm].tone : "primary"}
        loading={busy}
        error={dialogError}
        onConfirm={async () => {
          if (!confirm) return;
          if (
            await run(
              () => setCtfState({ action: confirm }),
              `Kompetisi: ${ACTION_COPY[confirm].label.toLowerCase()}.`,
            )
          )
            setConfirm(null);
        }}
      />

      <ConfirmDialog
        open={startNow !== null}
        onOpenChange={(o) => !o && setStartNow(null)}
        title={startNow ? `Mulai ${startNow.name} sekarang?` : ""}
        description={
          startNow
            ? `Jam dimajukan ke awal fase ini, melewati sekitar ${startNow.skipMin} menit. Challenge fase ini langsung terbuka untuk semua tim, dan sisa waktu kompetisi berkurang sebesar itu. Jam tidak bisa dimundurkan lagi.`
            : ""
        }
        confirmLabel="Mulai sekarang"
        loading={busy}
        error={dialogError}
        onConfirm={async () => {
          if (!startNow) return;
          if (await run(() => startPhaseNow({ phaseId: startNow.id }), `${startNow.name} dimulai.`))
            setStartNow(null);
        }}
      />

      <ConfirmDialog
        open={freezeOpen}
        onOpenChange={setFreezeOpen}
        title={clock.frozen ? "Buka beku papan skor?" : "Bekukan papan skor?"}
        description={
          clock.frozen
            ? "Tim dan layar publik langsung melihat skor dan feed terbaru, termasuk solve selama pembekuan."
            : "Mulai sekarang tim dan layar publik tidak melihat skor atau solve baru. Skor tim sendiri tetap langsung, dan panel admin serta hasil akhir tetap langsung. Buka beku saat pengumuman pemenang."
        }
        confirmLabel={clock.frozen ? "Buka beku" : "Bekukan"}
        loading={busy}
        error={dialogError}
        onConfirm={async () => {
          if (
            await run(
              () => setScoreboardFreeze({ frozen: !clock.frozen }),
              clock.frozen ? "Papan skor dibuka." : "Papan skor dibekukan.",
            )
          )
            setFreezeOpen(false);
        }}
      />

      <ConfirmDialog
        open={resetOpen}
        onOpenChange={setResetOpen}
        title="Reset data CTF (latihan)?"
        description="Semua solve, percobaan, hint yang dibuka, koreksi skor, dan pengumuman dihapus, lalu jam kembali ke Belum dimulai. Challenge, flag, hint, dan fase tetap ada. Tidak bisa dibatalkan."
        confirmLabel="Reset"
        tone="danger"
        loading={busy}
        error={dialogError}
        onConfirm={async () => {
          if (await run(() => resetCtf(), "Data CTF direset.")) setResetOpen(false);
        }}
      />

      <ConfirmDialog
        open={adjust !== null}
        onOpenChange={(o) => !o && setAdjust(null)}
        title={adjust ? `Koreksi skor ${adjust.name}` : "Koreksi skor"}
        description="Selisih positif menambah, negatif mengurangi. Alasan wajib dan tercatat di audit bersama nilai sebelum dan sesudah."
        confirmLabel="Simpan koreksi"
        loading={busy}
        error={dialogError}
        confirmDisabled={!adjustValid}
        onConfirm={async () => {
          if (!adjust) return;
          if (
            await run(
              () => adjustScore({ teamId: adjust.teamId, delta: deltaNum, reason }),
              "Koreksi tersimpan.",
            )
          )
            setAdjust(null);
        }}
      >
        <div className="mt-4 flex flex-col gap-3">
          <label className="text-ink-muted text-base font-medium" htmlFor="ctf-delta">
            Selisih poin (mis. -50 atau 100)
          </label>
          <input
            id="ctf-delta"
            className={field}
            inputMode="numeric"
            value={delta}
            onChange={(e) => setDelta(e.target.value.replace(/[^0-9-]/g, ""))}
          />
          <label className="text-ink-muted text-base font-medium" htmlFor="ctf-reason">
            Alasan
          </label>
          <input
            id="ctf-reason"
            className={field}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}
