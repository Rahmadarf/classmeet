"use client";

import { useMemo, useState } from "react";
import { Ban, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { cancelPosRound, deletePost } from "@/app/admin/posts/actions";
import { PostCreateDialog } from "@/components/admin/post-create-dialog";
import { PostEditDialog } from "@/components/admin/post-edit-dialog";
import { PageHeader } from "@/components/shell/page-header";
import { IconButton } from "@/components/ui/icon-button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/chip";
import { fetchPostsPage, type AdminPost } from "@/lib/admin/data";
import { canDeleteInState, deleteBlockedReason } from "@/lib/admin/delete-guard";
import { describePrizes, describeRules, isConfigured } from "@/lib/admin/post-rules";
import { fetchAdminGame, type AdminGame } from "@/lib/admin/state";
import type { ActionResult } from "@/lib/schemas/common";
import { formatRupiah } from "@/lib/money";
import { fetchAdminRounds, type AdminRoundRow } from "@/lib/rally/data";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { useRealtime } from "@/lib/query/use-realtime";
import { createClient } from "@/lib/supabase/client";

const POLL_MS = 15_000;
const GAME_POLL_MS = 5_000;

/**
 * Pos (Figma `Admin — Pos`, 1105:379): nomor, game, lokasi, penjaga, aturan permainan (kuota tim, batas waktu, hadiah juara), total hadiah, status.
 * Ketersediaan pos rally OTOMATIS (tanpa saklar): Tersedia saat game berjalan, aturan lengkap, dan slot belum penuh; Tidak tersedia saat slot penuh
 * atau ronde berjalan (`rally_sync_open`). Kolom status juga menunjukkan ronde yang sedang berlangsung (terisi, berjalan, menunggu klaim) dan admin
 * bisa membatalkan ronde yang macet (`admin_pos_round_cancel`). Aturan permainan diatur di dialog Tambah/Ubah dan terkunci selain status game Setup.
 * Hapus pos (beserta akun penjaganya; konfirmasi) HANYA saat status game Setup: status dibaca langsung (kunci `admin/game`), tombol diblokir
 * dengan alasan selain Setup, dan database menegakkan aturan yang sama (`admin_delete_post`).
 * Ubah (nama game, lokasi, dan atur ulang kata sandi penjaga/PIC) boleh di semua status game: hanya label, hadiah terhubung lewat id.
 * Berubah lewat Realtime `posts` (ronde berubah juga memberi sinyal `posts`).
 */
export function PostsBoard({
  initial,
  initialGame,
  initialRounds,
}: {
  initial: AdminPost[];
  initialGame: AdminGame;
  initialRounds: AdminRoundRow[];
}) {
  const supabase = useMemo(() => createClient(), []);
  const { data: posts, refresh } = useLivePage({
    key: qk.admin("posts"),
    label: "posts",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchPostsPage(supabase),
  });
  const { data: game, refresh: refreshGame } = useLivePage({
    key: qk.admin("game"),
    label: "game",
    initial: initialGame,
    pollMs: GAME_POLL_MS,
    fetch: () => fetchAdminGame(supabase),
  });
  const { data: rounds, refresh: refreshRounds } = useLivePage({
    key: qk.admin("pos-rounds"),
    label: "pos-rounds",
    initial: initialRounds,
    pollMs: POLL_MS,
    fetch: () => fetchAdminRounds(supabase),
  });
  const roundOf = useMemo(() => new Map<string, AdminRoundRow>(rounds.map((r) => [r.postId, r])), [rounds]);
  const canDelete = canDeleteInState(game.state);
  const blockedReason = deleteBlockedReason(game.state, "pos");
  const [deleting, setDeleting] = useState<{ id: string; title: string; guard: string } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<{ id: string; title: string } | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<AdminPost | null>(null);
  const [filter, setFilter] = useState<"all" | "rally" | "lomba">("all");

  useRealtime("admin-posts", [
    {
      event: "*",
      table: "posts",
      onEvent: () => {
        void refresh();
        void refreshRounds();
      },
    },
    { event: "INSERT", table: "payouts", onEvent: () => void refresh() },
    { event: "UPDATE", table: "game_settings", onEvent: () => void refreshGame() },
  ]);

  const runDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    setDeleteError(null);
    const res = await deletePost({ postId: deleting.id }).catch((): ActionResult => ({
      ok: false,
      message: "Koneksi bermasalah. Coba lagi.",
      code: null,
      retryable: true,
    }));
    setDeleteBusy(false);
    if (res.ok) {
      toast.success(`${deleting.title} dihapus.`);
      setDeleting(null);
    } else {
      setDeleteError(res.message);
    }
    void Promise.all([refresh(), refreshGame()]);
  };

  const runCancel = async () => {
    if (!cancelling) return;
    setCancelBusy(true);
    setCancelError(null);
    const res = await cancelPosRound({ postId: cancelling.id }).catch((): ActionResult => ({
      ok: false,
      message: "Koneksi bermasalah. Coba lagi.",
      code: null,
      retryable: true,
    }));
    setCancelBusy(false);
    if (res.ok) {
      toast.success(`Ronde ${cancelling.title} dibatalkan.`);
      setCancelling(null);
    } else {
      setCancelError(res.message);
    }
    void Promise.all([refresh(), refreshRounds()]);
  };

  // Ringkasan Tersedia/Tidak tersedia untuk pos rally (termasuk pos Remember Card, yang otomatis); lomba tidak punya status buka/tutup.
  const rally = posts.filter((p) => p.kind !== "lomba");
  const open = rally.filter((p) => p.open).length;
  const shown = filter === "all" ? posts : posts.filter((p) => p.kind === filter);

  return (
    <>
      <PageHeader
        eyebrow="Stasiun aktivitas"
        title="Pos"
        subtitle="Penjaga atau PIC, total hadiah, dan status tiap pos dan lomba."
        actions={
          <>
            <StatusPill tone="ok">{open} Tersedia</StatusPill>
            <StatusPill tone="bad">{rally.length - open} Tidak tersedia</StatusPill>
            <IconButton
              icon={Plus}
              size="icon"
              label="Tambah pos atau lomba"
              onClick={() => setCreating(true)}
            />
          </>
        }
      />
      <Card aria-labelledby="pos-judul" className="flex flex-col gap-2">
        <p className="text-brand-text text-[13px] font-semibold tracking-[0.12em] uppercase">
          Ketersediaan saat ini
        </p>
        <h2 id="pos-judul" className="text-ink text-2xl font-bold">
          {rally.length} pos, {posts.length - rally.length} lomba
        </h2>
        <div role="group" aria-label="Filter jenis" className="flex gap-2">
          {(
            [
              ["all", "Semua"],
              ["rally", "Pos rally"],
              ["lomba", "Lomba"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              onClick={() => setFilter(k)}
              className={
                filter === k
                  ? "bg-nav-active text-brand-text min-h-10 rounded-full px-4 text-base font-semibold"
                  : "text-ink-muted hover:bg-tint min-h-10 rounded-full px-4 text-base font-medium"
              }
            >
              {label}
            </button>
          ))}
        </div>
        <DataTable
          caption="Daftar pos"
          head={["No", "Game / Lokasi", "Penjaga / PIC", "Aturan", "Total hadiah", "Status", ""]}
          widths={[56, 0, 120, 190, 104, 150, 140]}
          minWidth={900}
        >
          {shown.map((p) => (
            <tr key={p.id}>
              <td>
                <span className="rounded-control bg-tint text-ink grid h-9 w-11 place-items-center text-base font-bold">
                  {p.number ?? "–"}
                </span>
              </td>
              <td>
                <p className="text-ink text-base font-semibold">
                  {p.title}
                  {p.kind === "lomba" || p.rememberCard ? (
                    <span className="text-brand-text ml-2 text-xs font-semibold tracking-[0.1em] uppercase">
                      {p.kind === "lomba" ? "Lomba" : "Remember Card"}
                    </span>
                  ) : null}
                </p>
                <p className="text-ink-muted mt-0.5 text-sm">{p.location}</p>
              </td>
              <td className="text-base break-words">{p.guard}</td>
              <td>
                <RulesCell post={p} />
              </td>
              <td className="money text-ink text-right text-base font-bold">{formatRupiah(p.total)}</td>
              <td>
                <StatusCell post={p} round={roundOf.get(p.id)} />
              </td>
              <td className="text-right">
                <div className="flex justify-end gap-1.5">
                  {roundOf.has(p.id) ? (
                    <IconButton
                      size="iconSm"
                      variant="danger"
                      icon={Ban}
                      label={`Batalkan ronde ${p.title}`}
                      tooltip="Batalkan ronde yang sedang berjalan"
                      onClick={() => {
                        setCancelError(null);
                        setCancelling({ id: p.id, title: p.title });
                      }}
                    />
                  ) : null}
                  <IconButton
                    size="iconSm"
                    variant="secondary"
                    icon={Pencil}
                    label={`Ubah ${p.title}`}
                    tooltip={p.kind === "lomba" ? "Ubah lomba" : "Ubah pos"}
                    onClick={() => setEditing(p)}
                  />
                  <IconButton
                    size="iconSm"
                    variant="danger"
                    icon={Trash2}
                    label={`Hapus ${p.title}`}
                    tooltip={blockedReason ?? "Hapus pos"}
                    disabled={!canDelete}
                    aria-describedby={canDelete ? undefined : "hapus-pos-alasan"}
                    onClick={() => {
                      setDeleteError(null);
                      setDeleting({ id: p.id, title: p.title, guard: p.guard });
                    }}
                  />
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
        <p className="text-ink-muted text-sm">
          Ketersediaan pos rally otomatis: Tersedia = game berjalan, aturan sudah lengkap, dan slot tim belum penuh;
          Tidak tersedia = slot penuh, ronde sedang berjalan, atau aturan belum diatur. Tim mengambil slot dengan
          memindai kartunya di pos; penjaga menekan Mulai setelah kuota terpenuhi. Aturan (kuota tim, batas waktu,
          hadiah juara) diatur lewat Tambah/Ubah dan hanya bisa diubah saat status game Setup. Remember Card dan
          lomba (PIC) punya aturan sendiri. Total hadiah mengikuti halaman Hadiah. Ubah juga mengganti nama game,
          lokasi, nama penjaga, dan mengatur ulang kata sandi (boleh di semua status game). Hapus menghilangkan pos
          beserta akun penjaganya; hanya bisa saat status game Setup dan untuk pos yang belum pernah memberi hadiah
          (Reset game mengosongkan hadiah dan ronde).
        </p>
        {blockedReason ? (
          <p id="hapus-pos-alasan" className="text-bad-text text-sm font-medium">
            {blockedReason}
          </p>
        ) : null}
      </Card>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => {
          if (!o) {
            setDeleting(null);
            setDeleteError(null);
          }
        }}
        title={`Hapus ${deleting?.title ?? "pos"}?`}
        description={
          <>
            <strong className="text-ink">{deleting?.title}</strong> akan dihapus beserta akunnya (
            {deleting?.guard}). Akun itu tidak bisa masuk lagi. Ini tidak bisa dibatalkan.
          </>
        }
        confirmLabel="Hapus pos"
        tone="danger"
        loading={deleteBusy}
        error={deleteError}
        confirmDisabled={!canDelete}
        onConfirm={() => void runDelete()}
      />
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(o) => {
          if (!o) {
            setCancelling(null);
            setCancelError(null);
          }
        }}
        title={`Batalkan ronde ${cancelling?.title ?? "pos"}?`}
        description={
          <>
            Ronde yang sedang berjalan di <strong className="text-ink">{cancelling?.title}</strong> dibatalkan dan semua
            tim dilepas. Hadiah yang sudah diklaim tetap; yang belum diklaim hangus. Pakai ini hanya untuk ronde yang
            macet.
          </>
        }
        confirmLabel="Batalkan ronde"
        tone="danger"
        loading={cancelBusy}
        error={cancelError}
        onConfirm={() => void runCancel()}
      />
      <PostEditDialog
        post={editing}
        gameState={game.state}
        onOpenChange={(o) => !o && setEditing(null)}
        onSaved={(what, title) => {
          if (what === "password") {
            toast.success("Kata sandi diatur ulang.");
            return;
          }
          toast.success(`${title} diperbarui.`);
          setEditing(null);
          void refresh();
        }}
      />
      <PostCreateDialog
        open={creating}
        onOpenChange={setCreating}
        onDone={() => {
          toast.success("Pos baru ditambahkan.");
          void Promise.all([refresh(), refreshRounds()]);
        }}
      />
    </>
  );
}

/** Aturan satu pos: "3 tim · 5 menit" + hadiah per juara; lomba dan Remember Card memakai aturan sendiri. */
function RulesCell({ post }: { post: AdminPost }) {
  if (post.kind === "lomba") return <span className="text-ink-muted text-base">–</span>;
  if (post.rememberCard)
    return <span className="text-ink-muted text-sm">Aturan di halaman Remember Card</span>;
  const stored = { maxTeams: post.maxTeams, durationSec: post.durationSec, prizes: post.prizes };
  if (!isConfigured(stored)) return <StatusPill tone="bad">Belum diatur</StatusPill>;
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-ink text-base font-semibold">{describeRules(stored)}</p>
      <p className="text-ink-muted text-sm">
        {describePrizes(post.prizes)
          .map((x) => x.replace("Juara ", "J"))
          .join(" · ")}
      </p>
    </div>
  );
}

/** Status satu pos: Tersedia/Tidak tersedia (otomatis) + keadaan ronde bila ada. */
function StatusCell({ post, round }: { post: AdminPost; round: AdminRoundRow | undefined }) {
  if (post.kind === "lomba") return <span className="text-ink-muted text-base">–</span>;
  let detail: string | null = null;
  if (post.rememberCard) detail = "Otomatis";
  else if (round?.status === "lobby") detail = `Menunggu tim ${round.teams}/${round.maxTeams}`;
  else if (round?.status === "running")
    detail = round.unclaimed > 0 ? `Ronde berjalan · ${round.unclaimed} hadiah belum diklaim` : "Ronde berjalan";
  return (
    <div className="flex flex-col items-start gap-1">
      <StatusPill tone={post.open ? "ok" : "bad"}>{post.open ? "Tersedia" : "Tidak tersedia"}</StatusPill>
      {detail ? <span className="text-ink-muted text-xs font-semibold">{detail}</span> : null}
    </div>
  );
}
