"use client";

import { Copy, FileUp, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { duplicateChallenge, setChallengeStatus } from "@/app/admin/ctf/actions";
import { CtfImportDialog } from "@/components/admin/ctf-import-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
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
                </p>
              </td>
              <td className="text-ink-muted">{CATEGORY_LABEL[c.category]}</td>
              <td className="tnum text-right font-semibold">{c.points}</td>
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
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
      )}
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
