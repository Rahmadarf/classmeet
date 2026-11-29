"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { deleteTeamMember, saveTeamMember } from "@/app/admin/teams/members-actions";
import { ParticipantDialog, type ParticipantTarget } from "@/components/admin/participant-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { DataTable } from "@/components/ui/data-table";
import { IconButton } from "@/components/ui/icon-button";
import { fetchParticipantsPage, type ParticipantRow, type ParticipantsPage } from "@/lib/admin/data";
import {
  filterParticipants,
  isFiltered,
  NO_FILTER,
  type ParticipantFilter,
  type RoleFilter,
} from "@/lib/admin/participants";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";

const POLL_MS = 10_000;

const field =
  "rounded-control border-line bg-field text-ink min-h-11 border px-3 text-base focus:border-brand-text";

/**
 * Peserta: semua anggota semua tim dalam satu daftar. Cari (nama, kelas, tim), saring menurut peran dan tim (di klien), ubah
 * data atau pindah tim (dialog), ganti peran dengan satu klik pada lencana peran, hapus (dua langkah). Semua perubahan lewat
 * `saveTeamMember` / `deleteTeamMember` (fungsi admin; audit hanya mencatat id, tidak pernah nama atau kelas).
 */
export function ParticipantsBoard({ initial }: { initial: ParticipantsPage }) {
  const uid = useId();
  const supabase = useMemo(() => createClient(), []);
  const queryClient = useQueryClient();
  const {
    data: page,
    stale,
    refresh,
  } = useLivePage({
    key: qk.admin("participants"),
    label: "peserta",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchParticipantsPage(supabase),
  });
  const [filter, setFilter] = useState<ParticipantFilter>(NO_FILTER);
  const [target, setTarget] = useState<ParticipantTarget | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const shown = filterParticipants(page.rows, filter);
  const captains = page.rows.filter((r) => r.captain).length;

  /** Muat ulang daftar ini dan kolom Anggota di halaman Tim. */
  const changed = async () => {
    void queryClient.invalidateQueries({ queryKey: qk.admin("teams") });
    await refresh();
  };

  const toggleRole = async (r: ParticipantRow) => {
    if (busyId !== null) return;
    setBusyId(r.id);
    setError(null);
    try {
      const res = await saveTeamMember({
        memberId: r.id,
        teamId: r.teamId,
        name: r.name,
        className: r.className,
        captain: !r.captain,
      });
      if (res.ok) {
        toast.success(`${r.name} kini ${r.captain ? "Anggota" : "Ketua"} ${r.teamName}.`);
        await changed();
      } else setError(res.message);
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (r: ParticipantRow) => {
    if (busyId !== null) return;
    setBusyId(r.id);
    setError(null);
    try {
      const res = await deleteTeamMember({ memberId: r.id });
      if (res.ok) {
        toast.success("Peserta dihapus.");
        setConfirmId(null);
        await changed();
      } else setError(res.message);
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      {stale ? (
        <p role="status" className="text-ink-muted mb-4 text-sm">
          Data belum bisa diperbarui, mencoba lagi…
        </p>
      ) : null}
      <Card aria-labelledby="peserta-judul" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-brand-text text-[13px] font-semibold tracking-[0.12em] uppercase">Semua tim</p>
            <h2 id="peserta-judul" className="text-ink text-2xl font-bold">
              {page.rows.length} peserta
            </h2>
            <p className="text-ink-muted text-sm">
              {page.teams.length} tim, {captains} ketua
            </p>
          </div>
          <IconButton
            icon={Plus}
            size="icon"
            label="Tambah peserta"
            disabled={page.teams.length === 0}
            onClick={() => {
              setError(null);
              setTarget({
                mode: "add",
                teamId: filter.teamId !== "all" ? filter.teamId : (page.teams[0]?.id ?? ""),
              });
            }}
          />
        </div>

        <div role="search" className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-[220px] flex-1 flex-col gap-1">
            <label htmlFor={`${uid}-cari`} className="text-ink-muted text-sm font-medium">
              Cari
            </label>
            <input
              id={`${uid}-cari`}
              type="search"
              autoComplete="off"
              placeholder="Nama, kelas, atau tim"
              value={filter.query}
              onChange={(e) => setFilter({ ...filter, query: e.target.value })}
              className={field}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${uid}-peran`} className="text-ink-muted text-sm font-medium">
              Peran
            </label>
            <select
              id={`${uid}-peran`}
              className={field}
              value={filter.role}
              onChange={(e) => setFilter({ ...filter, role: e.target.value as RoleFilter })}
            >
              <option value="all">Semua peran</option>
              <option value="captain">Ketua</option>
              <option value="member">Anggota</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${uid}-tim`} className="text-ink-muted text-sm font-medium">
              Tim
            </label>
            <select
              id={`${uid}-tim`}
              className={field}
              value={filter.teamId}
              onChange={(e) => setFilter({ ...filter, teamId: e.target.value })}
            >
              <option value="all">Semua tim</option>
              {page.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <Button variant="ghost" disabled={!isFiltered(filter)} onClick={() => setFilter(NO_FILTER)}>
            Reset
          </Button>
        </div>
        <p role="status" className="text-ink-muted text-sm">
          {isFiltered(filter)
            ? `${shown.length} dari ${page.rows.length} peserta`
            : `${page.rows.length} peserta`}
        </p>

        {error ? (
          <p role="alert" className="text-bad-text text-base font-semibold">
            {error}
          </p>
        ) : null}

        {shown.length === 0 ? (
          <p className="text-ink-muted rounded-row bg-field px-4 py-6 text-center text-base">
            {page.rows.length === 0
              ? "Belum ada peserta. Isi lewat Impor anggota di halaman Tim, atau tombol Tambah peserta."
              : "Tidak ada peserta yang cocok dengan filter."}
          </p>
        ) : (
          <DataTable
            caption="Semua peserta"
            head={["Nama", "Kelas", "Tim", "Peran", ""]}
            widths={[0, 150, 150, 130, 160]}
            minWidth={760}
            align={["left", "left", "left", "left", "right"]}
          >
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="text-ink text-base font-semibold">{r.name}</td>
                <td className="text-ink-muted">{r.className ?? "–"}</td>
                <td>{r.teamName}</td>
                <td>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void toggleRole(r)}
                    aria-label={`${r.name}: ${r.captain ? "Ketua" : "Anggota"}. Klik untuk menjadikan ${r.captain ? "Anggota" : "Ketua"}`}
                    title={r.captain ? "Jadikan Anggota" : "Jadikan Ketua"}
                    className="rounded-full disabled:opacity-60"
                  >
                    <Chip tone={r.captain ? "accent" : "neutral"}>{r.captain ? "Ketua" : "Anggota"}</Chip>
                  </button>
                </td>
                <td>
                  <div className="flex justify-end gap-2">
                    <IconButton
                      variant="secondary"
                      icon={Pencil}
                      label={`Ubah ${r.name}`}
                      tooltip="Ubah"
                      disabled={busyId !== null}
                      onClick={() => {
                        setError(null);
                        setConfirmId(null);
                        setTarget({ mode: "edit", row: r });
                      }}
                    />
                    {confirmId === r.id ? (
                      <Button
                        variant="danger"
                        size="sm"
                        loading={busyId === r.id}
                        loadingText="Menghapus…"
                        onClick={() => void remove(r)}
                      >
                        Hapus?
                      </Button>
                    ) : (
                      <IconButton
                        variant="danger"
                        icon={Trash2}
                        label={`Hapus ${r.name}`}
                        tooltip="Hapus"
                        disabled={busyId !== null}
                        onClick={() => {
                          setError(null);
                          setConfirmId(r.id);
                        }}
                      />
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </DataTable>
        )}
        <p className="text-ink-muted text-sm">
          Klik lencana peran untuk mengganti Ketua dan Anggota. Ubah mengedit nama, kelas, dan memindahkan
          peserta ke tim lain. Satu tim boleh punya lebih dari satu ketua. Impor banyak peserta sekaligus
          lewat Impor anggota di halaman Tim.
        </p>
      </Card>

      <ParticipantDialog
        target={target}
        teams={page.teams}
        onOpenChange={(o) => !o && setTarget(null)}
        onDone={() => void changed()}
      />
    </>
  );
}
