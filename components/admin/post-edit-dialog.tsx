"use client";

import { useId, useState } from "react";
import { resetPostPassword, updatePost } from "@/app/admin/posts/actions";
import { Button } from "@/components/ui/button";
import { PostLoginLink } from "@/components/admin/post-login-link";
import { PostRulesFields } from "@/components/admin/post-rules-fields";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { AdminPost } from "@/lib/admin/data";
import type { GameState } from "@/lib/admin/state";
import { draftFromStored, isConfigured, parseRulesDraft, rulesChanged } from "@/lib/admin/post-rules";

const field =
  "rounded-control border-line bg-field text-ink min-h-12 w-full border px-4 text-lg focus:border-brand-text disabled:opacity-60";

/**
 * Ubah pos atau lomba: nama game dan lokasi (boleh di semua status game; hanya label, hadiah terhubung lewat id). Nomor, jenis, dan
 * akun penjaga/PIC tidak berubah. Pos rally biasa juga punya aturan permainan (kuota tim, batas waktu, hadiah juara) yang hanya bisa
 * diubah saat game `setup` (terkunci selain itu, kecuali pos yang belum pernah diatur). Bagian terpisah di bawahnya mengatur ulang kata sandi akun penjaga/PIC (lewat service role);
 * kata sandi tidak ditampilkan lagi atau dicatat.
 */
