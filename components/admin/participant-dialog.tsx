"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { saveTeamMember } from "@/app/admin/teams/members-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { ParticipantRow } from "@/lib/admin/data";

const field =
  "rounded-control border-line bg-field text-ink min-h-12 w-full border px-4 text-lg focus:border-brand-text disabled:opacity-60";

export type ParticipantTarget = { mode: "add"; teamId: string } | { mode: "edit"; row: ParticipantRow };

/**
 * Tambah atau ubah satu peserta: nama, kelas, tim (boleh dipindah), dan peran Ketua. Memakai `saveTeamMember`
 * (`admin_upsert_team_member`); nama dan kelas tidak pernah masuk audit.
 */
export function ParticipantDialog({
  target,
  teams,
  onOpenChange,
  onDone,
}: {
  target: ParticipantTarget | null;
  teams: { id: string; name: string }[];
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  if (!target) return <Dialog open={false} onOpenChange={onOpenChange} />;
  // `key` memulai ulang formulir (keadaan awal dari `target`) tiap kali dialog dibuka untuk peserta lain.
  const key = target.mode === "edit" ? `e${target.row.id}` : `a${target.teamId}`;
  return <Form key={key} target={target} teams={teams} onOpenChange={onOpenChange} onDone={onDone} />;
}

function Form({
  target,
  teams,
  onOpenChange,
  onDone,
}: {
  target: ParticipantTarget;
  teams: { id: string; name: string }[];
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const uid = useId();
  const edit = target.mode === "edit" ? target.row : null;
  const [name, setName] = useState(edit?.name ?? "");
  const [className, setClassName] = useState(edit?.className ?? "");
  const [teamId, setTeamId] = useState(edit?.teamId ?? (target.mode === "add" ? target.teamId : ""));
  const [captain, setCaptain] = useState(edit?.captain ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changed =
    !edit ||
    name.trim() !== edit.name ||
    className.trim() !== (edit.className ?? "") ||
    teamId !== edit.teamId ||
    captain !== edit.captain;
  const valid = name.trim() !== "" && teamId !== "";

  const submit = async () => {
    if (busy || !valid || !changed) return;
    setBusy(true);
    setError(null);
    try {
      const res = await saveTeamMember({
        memberId: edit?.id ?? null,
        teamId,
        name,
        className: className.trim() === "" ? null : className,
        captain,
      });
      if (res.ok) {
        toast.success(edit ? "Peserta diperbarui." : "Peserta ditambahkan.");
        onOpenChange(false);
        onDone();
      } else {
        setError(res.message);
      }
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => (busy ? undefined : onOpenChange(o))}>
      <DialogContent className="w-[min(560px,94vw)]">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <DialogTitle className="text-ink pr-12 text-2xl leading-tight font-semibold">
            {edit ? "Ubah peserta" : "Tambah peserta"}
          </DialogTitle>
          <DialogDescription className="text-ink-muted text-base">
            {edit
              ? "Mengganti tim memindahkan peserta ke tim itu."
              : "Peserta baru langsung masuk ke tim yang dipilih."}
          </DialogDescription>

          <label htmlFor={`${uid}-nama`} className="text-ink-muted text-base font-medium">
            Nama
          </label>
          <input
            id={`${uid}-nama`}
            autoFocus
            autoComplete="off"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={field}
          />
          <label htmlFor={`${uid}-kelas`} className="text-ink-muted text-base font-medium">
            Kelas (boleh kosong)
          </label>
          <input
            id={`${uid}-kelas`}
            autoComplete="off"
            maxLength={40}
            value={className}
            onChange={(e) => setClassName(e.target.value)}
            placeholder="mis. XI IPA 1"
            className={field}
          />
          <label htmlFor={`${uid}-tim`} className="text-ink-muted text-base font-medium">
            Tim
          </label>
          <select
            id={`${uid}-tim`}
            value={teamId}
            onChange={(e) => setTeamId(e.target.value)}
            className={field}
          >
            {teamId === "" ? <option value="">Pilih tim</option> : null}
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <label className="text-ink flex min-h-11 items-center gap-3 text-base font-medium">
            <input
              type="checkbox"
              checked={captain}
              onChange={(e) => setCaptain(e.target.checked)}
              className="size-5"
            />
            Ketua tim
          </label>

          {error ? (
            <p role="alert" className="text-bad-text text-base font-semibold">
              {error}
            </p>
          ) : null}

          <div className="flex justify-end gap-3">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
              Batal
            </Button>
            <Button type="submit" loading={busy} loadingText="Menyimpan…" disabled={!valid || !changed}>
              Simpan
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
