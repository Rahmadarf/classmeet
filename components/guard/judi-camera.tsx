"use client";

import type { IDetectedBarcode, IScannerError } from "@yudiel/react-qr-scanner";
import { CameraOff } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

// Pembaca QR (zxing WASM) disajikan dari /vendor (disalin `npm run dev/build`), bukan dari CDN.
const Scanner = dynamic(
  async () => {
    const mod = await import("@yudiel/react-qr-scanner");
    mod.setZXingModuleOverrides({
      locateFile: (path: string, prefix: string) =>
        path.endsWith(".wasm") ? "/vendor/zxing_reader.wasm" : prefix + path,
    });
    return mod.Scanner;
  },
  { ssr: false },
);

const MSG_CAMERA = "Kamera tidak bisa dipakai. Izinkan kamera untuk halaman ini, atau hubungi panitia.";

/**
 * Ponsel/tablet (penunjuk sentuh) memakai kamera BELAKANG supaya QR kartu mudah diarahkan; laptop memakai webcam depan.
 * Dipilih otomatis, tanpa tombol pilihan; dibaca di browser setelah terpasang (server tidak tahu jenis perangkat).
 */
function useRearCamera(): boolean | null {
  const [rear, setRear] = useState<boolean | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setRear(window.matchMedia("(pointer: coarse)").matches), 0);
    return () => window.clearTimeout(id);
  }, []);
  return rear;
}

/**
 * Pratinjau kamera untuk memindai QR kartu tim. Kamera dipilih otomatis (tanpa tombol pilihan): laptop memakai kamera DEPAN (webcam) dan
 * mencerminkan tampilannya supaya wajar bagi tim yang berdiri di depan laptop (pembacaan QR tidak terpengaruh pencerminan); ponsel memakai
 * kamera BELAKANG tanpa pencerminan. `hint` = tulisan di bawah pratinjau.
 */
export function JudiCamera({
  onScan,
  hint,
  paused = false,
}: {
  onScan: (codes: IDetectedBarcode[]) => void;
  hint: string;
  /** Jeda pembacaan (mis. saat hasil sedang tampil); aliran video tetap hidup. */
  paused?: boolean;
}) {
  const [error, setError] = useState<IScannerError | null>(null);
  // Naik tiap "Coba kamera lagi": memasang ulang pemindai.
  const [attempt, setAttempt] = useState(0);
  const rear = useRearCamera();

  return (
    <div className="flex flex-col gap-2">
      <div
        role="group"
        aria-label="Pratinjau kamera"
        className="rounded-panel bg-card shadow-card border-cyan-text relative aspect-[4/3] w-full overflow-hidden border-[3px]"
      >
        {!error && rear !== null ? (
          <Scanner
            key={`${rear ? "rear" : "front"}-${attempt}`}
            onScan={onScan}
            onError={setError}
            paused={paused}
            formats={["qr_code"]}
            allowMultiple
            scanDelay={250}
            sound={false}
            constraints={{ facingMode: rear ? "environment" : "user" }}
            components={{ finder: false, torch: false, onOff: false, zoom: false }}
            styles={{
              container: { width: "100%", height: "100%", aspectRatio: "auto" },
              video: { objectFit: "cover", transform: rear ? "none" : "scaleX(-1)" },
            }}
          />
        ) : error ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
            <CameraOff className="text-bad-text size-12" aria-hidden />
            <p className="text-ink-muted text-base font-medium">{MSG_CAMERA}</p>
          </div>
        ) : null}
        {!error ? (
          <p
            role="status"
            className="bg-card/90 text-ink-muted absolute inset-x-3 bottom-3 rounded-full px-3 py-1.5 text-center text-sm font-medium sm:inset-x-4 sm:bottom-4 sm:px-4 sm:py-2 sm:text-base"
          >
            {hint}
          </p>
        ) : null}
      </div>
      {error ? (
        <button
          type="button"
          onClick={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
          className="text-brand-text min-h-11 self-start text-base font-semibold underline"
        >
          Coba kamera lagi
        </button>
      ) : null}
    </div>
  );
}
