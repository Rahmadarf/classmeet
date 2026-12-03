"use client";

import { useId, useState } from "react";
import { resetPostPassword, updatePost } from "@/app/admin/posts/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { AdminPost } from "@/lib/admin/data";

const field =
  "rounded-control border-line bg-field text-ink min-h-12 w-full border px-4 text-lg focus:border-brand-text disabled:opacity-60";

/**
 * Ubah pos atau lomba: nama game dan lokasi (boleh di semua status game; hanya label, hadiah terhubung lewat id). Nomor, jenis, dan
 * akun penjaga/PIC tidak berubah. Bagian terpisah di bawahnya mengatur ulang kata sandi akun penjaga/PIC (lewat service role);
 * kata sandi tidak ditampilkan lagi atau dicatat.
 */
export function PostEditDialog({
  post,
  onOpenChange,
  onSaved,
}: {
  post: AdminPost | null;
  onOpenChange: (open: boolean) => void;
  /** Dipanggil sesudah nama/lokasi tersimpan (dialog ditutup) atau kata sandi diatur ulang (dialog tetap terbuka). */
  onSaved: (what: "post" | "password", title: string) => void;
}) {
  return (
    <Dialog open={post !== null} onOpenChange={onOpenChange}>
      {post ? (
        <DialogContent className="w-[min(520px,92vw)]">
          <EditForm key={post.id} post={post} onCancel={() => onOpenChange(false)} onSaved={onSaved} />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function EditForm({
  post,
  onCancel,
  onSaved,
}: {
  post: AdminPost;
  onCancel: () => void;
  onSaved: (what: "post" | "password", title: string) => void;
}) {
  const uid = useId();
  const isLomba = post.kind === "lomba";
  const label = post.number ? `${isLomba ? "Lomba" : "Pos"} ${post.number}` : null;
  const [gameName, setGameName] = useState(post.title);
  const [location, setLocation] = useState(post.location);
  const [picName, setPicName] = useState(post.picName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [password, setPassword] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const picTrim = picName.trim();
  const picChanged = picTrim !== (post.picName ?? "");
  const valid =
    gameName.trim().length >= 2 && location.trim().length >= 2 && (!picChanged || picTrim.length >= 2);
  const changed = gameName.trim() !== post.title || location.trim() !== post.location || picChanged;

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
          akun yang sama. Yang berubah hanya nama, lokasi, dan nama {who}.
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
    </div>
  );
}
