"use client";

import { SubmissionCard } from "@/components/admin/submission-card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { SubmissionsPage } from "@/lib/submit/admin";
import { CONTEST_KEYS } from "@/lib/submit/view";

/**
 * Pop up kiriman satu tim: kiriman terbaru di KEDUA lomba (Scratch dan Website). Memakai data papan yang sudah dimuat (ikut
 * diperbarui tiap 10 dtk), jadi tanpa permintaan tambahan. Halaman penuh satu lomba dibuka dari sel lomba di tabel.
 */
export function SubmissionDetailDialog({
  team,
  page,
  onOpenChange,
}: {
  team: { id: string; name: string } | null;
  page: SubmissionsPage;
  onOpenChange: (open: boolean) => void;
}) {
  const entry = team ? page.teams.find((t) => t.teamId === team.id) : undefined;
  return (
    <Dialog open={team !== null} onOpenChange={onOpenChange}>
      {team ? (
        <DialogContent className="w-[min(680px,94vw)]">
          <div className="flex flex-col gap-4">
            <DialogTitle className="text-ink pr-12 text-2xl leading-tight font-semibold">
              Kiriman {team.name}
            </DialogTitle>
            <DialogDescription className="text-ink-muted text-base">
              Kiriman terbaru tim ini di tiap lomba.
            </DialogDescription>
            <div className="flex max-h-[60dvh] flex-col gap-4 overflow-y-auto">
              {CONTEST_KEYS.map((k) => (
                <SubmissionCard
                  key={k}
                  contest={k}
                  row={entry?.entries[k] ?? null}
                  isOpen={page.contests.find((c) => c.contest === k)?.isOpen ?? false}
                />
              ))}
            </div>
            <div className="flex justify-end">
              <Button onClick={() => onOpenChange(false)}>Selesai</Button>
            </div>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
