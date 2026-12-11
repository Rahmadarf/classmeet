"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useId, useState } from "react";
import {
  createPostLoginLink,
  getPostLoginLink,
  revokePostLoginLink,
  type LoginLinkStatus,
  type NewLoginLink,
} from "@/app/admin/posts/login-link-actions";
import { QrCard } from "@/components/admin/qr-card";
import { Button } from "@/components/ui/button";
import { formatDateWib, formatTimeWib } from "@/lib/money";

const field =
  "rounded-control border-line bg-field text-ink min-h-12 w-full border px-4 text-base focus:border-brand-text";

const stamp = (iso: string) => `${formatDateWib(iso)} ${formatTimeWib(iso)} WIB`;

/**
 * Bagian "Link masuk" di dialog Ubah pos/lomba: admin membuat link yang membuka halaman penjaga/PIC tanpa mengetik nama akun dan kata sandi
 * (rute /masuk/[token]). Link dan QR hanya tampil SEKALI sesudah dibuat (server hanya menyimpan hash token); membuat link baru mematikan
 * yang lama; link bisa dicabut. Link adalah kredensial: siapa pun yang memegangnya bisa masuk sebagai akun ini.
 */
export function PostLoginLink({
  postId,
  title,
  username,
  who,
}: {
  postId: string;
  title: string;
  username: string;
  who: string;
}) {
  const uid = useId();
  const [status, setStatus] = useState<LoginLinkStatus | null>(null);
  const [fresh, setFresh] = useState<NewLoginLink | null>(null);
  const [busy, setBusy] = useState<"create" | "revoke" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPostLoginLink({ postId })
      .then((res) => {
        if (cancelled) return;
        if (res.ok) setStatus(res.data);
        else setError(res.message);
      })
      .catch(() => !cancelled && setError("Koneksi bermasalah. Muat ulang dialog ini."));
    return () => {
      cancelled = true;
    };
  }, [postId]);

  const run = async (kind: "create" | "revoke") => {
    if (busy) return;
    setBusy(kind);
    setError(null);
    setCopied(false);
    try {
      if (kind === "create") {
        const res = await createPostLoginLink({ postId });
        if (res.ok) {
          setFresh(res.data);
          setStatus(res.data.status);
        } else setError(res.message);
      } else {
        const res = await revokePostLoginLink({ postId });
        if (res.ok) {
          setFresh(null);
          setStatus(res.data);
        } else setError(res.message);
      }
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh.url);
      setCopied(true);
    } catch {
      setError("Salin gagal. Pilih tautan di atas lalu salin manual.");
    }
  };

  return (
    <section aria-labelledby={`${uid}-judul`} className="border-line flex flex-col gap-3 border-t pt-5">
      <p id={`${uid}-judul`} className="text-ink text-lg font-semibold">
        Link masuk {who}
      </p>
      <p className="text-ink-muted text-base">
        Link ini membuka halaman {who} tanpa mengetik nama akun dan kata sandi. Siapa pun yang memegangnya bisa masuk sebagai{" "}
        <strong className="text-ink">{username}</strong>: kirim hanya ke orangnya. Membuat link baru mematikan link lama.
      </p>
      {status ? (
        <p role="status" className="text-ink-muted text-sm">
          {status.active
            ? `Link aktif, dibuat ${status.createdAt ? stamp(status.createdAt) : "–"}. ${
                status.lastUsedAt ? `Terakhir dipakai ${stamp(status.lastUsedAt)} (${status.useCount}×).` : "Belum pernah dipakai."
              }`
            : "Belum ada link aktif."}
        </p>
      ) : null}

      {fresh ? (
        <div className="flex flex-col gap-3">
          <p className="text-ink text-base font-semibold">Link baru (hanya tampil sekarang)</p>
          <div className="flex gap-2">
            <input readOnly aria-label="Link masuk" value={fresh.url} onFocus={(e) => e.currentTarget.select()} className={field} />
            <Button type="button" variant="secondary" onClick={() => void copy()} aria-label="Salin link">
              {copied ? <Check className="size-5" aria-hidden /> : <Copy className="size-5" aria-hidden />}
              {copied ? "Tersalin" : "Salin"}
            </Button>
          </div>
          <QrCard qr={fresh.qr} name={title} username={`link-${username}`} />
          <p className="text-ink-muted text-sm">Pindai QR dengan kamera HP, atau kirim link. Tutup dialog ini = link tidak bisa dilihat lagi.</p>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-bad-text text-base font-semibold">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-3">
        {status?.active ? (
          <Button type="button" variant="ghost" loading={busy === "revoke"} loadingText="Mencabut…" disabled={busy !== null} onClick={() => void run("revoke")}>
            Cabut link
          </Button>
        ) : null}
        <Button type="button" variant="secondary" loading={busy === "create"} loadingText="Membuat…" disabled={busy !== null || status === null} onClick={() => void run("create")}>
          {status?.active ? "Buat link baru" : "Buat link masuk"}
        </Button>
      </div>
    </section>
  );
}
