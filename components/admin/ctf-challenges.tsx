"use client";

import { Copy, FileUp, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { deleteChallenge, duplicateChallenge, setChallengeStatus } from "@/app/admin/ctf/actions";
import { CtfImportDialog } from "@/components/admin/ctf-import-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable } from "@/components/ui/data-table";
import { fetchAdminCtfChallenges, type AdminCtfChallengesPage } from "@/lib/ctf/data";
import { CATEGORY_LABEL, DIFFICULTY_LABEL, STATUS_LABEL, type CtfStatus } from "@/lib/ctf/view";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";

const POLL_MS = 8_000;

const TONE: Record<CtfStatus, "ok" | "neutral" | "accent" | "brand"> = {
  published: "ok",
  draft: "neutral",
  hidden: "accent",
  archived: "neutral",
};

/** Daftar challenge admin: status, jumlah flag/hint/solve/percobaan, serta terbit, sembunyikan, arsipkan, duplikat, ubah. */
export function CtfChallenges({ initial }: { initial: AdminCtfChallengesPage }) {
  const supabase = useMemo(() => createClient(), []);
  const { data, stale, refresh } = useLivePage({
    key: qk.admin("ctf-challenges"),
    label: "challenge CTF",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchAdminCtfChallenges(supabase),
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<{ id: string; title: string } | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  // Soal yang memakai soal ini sebagai prasyarat (kehilangan prasyarat itu bila dihapus).
  const dependents = removeTarget
    ? data.rows.filter((r) => r.requires.includes(removeTarget.id)).map((r) => r.title)
    : [];

  async function confirmRemove() {
    if (!removeTarget) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      const res = await deleteChallenge({ id: removeTarget.id });
      if (!res.ok) {
        setRemoveError(res.message);
        return;
      }
      toast.success(`Challenge "${res.data.title}" dihapus.`);
      setRemoveTarget(null);
      await refresh();
    } catch {
      setRemoveError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setRemoveBusy(false);
    }
  }

  async function act(id: string, task: () => Promise<{ ok: boolean; message?: string }>, done: string) {
    if (busy) return;
    setBusy(id);
    try {
      const res = await task();
      if (res.ok) toast.success(done);
      else toast.error(res.message ?? "Gagal.");
      await refresh();
    } catch {
      toast.error("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(null);
    }
  }

  const setStatus = (id: string, status: CtfStatus, done: string) =>
    act(id, () => setChallengeStatus({ id, status }) as Promise<{ ok: boolean; message?: string }>, done);

  return (
    <Card aria-label="Daftar challenge">
      <CardHeader
        eyebrow={`${data.rows.length} challenge`}
        title="Challenge"
        action={
          <div className="flex flex-wrap items-center justify-end gap-3">
            <Button variant="secondary" onClick={() => setImportOpen(true)}>
              <FileUp className="size-5" aria-hidden />
              Impor CSV
            </Button>
            <Link
              href="/admin/ctf/challenges/baru"
              className="bg-primary text-on-primary hover:bg-primary-hover rounded-control inline-flex min-h-11 items-center gap-2 px-4 text-base font-semibold"
            >
              <Plus className="size-5" aria-hidden />
              Tambah challenge
            </Link>
          </div>
        }
      />
      {stale ? (
        <p role="status" className="text-ink-muted mb-3 text-sm">
          Data terbaru belum bisa dimuat. Yang tampil mungkin sudah lama.
        </p>
      ) : null}
      {data.rows.length === 0 ? (
        <p className="text-ink-muted text-base">Belum ada challenge. Tambahkan yang pertama.</p>
      ) : (
        <DataTable
          caption="Daftar challenge CTF"
          head={["Challenge", "Kategori", "Poin", "Fase", "Status", "Flag/Hint", "Solve", "Aksi"]}
          widths={[220, 170, 70, 130, 120, 90, 70, 0]}
          minWidth={1100}
          align={["left", "left", "right", "left", "left", "left", "right", "left"]}
        >
          {data.rows.map((c) => (
            <tr key={c.id}>
              <td>
                <p className="text-ink text-base font-semibold">{c.title}</p>
                <p className="text-ink-muted text-sm">
                  {DIFFICULTY_LABEL[c.difficulty]}
                  {c.unlockMode === "phase" ? " · buka saat fase tiba" : ""}
                  {c.requires.length > 0 ? ` · butuh ${c.requires.length} prasyarat` : ""}
                </p>
              </td>
              <td className="text-ink-muted">{CATEGORY_LABEL[c.category]}</td>
              <td className="tnum text-right font-semibold">
                {c.points}
                {c.pointsNow !== c.points ? (
                  <span className="text-ink-muted block text-xs font-normal">kini {c.pointsNow}</span>
                ) : null}
              </td>
              <td className="text-ink-muted">{c.phaseName ?? "-"}</td>
              <td>
                <Chip tone={TONE[c.status]}>{STATUS_LABEL[c.status]}</Chip>
              </td>
              <td className="tnum text-ink-muted">
                {c.flags}/{c.hints}
              </td>
              <td className="tnum text-right">
                {c.solves}
                <span className="text-ink-muted text-xs"> ({c.attempts})</span>
              </td>
              <td>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href={`/admin/ctf/challenges/${c.id}`}
                    className="bg-tint text-ink hover:bg-soft rounded-control inline-flex min-h-9 items-center gap-1.5 px-3 text-sm font-semibold"
                  >
                    <Pencil className="size-4" aria-hidden />
                    Ubah
                  </Link>
                  {c.status !== "published" ? (
                    <Button
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => void setStatus(c.id, "published", "Challenge diterbitkan.")}
                    >
                      Terbitkan
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy !== null}
                      onClick={() => void setStatus(c.id, "hidden", "Challenge disembunyikan.")}
                    >
                      Sembunyikan
                    </Button>
                  )}
                  {c.status !== "archived" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy !== null}
                      onClick={() => void setStatus(c.id, "archived", "Challenge diarsipkan.")}
                    >
                      Arsipkan
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy !== null}
                    onClick={() =>
                      void act(
                        c.id,
                        () => duplicateChallenge({ id: c.id }),
                        "Challenge diduplikat sebagai draft.",
                      )
                    }
                  >
                    <Copy className="size-4" aria-hidden />
                    Duplikat
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-bad-text"
                    disabled={busy !== null || c.solves > 0 || c.attempts > 0}
                    title={c.solves > 0 || c.attempts > 0 ? "Sudah dikerjakan tim: arsipkan saja" : undefined}
                    onClick={() => {
                      setRemoveError(null);
                      setRemoveTarget({ id: c.id, title: c.title });
                    }}
                  >
                    <Trash2 className="size-4" aria-hidden />
                    Hapus
                  </Button>
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(o) => !o && setRemoveTarget(null)}
        title={removeTarget ? `Hapus "${removeTarget.title}"?` : "Hapus challenge?"}
        description={
          "Challenge, flag, hint, dan isi terminalnya dihapus permanen dan tidak bisa dibatalkan." +
          (dependents.length > 0 ? ` Soal berikut kehilangan prasyarat ini: ${dependents.join(", ")}.` : "") +
          " Soal yang sudah dikerjakan tim tidak bisa dihapus; arsipkan saja."
        }
        confirmLabel="Hapus"
        tone="danger"
        loading={removeBusy}
        error={removeError}
        onConfirm={() => void confirmRemove()}
      />
      <CtfImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onDone={() => void refresh()}
        phases={data.clock.phases}
        existingTitles={data.rows.map((r) => r.title)}
      />
    </Card>
  );
}
