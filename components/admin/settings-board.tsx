"use client";

import { ImageUp } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { setQrPaste } from "@/app/admin/settings/actions";
import { Card } from "@/components/ui/card";
import { fetchAppSettings, type AppSettings } from "@/lib/admin/settings";
import { qk } from "@/lib/query/keys";
import { useLivePage } from "@/lib/query/use-live-page";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const POLL_MS = 10_000;

/**
 * Pengaturan: saklar "Masuk tanpa kamera (tempel QR)". Menyala = layar masuk tim di /kiosk dan /ctf serta layar pindai penjaga/PIC menampilkan kotak
 * untuk menempel (⌘V) atau menyeret gambar QR kartu, supaya tim uji bisa masuk sebelum kartu dicetak. Bawaan mati.
 * Boleh diubah di status game apa pun; tercatat di audit. Berlaku saat halaman masuk dibuka atau dimuat ulang.
 */
export function SettingsBoard({ initial }: { initial: AppSettings }) {
  const supabase = useMemo(() => createClient(), []);
  const {
    data: settings,
    stale,
    refresh,
  } = useLivePage({
    key: qk.admin("settings"),
    label: "pengaturan",
    initial,
    pollMs: POLL_MS,
    fetch: () => fetchAppSettings(supabase),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const on = settings.qrPaste;

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await setQrPaste({ enabled: !on });
      if (res.ok) {
        toast.success(res.data.enabled ? "Tempel QR dinyalakan." : "Tempel QR dimatikan.");
        await refresh();
      } else setError(res.message);
    } catch {
      setError("Koneksi bermasalah. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {stale ? (
        <p role="status" className="text-ink-muted mb-4 text-sm">
          Data belum bisa diperbarui, mencoba lagi…
        </p>
      ) : null}
      <Card aria-labelledby="tempel-qr-judul" className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 gap-3">
            <ImageUp className="text-brand-text mt-1 size-7 shrink-0" aria-hidden />
            <div className="min-w-0">
              <h2 id="tempel-qr-judul" className="text-ink text-2xl font-bold">
                Masuk tanpa kamera (tempel QR)
              </h2>
              <p id="tempel-qr-ket" className="text-ink-muted mt-1 text-base">
                Bila menyala, halaman scan tim di <strong className="text-ink">/kiosk</strong> dan{" "}
                <strong className="text-ink">/ctf</strong> menampilkan kotak untuk menempel (⌘V) atau menyeret
                gambar QR kartu. Tim tidak perlu kamera atau kartu cetak.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-labelledby="tempel-qr-judul"
            aria-describedby="tempel-qr-ket"
            disabled={busy}
            onClick={() => void toggle()}
            className={cn(
              "focus-visible:outline-brand-text relative mt-1 inline-flex h-8 w-14 shrink-0 items-center rounded-full border-2 transition-colors disabled:opacity-60",
              on ? "border-brand-text bg-brand-text" : "border-line-strong bg-field",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "bg-card shadow-card block size-6 rounded-full transition-transform",
                on ? "translate-x-6" : "translate-x-0.5",
              )}
            />
            <span className="sr-only">{on ? "Menyala" : "Mati"}</span>
          </button>
        </div>

        <p role="status" className={cn("text-base font-semibold", on ? "text-ok-text" : "text-ink-muted")}>
          {on
            ? "Menyala: tim bisa masuk dengan menempel gambar QR."
            : "Mati: tim harus memindai kartu dengan kamera."}
        </p>

        {error ? (
          <p role="alert" className="text-bad-text text-base font-semibold">
            {error}
          </p>
        ) : null}

        <div className="bg-field rounded-row text-ink-muted flex flex-col gap-1 px-4 py-3 text-sm">
          <p className="text-ink font-semibold">Cara memakai</p>
          <p>
            Buka Tim, klik Lihat QR, salin gambar kartunya (klik kanan lalu Salin Gambar, atau tangkap layar
            ke papan klip). Di halaman scan tim tekan ⌘V (Ctrl+V di Windows), atau seret berkasnya. Perubahan
            saklar berlaku saat halaman scan dibuka atau dimuat ulang.
          </p>
          <p>
            Gambar QR berisi kredensial yang sama dengan kartu cetak, jadi hanya orang yang memegang gambarnya
            yang bisa masuk. Matikan saklar ini bila tidak dipakai, terutama pada hari acara.
          </p>
        </div>
      </Card>
    </>
  );
}
