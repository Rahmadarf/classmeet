"use client";

import { ShieldAlert, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { describeSchedule, type IntegrityState } from "@/lib/ctf/integrity";

/**
 * Tampilan penjaga integritas CTF (hanya penyajian; logikanya di ctf-guard.tsx). Latar `--page` terang (DESIGN.md: tanpa latar hitam),
 * menutup seluruh halaman sampai peserta menekan tombolnya (tombol itu juga gestur yang dibutuhkan peramban untuk layar penuh).
 */
const shell = "bg-page fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto p-6";
const panel = "bg-card border-line shadow-card rounded-panel w-full max-w-[560px] border p-7";

export function GateScreen({
  integrity,
  resuming,
  fullscreenSupported,
  onStart,
}: {
  integrity: IntegrityState;
  /** Halaman dimuat ulang (atau pindah ke halaman CTF lain) sesudah peserta sudah masuk: tidak perlu aturan lengkap lagi. */
  resuming: boolean;
  fullscreenSupported: boolean;
  onStart: () => void;
}) {
  const strict = integrity.mode === "strict";
  const notStarted = integrity.state === "setup";
  return (
    <div className={shell} role="dialog" aria-modal="true" aria-labelledby="ctf-gate-title">
      <div className={panel}>
        <p className="text-brand-text flex items-center gap-2 text-sm font-semibold tracking-[0.12em] uppercase">
          <ShieldCheck className="size-5" aria-hidden />
          Mode ujian
        </p>
        <h1 id="ctf-gate-title" className="text-ink mt-2 text-2xl leading-tight font-bold">
          {resuming ? "Lanjutkan ujian CTF" : "Siap mengerjakan CTF?"}
        </h1>
        <ul className="text-ink mt-4 flex list-disc flex-col gap-2 pl-5 text-base">
          <li>
            {fullscreenSupported
              ? "Tetap di layar penuh. Jangan pindah tab atau window, dan jangan buka halaman ini di tab atau perangkat lain."
              : "Jangan pindah tab atau window, dan jangan buka halaman ini di tab atau perangkat lain. (Layar penuh tidak tersedia di perangkat ini.)"}
          </li>
          {strict ? (
            <>
              <li>
                Setiap pelanggaran <strong>memotong poin tim</strong>: {describeSchedule(integrity.steps)}.
                Skor tidak turun di bawah 0.
              </li>
              <li>Tombol Keluar dimatikan sampai kompetisi selesai.</li>
            </>
          ) : (
            <li>Kejadian di luar halaman dicatat panitia.</li>
          )}
          {notStarted ? (
            <li>
              Kompetisi belum dimulai. Kamu boleh masuk dan menunggu; pelanggaran baru dihitung setelah jam
              berjalan.
            </li>
          ) : null}
          {integrity.violations > 0 ? (
            <li>
              Pelanggaran tim sejauh ini: <strong>{integrity.violations}</strong>. Berikutnya −
              {integrity.nextPenalty} poin.
            </li>
          ) : null}
        </ul>
        <Button size="lg" block className="mt-6" onClick={onStart} autoFocus>
          {resuming ? "Lanjutkan" : "Mulai"}
          {fullscreenSupported ? " dan masuk layar penuh" : ""}
        </Button>
      </div>
    </div>
  );
}

/** Layar penghalang sesudah peserta meninggalkan halaman; tombolnya mengembalikan layar penuh. */
export function AwayScreen({
  message,
  detail,
  fullscreenSupported,
  onBack,
}: {
  message: string;
  detail: string | null;
  fullscreenSupported: boolean;
  onBack: () => void;
}) {
  return (
    <div className={shell} role="alertdialog" aria-modal="true" aria-labelledby="ctf-away-title">
      <div className={panel}>
        <p className="text-accent-text flex items-center gap-2 text-sm font-semibold tracking-[0.12em] uppercase">
          <ShieldAlert className="size-5" aria-hidden />
          Kamu keluar dari halaman
        </p>
        <h1 id="ctf-away-title" className="text-ink mt-2 text-2xl leading-tight font-bold">
          {message}
        </h1>
        {detail ? <p className="text-ink-muted mt-3 text-base">{detail}</p> : null}
        <Button size="lg" block className="mt-6" onClick={onBack} autoFocus>
          {fullscreenSupported ? "Kembali ke layar penuh" : "Kembali ke ujian"}
        </Button>
      </div>
    </div>
  );
}

/** Penanda kecil di sudut: jumlah pelanggaran dan potongan berikutnya (transparan bagi tim). */
export function GuardChip({ integrity }: { integrity: IntegrityState }) {
  const strict = integrity.mode === "strict";
  return (
    <p
      role="status"
      className="bg-card border-line-strong text-ink-muted shadow-card rounded-control fixed bottom-3 left-3 z-40 border px-3 py-1.5 text-sm font-semibold"
    >
      Mode ujian
      {strict ? (
        <>
          {" · "}Pelanggaran <span className="text-ink tnum">{integrity.violations}</span>
          {" · "}Berikutnya <span className="text-ink tnum">−{integrity.nextPenalty}</span>
        </>
      ) : (
        " · dicatat"
      )}
    </p>
  );
}
