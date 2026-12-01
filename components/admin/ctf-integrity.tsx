"use client";

import { ShieldAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { saveIntegrity, voidViolation } from "@/app/admin/ctf/actions";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { fetchAdminCtfIntegrity, type AdminIntegrity, type AdminIntegrityEvent } from "@/lib/ctf/data";
import {
  describeSchedule,
  KIND_LABEL,
  MODE_KEYS,
  MODE_LABEL,
  parseSteps,
  type IntegrityMode,
} from "@/lib/ctf/integrity";
import { formatTimeSecondsWib } from "@/lib/money";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const POLL_MS = 5_000;
const SHOWN_EVENTS = 40;

const field =
  "rounded-control border-line bg-field text-ink min-h-11 w-full border px-3 text-base focus:border-brand-text disabled:opacity-60";

const MODE_HINT: Record<IntegrityMode, string> = {
  off: "Peserta tidak melihat mode ujian dan tidak ada yang dicatat. Cocok untuk latihan.",
  log: "Mode ujian aktif dan kejadian dicatat, tetapi poin tidak dipotong.",
  strict:
    "Mode ujian aktif. Pelanggaran memotong poin sesuai jadwal dan tombol Keluar peserta dimatikan sampai selesai.",
};

/**
 * Kartu Integritas di /admin/ctf: mode (off/log/strict), jadwal potongan (hanya saat setup), ringkasan per tim, dan kejadian terakhir
 * dengan tombol batal (salah deteksi: poin kembali, alasan wajib, tercatat di audit). Peramban hanya mendeteksi; pemotongan
 * dilakukan database (scripts/sql/ctf-integrity.sql).
 */
export function CtfIntegrityCard({ initial }: { initial: AdminIntegrity }) {
  const supabase = useMemo(() => createClient(), []);
  const { data, refresh } = useLivePage({
    key: qk.admin("ctf-integrity"),
    label: "integritas CTF",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchAdminCtfIntegrity(supabase),
  });

  const editable = data.state === "setup";
  const [mode, setMode] = useState<IntegrityMode>(initial.mode);
  const [stepsText, setStepsText] = useState(initial.steps.join(", "));
  const [saving, setSaving] = useState(false);
  const [target, setTarget] = useState<AdminIntegrityEvent | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const steps = parseSteps(stepsText);
  const stepsValid = !editable || steps !== null;
  const dirty =
    mode !== data.mode || (editable && steps !== null && steps.join(",") !== data.steps.join(","));

  async function submit() {
    if (!stepsValid) return;
    setSaving(true);
    try {
      const res = await saveIntegrity({ mode, ...(editable && steps ? { steps } : {}) });
      if (res.ok) {
        toast.success("Pengaturan integritas disimpan.");
        await refresh();
      } else toast.error(res.message);
    } catch {
      toast.error("Koneksi bermasalah. Coba lagi.");
    } finally {
      setSaving(false);
    }
  }

  async function confirmVoid() {
    if (!target) return;
    setBusy(true);
    setDialogError(null);
    try {
      const res = await voidViolation({ eventId: target.id, reason });
      if (!res.ok) {
        setDialogError(res.message);
        return;
      }
      toast.success("Pelanggaran dibatalkan, poin dikembalikan.");
      setTarget(null);
      setReason("");
      await refresh();
    } catch {
      setDialogError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  const events = data.events.slice(0, SHOWN_EVENTS);

  return (
    <Card aria-label="Integritas peserta">
      <CardHeader
        eyebrow="Pengaturan"
        title="Integritas peserta"
        action={<ShieldAlert className="text-brand-text size-6" aria-hidden />}
      />
      <p className="text-ink-muted text-base">
        Peramban tidak bisa mencegah peserta pindah tab atau window, tetapi bisa mendeteksinya. Pada mode
        Ketat, tim yang pindah tab atau window, keluar layar penuh, atau membuka tab dan perangkat kedua
        dipotong poinnya sesuai jadwal. Skor tidak turun di bawah 0.
      </p>

      <div
        role="radiogroup"
        aria-label="Mode integritas"
        className="bg-tint mt-4 grid grid-cols-3 gap-1 rounded-full p-1"
      >
        {MODE_KEYS.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            onClick={() => setMode(m)}
            className={cn(
              "min-h-11 rounded-full text-base",
              mode === m ? "bg-card text-ink shadow-card font-semibold" : "text-ink-muted font-medium",
            )}
          >
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>
      <p className="text-ink-muted mt-2 text-sm">{MODE_HINT[mode]}</p>

      <div className="mt-4">
        <label className="text-ink-muted text-base font-medium" htmlFor="ctf-steps">
          Jadwal potongan (poin per pelanggaran, pisahkan dengan koma; angka terakhir berulang)
        </label>
        <input
          id="ctf-steps"
          className={cn(field, "mt-1")}
          inputMode="numeric"
          value={stepsText}
          disabled={!editable}
          aria-invalid={editable && steps === null ? true : undefined}
          onChange={(e) => setStepsText(e.target.value.replace(/[^0-9, ]/g, ""))}
        />
        <p className="text-ink-muted tnum mt-1 text-sm">
          {steps ? `Pelanggaran: ${describeSchedule(steps)}.` : "Isi 1 sampai 10 angka (1 sampai 10000)."}
          {!editable ? " Jadwal terkunci setelah kompetisi dimulai." : ""}
        </p>
      </div>

      <div className="mt-4 flex justify-end">
        <Button
          onClick={() => void submit()}
          loading={saving}
          loadingText="Menyimpan…"
          disabled={!dirty || !stepsValid}
        >
          Simpan pengaturan
        </Button>
      </div>

      <h3 className="text-ink mt-6 text-lg font-semibold">Per tim</h3>
      {data.teams.length === 0 ? (
        <p className="text-ink-muted mt-2 text-base">Belum ada tim.</p>
      ) : (
        <ul className="mt-2 flex flex-col">
          <li
            aria-hidden
            className="text-ink-muted grid grid-cols-[1fr_110px_120px_150px] gap-3 px-1 pb-1 text-sm font-semibold"
          >
            <span>Tim</span>
            <span className="text-right">Pelanggaran</span>
            <span className="text-right">Dipotong</span>
            <span className="text-right">Terakhir terlihat</span>
          </li>
          {data.teams.map((t) => (
            <li
              key={t.teamId}
              className="border-line grid grid-cols-[1fr_110px_120px_150px] items-center gap-3 border-t px-1 py-2 text-base"
            >
              <span className="text-ink min-w-0 truncate font-semibold">{t.team}</span>
              <span
                className={cn(
                  "tnum text-right font-semibold",
                  t.violations > 0 ? "text-accent-text" : "text-ink-muted",
                )}
              >
                {t.violations}
              </span>
              <span className="text-ink tnum text-right">{t.deducted > 0 ? `−${t.deducted}` : "0"}</span>
              <span className="text-ink-muted tnum text-right text-sm">
                {t.lastSeen ? formatTimeSecondsWib(t.lastSeen) : "belum"}
              </span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="text-ink mt-6 text-lg font-semibold">Kejadian terakhir</h3>
      {events.length === 0 ? (
        <p className="text-ink-muted mt-2 text-base">Belum ada kejadian.</p>
      ) : (
        <ul className="mt-2 flex flex-col">
          {events.map((e) => (
            <li
              key={e.id}
              className="border-line flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-1 py-2 text-base"
            >
              <span className="text-ink-muted tnum text-sm">{formatTimeSecondsWib(e.createdAt)}</span>
              <span className="text-ink font-semibold">{e.team}</span>
              <span className="text-ink-muted">{KIND_LABEL[e.kind] ?? e.kind}</span>
              <span className="ml-auto flex items-center gap-3">
                {e.voidedAt ? (
                  <Chip tone="neutral" title={e.voidReason ?? undefined}>
                    Dibatalkan
                  </Chip>
                ) : e.n !== null ? (
                  <Chip tone="accent">
                    Ke-{e.n} · {e.penalty > 0 ? `−${e.penalty}` : "tanpa potongan"}
                  </Chip>
                ) : e.merged ? (
                  <Chip tone="neutral">Digabung</Chip>
                ) : (
                  <Chip tone="neutral">Dicatat</Chip>
                )}
                {e.n !== null && !e.voidedAt ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setTarget(e);
                      setReason("");
                      setDialogError(null);
                    }}
                  >
                    Batalkan
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={target !== null}
        onOpenChange={(o) => !o && setTarget(null)}
        title={target ? `Batalkan pelanggaran ke-${target.n} ${target.team}?` : "Batalkan pelanggaran?"}
        description={
          target
            ? `Poin yang dipotong (${target.penalty}) dikembalikan dan hitungan pelanggaran tim berkurang satu. Alasan wajib dan tercatat di audit.`
            : ""
        }
        confirmLabel="Batalkan pelanggaran"
        loading={busy}
        error={dialogError}
        confirmDisabled={reason.trim().length < 3}
        onConfirm={() => void confirmVoid()}
      >
        <div className="mt-4 flex flex-col gap-2">
          <label className="text-ink-muted text-base font-medium" htmlFor="ctf-void-reason">
            Alasan
          </label>
          <input
            id="ctf-void-reason"
            className={field}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      </ConfirmDialog>
    </Card>
  );
}
