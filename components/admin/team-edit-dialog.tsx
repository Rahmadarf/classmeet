"use client";

import { useId, useState } from "react";
import { renameTeam } from "@/app/admin/teams/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

const field =
  "rounded-control border-line bg-field text-ink min-h-12 w-full border px-4 text-lg focus:border-brand-text disabled:opacity-60";

/**
 * Ubah tim: hanya nama (boleh di semua status game). Saldo diubah lewat Koreksi saldo, anggota lewat dialog Anggota, dan kartu QR,
 * username, serta kode cadangan tidak berubah. Nama kembar (tanpa membedakan huruf) ditolak oleh database.
 */
export function TeamEditDialog({
  team,
  onOpenChange,
  onDone,
}: {
  team: { id: string; name: string } | null;
  onOpenChange: (open: boolean) => void;
  onDone: (name: string) => void;
}) {
  return (
    <Dialog open={team !== null} onOpenChange={onOpenChange}>
      {team ? (
        <DialogContent className="w-[min(480px,92vw)]">
          <EditForm key={team.id} team={team} onCancel={() => onOpenChange(false)} onDone={onDone} />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function EditForm({
  team,
  onCancel,
  onDone,
}: {
  team: { id: string; name: string };
  onCancel: () => void;
  onDone: (name: string) => void;
}) {
  const uid = useId();
  const [name, setName] = useState(team.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = name.trim();
  const valid = trimmed.length >= 2 && trimmed.length <= 40;
  const changed = trimmed !== team.name;

  const submit = async () => {
    if (busy || !valid || !changed) return;
    setBusy(true);
    setError(null);
    try {
      const res = await renameTeam({ teamId: team.id, name });
      if (res.ok) onDone(res.data.name);
      else setError(res.message);
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogTitle className="text-ink pr-12 text-2xl leading-tight font-semibold">Ubah tim</DialogTitle>
      <DialogDescription className="text-ink-muted text-base">
        Mengganti nama tim <strong className="text-ink">{team.name}</strong>. Saldo, aset, anggota, dan kartu
        QR tidak berubah, jadi kartu yang sudah dicetak tetap berlaku.
      </DialogDescription>
      <label htmlFor={`${uid}-nama`} className="text-ink-muted text-lg font-medium">
        Nama tim
      </label>
      <input
        id={`${uid}-nama`}
        autoFocus
        autoComplete="off"
        maxLength={40}
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={field}
      />
      {error ? (
        <p role="alert" className="text-bad-text text-base font-semibold">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-3">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          Batal
        </Button>
        <Button type="submit" loading={busy} loadingText="Menyimpan…" disabled={!valid || !changed}>
          Simpan
        </Button>
      </div>
    </form>
  );
}
