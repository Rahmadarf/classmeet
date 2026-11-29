"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { saveJudiConfig, settleJudiRound, voidJudiRound } from "@/app/admin/judi/actions";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { fetchAdminJudi } from "@/lib/judi/data";
import {
  configProblem,
  formatPercent,
  netOf,
  percentTable,
  roundTotals,
  type AdminJudi,
  type AdminJudiRound,
  type JudiRoundStatus,
} from "@/lib/judi/view";
import { formatRupiah, formatTimeWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";

const POLL_MS = 6_000;

const field =
  "rounded-control border-line bg-field text-ink min-h-11 w-full border px-3 text-base focus:border-brand-text disabled:opacity-60";

const STATUS: Record<JudiRoundStatus, { label: string; tone: "ok" | "bad" | "accent" }> = {
  lobby: { label: "Lobi", tone: "accent" },
  running: { label: "Berjalan", tone: "accent" },
  settled: { label: "Selesai", tone: "ok" },
  void: { label: "Dibatalkan", tone: "bad" },
};

/** Angka dari kolom teks; kosong atau bukan angka → NaN (ditolak `configProblem`). */
const num = (v: string) => (/^\d+$/.test(v) ? Number(v) : Number.NaN);
/** Persen (boleh desimal, mis. "12,5") → basis poin. */
const bpsOf = (v: string) => {
  if (!/^\d+([.,]\d{1,2})?$/.test(v)) return Number.NaN;
  return Math.round(Number(v.replace(",", ".")) * 100);
};
const pctText = (bps: number) => String(bps / 100).replace(".", ",");

export function JudiAdmin({ initial }: { initial: AdminJudi }) {
  const supabase = useMemo(() => createClient(), []);
  const { data, stale, refresh } = useLivePage({
    key: qk.admin("judi"),
    label: "judi",
    initial,
    fetch: () => fetchAdminJudi(supabase),
    pollMs: POLL_MS,
  });

  const [draft, setDraft] = useState({
    target: String(initial.config.targetBenar),
    step: pctText(initial.config.stepBps),
    max: pctText(initial.config.maxBps),
    min: String(initial.config.minBid),
    maxBid: String(initial.config.maxBid),
  });
  const [saving, setSaving] = useState(false);
  const parsed = {
    targetBenar: num(draft.target),
    stepBps: bpsOf(draft.step),
    maxBps: bpsOf(draft.max),
    minBid: num(draft.min),
    maxBid: num(draft.maxBid),
  };
  const problem = configProblem(parsed);
  const preview = problem === null ? percentTable(parsed, 3) : [];

  async function submit() {
    if (problem !== null) return;
    setSaving(true);
    try {
      const res = await saveJudiConfig(parsed);
      if (res.ok) {
        toast.success("Aturan pos judi disimpan. Berlaku untuk ronde baru.");
        await refresh();
      } else toast.error(res.message);
    } catch {
      toast.error("Koneksi bermasalah. Coba lagi.");
    } finally {
      setSaving(false);
    }
  }

  const [voiding, setVoiding] = useState<AdminJudiRound | null>(null);
  const [settling, setSettling] = useState<AdminJudiRound | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  async function confirmVoid() {
    if (!voiding) return;
    setBusy(true);
    setDialogError(null);
    try {
      const res = await voidJudiRound({ roundId: voiding.id, reason });
      if (res.ok) {
        toast.success("Ronde dibatalkan. Bid dikembalikan ke tim.");
        setVoiding(null);
        setReason("");
        await refresh();
      } else setDialogError(res.message);
    } catch {
      setDialogError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmSettle() {
    if (!settling) return;
    setBusy(true);
    setDialogError(null);
    try {
      const res = await settleJudiRound({ roundId: settling.id });
      if (res.ok) {
        toast.success("Ronde diselesaikan. Saldo tim sudah ditambah.");
        setSettling(null);
        await refresh();
      } else setDialogError(res.message);
    } catch {
      setDialogError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  const t = data.totals;
  const open = data.rounds.filter((r) => r.status === "lobby" || r.status === "running");

  return (
    <div className="flex flex-col gap-6">
      {stale ? (
        <p role="status" className="text-ink-muted text-sm font-medium">
          Data belum diperbarui. Menampilkan data terakhir.
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="Ronde selesai" value={String(t.roundsSettled)} />
        <Stat label="Total bid (ronde selesai)" value={formatRupiah(t.totalBid)} />
        <Stat label="Total dikembalikan" value={formatRupiah(t.totalPayout)} />
        <Stat label="Bid tertahan (ronde berjalan)" value={formatRupiah(t.openBid)} />
      </div>

      <Card aria-label="Aturan">
        <CardHeader eyebrow="Aturan" title="Taruhan dan hasil" />
        <p className="text-ink-muted mb-4 text-base">
          Di akhir ronde tiap tim mendapat kembali sebagian bid. Persentasenya naik per jawaban benar dan
          tepat 100% di target benar; di atas target lebih dari 100%. Aturan disalin ke ronde saat ronde
          dibuat, jadi perubahan tidak memengaruhi ronde yang sedang berjalan atau sudah selesai.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            id="judi-target"
            label="Target benar (balik modal)"
            value={draft.target}
            onChange={(v) => setDraft((d) => ({ ...d, target: v.replace(/\D/g, "") }))}
          />
          <Field
            id="judi-step"
            label="Naik per benar (%)"
            value={draft.step}
            onChange={(v) => setDraft((d) => ({ ...d, step: v.replace(/[^\d.,]/g, "") }))}
          />
          <Field
            id="judi-max"
            label="Batas atas hasil (%)"
            value={draft.max}
            onChange={(v) => setDraft((d) => ({ ...d, max: v.replace(/[^\d.,]/g, "") }))}
          />
          <Field
            id="judi-min"
            label="Bid minimal (Rp)"
            value={draft.min}
            onChange={(v) => setDraft((d) => ({ ...d, min: v.replace(/\D/g, "") }))}
          />
          <Field
            id="judi-maxbid"
            label="Bid maksimal (Rp)"
            value={draft.maxBid}
            onChange={(v) => setDraft((d) => ({ ...d, maxBid: v.replace(/\D/g, "") }))}
          />
        </div>
        {problem ? (
          <p role="alert" className="text-bad-text mt-3 text-base font-semibold">
            {problem}
          </p>
        ) : (
          <div className="mt-4">
            <p className="text-ink-muted text-sm font-medium">
              Dengan 0 benar tim mendapat kembali{" "}
              {formatPercent(Math.max(0, 10_000 - parsed.targetBenar * parsed.stepBps))}. Contoh bid Rp
              100.000:
            </p>
            <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
              {preview.map((r) => (
                <li key={r.correct} className="flex justify-between gap-3 text-base">
                  <span className="text-ink">
                    {r.correct} benar
                    {r.breakEven ? (
                      <span className="text-ok-text ml-2 text-sm font-semibold">balik modal</span>
                    ) : null}
                  </span>
                  <span className="money text-ink font-semibold">
                    {formatRupiah(Math.floor((100_000 * r.pctBps) / 10_000))}
                    <span className="text-ink-muted ml-2 text-sm font-medium">{formatPercent(r.pctBps)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-4 flex justify-end">
          <Button
            onClick={() => void submit()}
            loading={saving}
            loadingText="Menyimpan…"
            disabled={problem !== null}
          >
            Simpan aturan
          </Button>
        </div>
      </Card>

      <Card aria-label="Pos judi">
        <CardHeader eyebrow="Pos" title={`Pos judi (${data.posts.length})`} />
        {data.posts.length === 0 ? (
          <p className="text-ink-muted text-base">
            Belum ada pos judi. Tambahkan lewat halaman Pos (tombol +, pilih jenis “Pos judi”); penjaganya
            memakai halaman Taruhan.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {data.posts.map((p) => (
              <li key={p.id} className="bg-tint text-ink rounded-control px-3 py-2 text-base font-semibold">
                {p.name} <span className="text-ink-muted font-medium">· {p.location}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card aria-label="Ronde">
        <CardHeader
          eyebrow="Riwayat"
          title={`Ronde (${data.rounds.length}${open.length ? `, ${open.length} belum selesai` : ""})`}
        />
        {data.rounds.length === 0 ? (
          <p className="text-ink-muted text-base">Belum ada ronde.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {data.rounds.map((r) => (
              <RoundItem
                key={r.id}
                round={r}
                onSettle={() => {
                  setDialogError(null);
                  setSettling(r);
                }}
                onVoid={() => {
                  setDialogError(null);
                  setReason("");
                  setVoiding(r);
                }}
              />
            ))}
          </ul>
        )}
      </Card>

      <ConfirmDialog
        open={settling !== null}
        onOpenChange={(o) => !o && setSettling(null)}
        title="Selesaikan ronde paksa?"
        description={
          settling ? (
            <>
              Saldo {settling.entries.length} tim di {settling.postName} akan ditambah sesuai jumlah benar
              yang tercatat saat ini. Tidak bisa diurungkan.
            </>
          ) : null
        }
        confirmLabel="Selesaikan"
        loading={busy}
        error={dialogError}
        onConfirm={() => void confirmSettle()}
      />
      <ConfirmDialog
        open={voiding !== null}
        onOpenChange={(o) => !o && setVoiding(null)}
        title="Batalkan ronde?"
        description={
          voiding ? (
            <>
              Semua bid di {voiding.postName} dikembalikan penuh ke {voiding.entries.length} tim dan ronde
              ditutup. Alasan dicatat di Audit.
            </>
          ) : null
        }
        confirmLabel="Batalkan ronde"
        tone="danger"
        loading={busy}
        error={dialogError}
        confirmDisabled={reason.trim().length < 3}
        onConfirm={() => void confirmVoid()}
      >
        <label htmlFor="judi-alasan" className="text-ink-muted mt-4 block text-base font-medium">
          Alasan (min. 3 karakter)
        </label>
        <input
          id="judi-alasan"
          className={field}
          value={reason}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
        />
      </ConfirmDialog>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card className="p-4">
      <p className="text-ink-muted text-sm font-medium">{label}</p>
      <p className="money text-ink mt-1 text-2xl font-bold">{value}</p>
    </Card>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="text-ink-muted text-base font-medium" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className={field}
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function RoundItem({
  round,
  onSettle,
  onVoid,
}: {
  round: AdminJudiRound;
  onSettle: () => void;
  onVoid: () => void;
}) {
  const s = STATUS[round.status];
  const totals = roundTotals(round.entries);
  const unfinished = round.status === "lobby" || round.status === "running";
  return (
    <li className="rounded-panel border-line border px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-ink text-lg font-semibold">
            {round.postName} <Chip tone={s.tone}>{s.label}</Chip>
          </p>
          <p className="text-ink-muted money text-sm font-medium">
            {formatTimeWib(round.createdAt)} WIB · {totals.teams} tim · target {round.targetBenar} benar · bid{" "}
            {formatRupiah(totals.totalBid)}
            {round.status === "settled" ? ` → kembali ${formatRupiah(totals.totalPayout)}` : ""}
            {round.note ? ` · ${round.note}` : ""}
          </p>
        </div>
        {unfinished ? (
          <div className="flex gap-2">
            {round.status === "running" ? (
              <Button size="sm" variant="secondary" onClick={onSettle}>
                Selesaikan paksa
              </Button>
            ) : null}
            <Button size="sm" variant="danger" onClick={onVoid}>
              Batalkan
            </Button>
          </div>
        ) : null}
      </div>
      {round.entries.length > 0 ? (
        <details className="mt-2">
          <summary className="text-brand-text cursor-pointer text-sm font-semibold">
            Peserta ({round.entries.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {round.entries.map((e) => {
              const net = netOf(e);
              return (
                <li key={e.teamId} className="flex flex-wrap items-baseline justify-between gap-3 text-base">
                  <span className="text-ink">
                    {e.teamName} <span className="text-ink-muted">· {e.correctCount} benar</span>
                  </span>
                  <span className="money text-ink">
                    {formatRupiah(e.amount)} → {formatRupiah(e.payout)}
                    <span
                      className={
                        net < 0
                          ? "text-bad-text ml-2 text-sm font-semibold"
                          : "text-ok-text ml-2 text-sm font-semibold"
                      }
                    >
                      {net === 0 ? "impas" : `${net < 0 ? "−" : "+"}${formatRupiah(Math.abs(net))}`}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </details>
      ) : null}
    </li>
  );
}
