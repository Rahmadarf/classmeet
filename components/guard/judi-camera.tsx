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

const CAMERA_KEY = "classmeet.judi.camera";
const MSG_CAMERA = "Kamera tidak bisa dipakai. Izinkan kamera untuk halaman ini, atau hubungi panitia.";

/** Daftar kamera video; label baru terisi sesudah izin kamera diberikan, jadi dibaca ulang beberapa kali. */
function useVideoDevices(enabled: boolean): MediaDeviceInfo[] {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    if (!enabled || typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    let off = false;
    const load = async () => {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        if (!off) setDevices(all.filter((d) => d.kind === "videoinput"));
      } catch {
        // izin belum ada atau tidak tersedia: daftar tetap kosong
      }
    };
    void load();
    const timers = [window.setTimeout(load, 1500), window.setTimeout(load, 4000)];
    navigator.mediaDevices.addEventListener?.("devicechange", load);
    return () => {
      off = true;
      timers.forEach((t) => window.clearTimeout(t));
      navigator.mediaDevices.removeEventListener?.("devicechange", load);
    };
  }, [enabled]);
  return devices;
}

/**
 * Pratinjau kamera laptop untuk memindai QR kartu tim. Memakai kamera DEPAN (webcam) dan mencerminkan tampilannya supaya wajar bagi
 * tim yang berdiri di depan laptop (pembacaan QR tidak terpengaruh pencerminan). Bila laptop punya lebih dari satu kamera,
 * penjaga bisa memilih; pilihannya diingat di peramban ini. `hint` = tulisan di bawah pratinjau.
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
  const [deviceId, setDeviceId] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    try {
      return window.localStorage.getItem(CAMERA_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const devices = useVideoDevices(!error);
  const known = deviceId !== "" && devices.some((d) => d.deviceId === deviceId);
  const activeId = known || devices.length === 0 ? deviceId : "";

  const choose = (id: string) => {
    setDeviceId(id);
    setError(null);
    try {
      if (id) window.localStorage.setItem(CAMERA_KEY, id);
      else window.localStorage.removeItem(CAMERA_KEY);
    } catch {
      // penyimpanan penuh atau diblokir: pilihan hanya berlaku sementara
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div
        role="group"
        aria-label="Pratinjau kamera"
        className="rounded-panel bg-card shadow-card border-cyan-text relative aspect-[4/3] w-full overflow-hidden border-[3px]"
      >
        {!error ? (
          <Scanner
            key={activeId || "default"}
            onScan={onScan}
            onError={setError}
            paused={paused}
            formats={["qr_code"]}
            allowMultiple
            scanDelay={250}
            sound={false}
            constraints={activeId ? { deviceId: { exact: activeId } } : { facingMode: "user" }}
            components={{ finder: false, torch: false, onOff: false, zoom: false }}
            styles={{
              container: { width: "100%", height: "100%", aspectRatio: "auto" },
              video: { objectFit: "cover", transform: "scaleX(-1)" },
            }}
          />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
            <CameraOff className="text-bad-text size-12" aria-hidden />
            <p className="text-ink-muted text-base font-medium">{MSG_CAMERA}</p>
          </div>
        )}
        {!error ? (
          <p
            role="status"
            className="bg-card/90 text-ink-muted absolute inset-x-4 bottom-4 rounded-full px-4 py-2 text-center text-base font-medium"
          >
            {hint}
          </p>
        ) : null}
      </div>
      {devices.length > 1 ? (
        <label className="text-ink-muted flex items-center gap-2 text-sm font-medium">
          Kamera
          <select
            value={activeId}
            onChange={(e) => choose(e.target.value)}
            className="rounded-control border-line bg-field text-ink min-h-9 min-w-0 flex-1 border px-2 text-sm"
          >
            <option value="">Otomatis (kamera depan)</option>
            {devices.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Kamera ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {error ? (
        <button
          type="button"
          onClick={() => choose("")}
          className="text-brand-text self-start text-sm font-semibold underline"
        >
          Coba kamera lagi
        </button>
      ) : null}
    </div>
  );
}