export function PostEditDialog({
  post,
  gameState,
  onOpenChange,
  onSaved,
}: {
  post: AdminPost | null;
  /** Status game terkini: menentukan apakah aturan permainan terkunci. */
  gameState: GameState;
  onOpenChange: (open: boolean) => void;
  /** Dipanggil sesudah nama/lokasi tersimpan (dialog ditutup) atau kata sandi diatur ulang (dialog tetap terbuka). */
  onSaved: (what: "post" | "password", title: string) => void;
}) {
  return (
    <Dialog open={post !== null} onOpenChange={onOpenChange}>
      {post ? (
        <DialogContent className="max-h-[92dvh] w-[min(560px,92vw)] overflow-y-auto">
          <EditForm key={post.id} post={post} gameState={gameState} onCancel={() => onOpenChange(false)} onSaved={onSaved} />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function EditForm({
  post,
  gameState,
  onCancel,
  onSaved,
}: {
  post: AdminPost;
  gameState: GameState;
  onCancel: () => void;
  onSaved: (what: "post" | "password", title: string) => void;
}) {
  const uid = useId();
  const isLomba = post.kind === "lomba";
  const label = post.number ? `${isLomba ? "Lomba" : "Pos"} ${post.number}` : null;
  const [gameName, setGameName] = useState(post.title);
  const [location, setLocation] = useState(post.location);
  const [picName, setPicName] = useState(post.picName ?? "");
  const hasRules = !isLomba && !post.rememberCard;
  const stored = { maxTeams: post.maxTeams, durationSec: post.durationSec, prizes: post.prizes };
  const [rules, setRules] = useState(() => draftFromStored(stored));
  // Terkunci bila game bukan Setup dan pos sudah punya aturan; pos yang belum pernah diatur boleh diisi kapan saja.
  const rulesLocked = gameState !== "setup" && isConfigured(stored);
  const parsedRules = parseRulesDraft(rules);
  const rulesDirty = hasRules && !rulesLocked && parsedRules.ok && rulesChanged(parsedRules.rules, stored);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [password, setPassword] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const picTrim = picName.trim();
  const picChanged = picTrim !== (post.picName ?? "");
  const valid =
    gameName.trim().length >= 2 &&
    location.trim().length >= 2 &&
    (!picChanged || picTrim.length >= 2) &&
    (!hasRules || rulesLocked || parsedRules.ok);
  const changed =
    gameName.trim() !== post.title || location.trim() !== post.location || picChanged || rulesDirty;

  const submit = async () => {
    if (busy || !valid || !changed) return;
    setBusy(true);
    setError(null);
    try {
      const res = await updatePost({
        postId: post.id,
        gameName,
        location,
        picName: picChanged ? picTrim : undefined,
        rules: rulesDirty && parsedRules.ok ? parsedRules.rules : undefined,
      });
      if (res.ok) onSaved("post", res.data.name);
      else setError(res.message);
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (pwBusy || password.length < 8) return;
    setPwBusy(true);
    setPwError(null);
    try {
      const res = await resetPostPassword({ postId: post.id, password });
      if (res.ok) {
        setPassword("");
        onSaved("password", post.title);
      } else setPwError(res.message);
    } catch {
      setPwError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setPwBusy(false);
    }
  };

  const who = isLomba ? "PIC" : "penjaga";

  return (
    <div className="flex flex-col gap-5">
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <DialogTitle className="text-ink pr-12 text-2xl leading-tight font-semibold">
          {isLomba ? "Ubah lomba" : "Ubah pos"}
        </DialogTitle>
        <DialogDescription className="text-ink-muted text-base">
          {label ? <strong className="text-ink">{label}</strong> : "Pos ini"} tetap bernomor sama dan dijaga
          akun yang sama. Yang berubah hanya nama, lokasi, nama {who}{hasRules ? ", dan aturan permainan" : ""}.
        </DialogDescription>
        <label htmlFor={`${uid}-game`} className="text-ink-muted text-lg font-medium">
          {isLomba ? "Nama lomba" : "Nama game"}
        </label>
        <input
          id={`${uid}-game`}
          autoFocus
          autoComplete="off"
          maxLength={60}
          value={gameName}
          onChange={(e) => setGameName(e.target.value)}
          className={field}
        />
        <label htmlFor={`${uid}-lokasi`} className="text-ink-muted text-lg font-medium">
          Lokasi
        </label>
        <input
          id={`${uid}-lokasi`}
          autoComplete="off"
          maxLength={80}
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          className={field}
        />
        <label htmlFor={`${uid}-pic`} className="text-ink-muted text-lg font-medium">
          Nama {who}
        </label>
        <input
          id={`${uid}-pic`}
          autoComplete="off"
          maxLength={60}
          value={picName}
          onChange={(e) => setPicName(e.target.value)}
          placeholder="mis. Budi Santoso"
          className={field}
        />
        {hasRules ? <PostRulesFields draft={rules} onChange={setRules} locked={rulesLocked} disabled={busy} /> : null}
        {hasRules && !rulesLocked && !parsedRules.ok && rules.maxTeams !== "" && (rules.minutes !== "" || !rules.timer) ? (
          <p role="status" className="text-ink-muted text-sm">
            {parsedRules.error}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-bad-text text-base font-semibold">
            {error}
          </p>
        ) : null}
        <div className="border-line bg-card sticky bottom-0 z-10 -mx-6 flex justify-end gap-3 border-t px-6 py-4">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            Batal
          </Button>
          <Button type="submit" loading={busy} loadingText="Menyimpan…" disabled={!valid || !changed}>
            Simpan
          </Button>
        </div>
      </form>

      <form
        className="border-line flex flex-col gap-3 border-t pt-5"
        onSubmit={(e) => {
          e.preventDefault();
          void reset();
        }}
      >
        <p className="text-ink text-lg font-semibold">Atur ulang kata sandi {who}</p>
        <p className="text-ink-muted text-base">
          Akun: <strong className="text-ink">{post.guardUsername}</strong>. Kata sandi lama langsung tidak
          berlaku untuk masuk berikutnya; yang sedang masuk tetap sampai keluar.
        </p>
        <label htmlFor={`${uid}-sandi`} className="text-ink-muted text-base font-medium">
          Kata sandi baru (minimal 8 karakter)
        </label>
        <input
          id={`${uid}-sandi`}
          type="password"
          autoComplete="new-password"
          maxLength={72}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={field}
        />
        {pwError ? (
          <p role="alert" className="text-bad-text text-base font-semibold">
            {pwError}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button
            type="submit"
            variant="secondary"
            loading={pwBusy}
            loadingText="Mengatur…"
            disabled={password.length < 8}
          >
            Atur ulang
          </Button>
        </div>
      </form>

      <PostLoginLink postId={post.id} title={post.title} username={post.guardUsername} who={who} />
    </div>
  );
}
