"use client";

import { useId, useState } from "react";
import { createPost, type NewPost } from "@/app/admin/posts/actions";
import { Button } from "@/components/ui/button";
import { PostRulesFields } from "@/components/admin/post-rules-fields";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { emptyDraft, parseRulesDraft } from "@/lib/admin/post-rules";

const field =
  "rounded-control border-line bg-field text-ink min-h-12 w-full border px-4 text-lg focus:border-brand-text disabled:opacity-60";

/**
 * Tambah pos rally atau lomba: nama game, lokasi, dan kata sandi awal untuk akunnya (rally: penjaga `guardN`; lomba: PIC `picN`;
 * nomor berikutnya otomatis, dinomori sendiri per jenis). Pos rally juga wajib punya aturan permainan (kuota tim, batas waktu, hadiah
 * juara); ketersediaannya otomatis (Tersedia saat game berjalan dan slot belum penuh). Lomba tidak punya alur ronde.
 */
export function PostCreateDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const uid = useId();
  const [kind, setKind] = useState<"rally" | "lomba">("rally");
  const [gameName, setGameName] = useState("");
  const [location, setLocation] = useState("");
  const [picName, setPicName] = useState("");
  const [password, setPassword] = useState("");
  const [rules, setRules] = useState(emptyDraft());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<NewPost | null>(null);

  const close = () => {
    if (busy) return;
    onOpenChange(false);
    if (created) onDone();
    window.setTimeout(() => {
      setKind("rally");
      setGameName("");
      setLocation("");
      setPicName("");
      setPassword("");
      setRules(emptyDraft());
      setError(null);
      setCreated(null);
    }, 200);
  };

  const picOk = picName.trim() === "" || picName.trim().length >= 2;
  const parsedRules = parseRulesDraft(rules);
  const isLomba = kind === "lomba";
  const valid =
    gameName.trim().length >= 2 &&
    location.trim().length >= 2 &&
    picOk &&
    password.length >= 8 &&
    (isLomba || parsedRules.ok);

  const submit = async () => {
    if (busy || !valid) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createPost({
        kind,
        gameName,
        location,
        picName: picName.trim() || undefined,
        password,
        rules: !isLomba && parsedRules.ok ? parsedRules.rules : undefined,
      });
      if (res.ok) setCreated(res.data);
      else setError(res.message);
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  const who = isLomba ? "PIC" : "penjaga";

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[92dvh] w-[min(560px,92vw)] overflow-y-auto">
        {created ? (
          <div className="flex flex-col gap-4">
            <DialogTitle className="text-ink pr-12 text-2xl leading-tight font-semibold">
              {created.kind === "lomba" ? "Lomba dibuat" : "Pos dibuat"}
            </DialogTitle>
            <DialogDescription className="text-ink-muted text-base">
              {created.kind === "lomba" ? (
                <>
                  <strong>{created.name}</strong> sudah terdaftar. PIC masuk dengan username{" "}
                  <strong>{created.guardUsername}</strong> dan kata sandi yang baru kamu isi.
                </>
              ) : (
                <>
                  <strong>{created.name}</strong> sudah terdaftar. Pos mulai <strong>Tersedia</strong> otomatis
                  begitu game berjalan. Penjaga masuk dengan username <strong>{created.guardUsername}</strong>{" "}
                  dan kata sandi yang baru kamu isi.
                </>
              )}
            </DialogDescription>
            <Button onClick={close}>Selesai</Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <DialogTitle className="text-ink pr-12 text-2xl leading-tight font-semibold">
              {isLomba ? "Tambah lomba" : "Tambah pos"}
            </DialogTitle>
            <DialogDescription className="text-ink-muted text-base">
              {isLomba
                ? "Nomor lomba dan akun PIC (picN) dibuat otomatis. Lomba tidak punya status buka/tutup."
                : "Nomor pos dan akun penjaga (guardN) dibuat otomatis. Pos Remember Card ditunjuk di halaman Remember Card."}
            </DialogDescription>
            <div
              role="radiogroup"
              aria-label="Jenis"
              className="bg-tint grid grid-cols-2 gap-1 rounded-full p-1"
            >
              {(["rally", "lomba"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={kind === k}
                  disabled={busy}
                  onClick={() => setKind(k)}
                  className={
                    kind === k
                      ? "bg-card text-ink shadow-card min-h-11 rounded-full text-base font-semibold"
                      : "text-ink-muted min-h-11 rounded-full text-base font-medium"
                  }
                >
                  {k === "rally" ? "Pos rally" : "Lomba"}
                </button>
              ))}
            </div>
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
              placeholder={isLomba ? "mis. Futsal" : "mis. Lompat Tali"}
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
              placeholder="mis. Lapangan Basket"
              className={field}
            />
            {isLomba ? null : <PostRulesFields draft={rules} onChange={setRules} disabled={busy} />}
            <label htmlFor={`${uid}-pic`} className="text-ink-muted text-lg font-medium">
              Nama {who} <span className="text-base font-normal">(boleh dikosongkan)</span>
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
            <label htmlFor={`${uid}-sandi`} className="text-ink-muted text-lg font-medium">
              Kata sandi {who} (minimal 8 karakter)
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
            {!isLomba && !parsedRules.ok && rules.maxTeams !== "" && (rules.minutes !== "" || !rules.timer) ? (
              <p role="status" className="text-ink-muted text-sm">
                {parsedRules.error}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-bad-text text-base font-semibold">
                {error}
              </p>
            ) : null}
            <div className="border-line bg-card sticky bottom-0 z-10 -mx-6 -mb-6 flex justify-end gap-3 border-t px-6 py-4">
              <Button type="button" variant="ghost" onClick={close} disabled={busy}>
                Batal
              </Button>
              <Button type="submit" loading={busy} loadingText="Membuat…" disabled={!valid}>
                {isLomba ? "Buat lomba" : "Buat pos"}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
