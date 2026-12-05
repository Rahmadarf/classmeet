"use client";

import { useId, useState } from "react";
import { createMatch } from "@/lib/futsal/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { TeamOption } from "@/lib/futsal/standings";

const field =
  "rounded-control border-line bg-field text-ink min-h-12 w-full border px-4 text-lg focus:border-brand-text disabled:opacity-60";

/**
 * Tambah pertandingan manual (admin dan PIC): dua tim berbeda (dari tabel Tim), tahap (fase grup, semifinal, juara 3, final), grup A/B untuk fase grup, nomor dan jam sesi
 * opsional, serta label opsional. Semifinal dan final dibuat di sini sesudah fase grup selesai (timnya baru diketahui); fase grup biasanya masuk lewat Impor jadwal.
 */
export function FutsalMatchDialog({
  open,
  teams,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  teams: TeamOption[];
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const uid = useId();
  const [teamA, setTeamA] = useState("");
  const [teamB, setTeamB] = useState("");
  const [label, setLabel] = useState("");
  const [kickoff, setKickoff] = useState("");
  const [phase, setPhase] = useState<"group" | "semifinal" | "third" | "final">("group");
  // "auto" = ikut grup tim (bila kedua tim sudah satu grup); "" = tanpa grup; "A".."D" = paksa grup (database menolak tim yang sudah di grup lain)
  const [grp, setGrp] = useState("auto");
  const [matchNo, setMatchNo] = useState("");
  const [slot, setSlot] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    onOpenChange(false);
    window.setTimeout(() => {
      setTeamA("");
      setTeamB("");
      setLabel("");
      setKickoff("");
      setPhase("group");
      setGrp("auto");
      setMatchNo("");
      setSlot("");
      setError(null);
    }, 200);
  };

  const noOk = matchNo === "" || (/^\d{1,5}$/.test(matchNo) && Number(matchNo) >= 1);
  const gA = teams.find((t) => t.id === teamA)?.grp ?? null;
  const gB = teams.find((t) => t.id === teamB)?.grp ?? null;
  const autoGrp = gA !== null && gA === gB ? gA : null;
  const valid = teamA !== "" && teamB !== "" && teamA !== teamB && label.trim().length <= 40 && slot.trim().length <= 20 && noOk;

  const submit = async () => {
    if (busy || !valid) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createMatch({
        teamA,
        teamB,
        label: label.trim() || null,
        kickoffAt: kickoff ? new Date(kickoff).toISOString() : null,
        phase,
        grp: phase === "group" ? (grp === "auto" ? autoGrp : grp === "" ? null : grp) : null,
        matchNo: matchNo === "" ? null : Number(matchNo),
        slot: slot.trim() === "" ? null : slot.trim(),
      });
      if (res.ok) {
        onDone();
        close();
      } else {
        setError(res.message);
      }
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  const options = (exclude: string) =>
    teams.map((t) => (
      <option key={t.id} value={t.id} disabled={t.id === exclude}>
        {t.name}
        {t.grp ? ` (Grup ${t.grp})` : ""}
      </option>
    ));

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[92dvh] w-[min(520px,92vw)] overflow-y-auto">
        <DialogTitle className="text-ink text-2xl font-bold">Tambah pertandingan</DialogTitle>
        <DialogDescription className="text-ink-muted text-base">
          Pilih dua tim. Pertandingan baru berstatus Terjadwal; admin atau PIC menekan Mulai saat kick-off.
        </DialogDescription>
        <div className="mt-4 flex flex-col gap-4">
          <label htmlFor={`${uid}-a`} className="flex flex-col gap-1.5">
            <span className="text-ink text-base font-semibold">Tim A</span>
            <select id={`${uid}-a`} className={field} value={teamA} onChange={(e) => setTeamA(e.target.value)} disabled={busy}>
              <option value="">Pilih tim…</option>
              {options(teamB)}
            </select>
          </label>
          <label htmlFor={`${uid}-b`} className="flex flex-col gap-1.5">
            <span className="text-ink text-base font-semibold">Tim B</span>
            <select id={`${uid}-b`} className={field} value={teamB} onChange={(e) => setTeamB(e.target.value)} disabled={busy}>
              <option value="">Pilih tim…</option>
              {options(teamA)}
            </select>
          </label>
          <label htmlFor={`${uid}-p`} className="flex flex-col gap-1.5">
            <span className="text-ink text-base font-semibold">Tahap</span>
            <select id={`${uid}-p`} className={field} value={phase} onChange={(e) => setPhase(e.target.value as typeof phase)} disabled={busy}>
              <option value="group">Fase grup</option>
              <option value="semifinal">Semifinal</option>
              <option value="third">Perebutan Juara 3</option>
              <option value="final">Final</option>
            </select>
          </label>
          {phase === "group" ? (
            <label htmlFor={`${uid}-g`} className="flex flex-col gap-1.5">
              <span className="text-ink text-base font-semibold">Grup</span>
              <select id={`${uid}-g`} className={field} value={grp} onChange={(e) => setGrp(e.target.value)} disabled={busy}>
                <option value="auto">{autoGrp ? `Otomatis (Grup ${autoGrp})` : "Otomatis (ikut grup tim)"}</option>
                <option value="">Tanpa grup</option>
                {["A", "B", "C", "D"].map((g) => (
                  <option key={g} value={g}>
                    Grup {g}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label htmlFor={`${uid}-l`} className="flex flex-col gap-1.5">
            <span className="text-ink text-base font-semibold">Label (opsional)</span>
            <input
              id={`${uid}-l`}
              className={field}
              value={label}
              maxLength={40}
              placeholder="mis. Grup A, Semifinal"
              onChange={(e) => setLabel(e.target.value)}
              disabled={busy}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label htmlFor={`${uid}-n`} className="flex flex-col gap-1.5">
              <span className="text-ink text-base font-semibold">No. match (opsional)</span>
              <input id={`${uid}-n`} inputMode="numeric" className={field} value={matchNo} onChange={(e) => setMatchNo(e.target.value.replace(/\D/g, "").slice(0, 5))} disabled={busy} />
            </label>
            <label htmlFor={`${uid}-s`} className="flex flex-col gap-1.5">
              <span className="text-ink text-base font-semibold">Jam sesi (opsional)</span>
              <input id={`${uid}-s`} className={field} value={slot} maxLength={20} placeholder="06.30 - 06.42" onChange={(e) => setSlot(e.target.value)} disabled={busy} />
            </label>
          </div>
          <label htmlFor={`${uid}-k`} className="flex flex-col gap-1.5">
            <span className="text-ink text-base font-semibold">Jam kick-off (opsional)</span>
            <input
              id={`${uid}-k`}
              type="datetime-local"
              className={field}
              value={kickoff}
              onChange={(e) => setKickoff(e.target.value)}
              disabled={busy}
            />
          </label>
          {error ? (
            <p role="alert" className="text-bad-text text-base font-medium">
              {error}
            </p>
          ) : null}
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={close} disabled={busy}>
            Batal
          </Button>
          <Button onClick={() => void submit()} disabled={!valid} loading={busy} loadingText="Menyimpan…">
            Simpan
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
