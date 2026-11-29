"use client";

import type { IDetectedBarcode, IScannerError, IScannerHandle } from "@yudiel/react-qr-scanner";
import { AlertCircle, CameraOff, Check, SwitchCamera } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { Brand } from "@/components/shell/brand";
import { Button } from "@/components/ui/button";
import { useQrPasteEnabled } from "@/lib/auth/use-qr-paste";
import { isNetworkError } from "@/lib/errors";
import { authEmail, parseTeamQr } from "@/lib/qr";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

/**
 * Layar pindai QR kartu tim yang dipakai bersama oleh /ctf dan /submit: kartu terbaca sekali, tim masuk, lalu browser pindah
 * ke `landing`. Terpisah dari /kiosk (tanpa pencatatan perangkat kiosk, tanpa menghapus sesi tim lain, tidak membawa ke Pasar).
 * Kartunya sama dengan kiosk: isi QR = akun tim + rahasia. `onSignedIn` berjalan SESUDAH masuk dan SEBELUM pindah halaman
 * (/submit memakainya untuk memasang cookie izin); bila ia gagal, sesi lokal dicabut lagi dan tim diminta mencoba ulang.
 *
 * KEAMANAN: isi QR adalah kredensial. Ia hanya hidup sebagai variabel lokal di `attempt()`; tidak masuk state React,
 * log, URL, atau pesan galat. Sesudah masuk, cookie sesi tim sama seperti login kiosk (signInWithPassword di browser).
 */

const MAX_FAILURES = 5;
const HOLD_SECONDS = 10;
const RETRY_PAUSE_MS = 1500;

const MSG_UNKNOWN_CARD = "Kartu tidak dikenali. Coba lagi atau minta bantuan panitia.";
const MSG_NETWORK = "Koneksi bermasalah. Coba lagi sebentar lagi.";
const MSG_CAMERA = "Kamera tidak bisa dipakai. Coba perangkat lain atau hubungi panitia.";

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

// Masuk tanpa kamera (tempel/seret gambar QR): hanya tampil bila saklar admin menyala (atau mode dev). Komponen sama dengan kiosk.
const QrPasteDrop = dynamic(() => import("@/components/auth/qr-paste-drop").then((m) => m.QrPasteDrop), {
  ssr: false,
});

type Phase = "starting" | "ready" | "reading" | "success" | "hold";

export type TeamQrScannerProps = {
  /** Teks kecil di samping logo, mis. "CTF" atau "Submit". */
  brandSubtitle: string;
  eyebrow: string;
  title: string;
  description: string;
  /** Halaman tujuan sesudah masuk (muat ulang penuh supaya server melihat cookie sesi baru). */
  landing: string;
  /** Berjalan sesudah masuk, sebelum pindah; lempar galat untuk membatalkan (sesi lokal dicabut). */
  onSignedIn?: () => Promise<void>;
  /** Tampilan terminal (huruf mono, `$`); bila ada, teks ini jadi isi kotak sukses (baris terakhir ditebalkan). */
  terminalLines?: string[];
};

export function TeamQrScanner({
  brandSubtitle,
  eyebrow,
  title,
  description,
  landing,
  onSignedIn,
  terminalLines,
}: TeamQrScannerProps) {
  const terminal = terminalLines !== undefined;
  const [phase, setPhase] = useState<Phase>("starting");
  const [message, setMessage] = useState<string | null>(null);
  const [holdLeft, setHoldLeft] = useState(0);
  const [cameraError, setCameraError] = useState<IScannerError | null>(null);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const pasteEnabled = useQrPasteEnabled();

  const busy = useRef(false);
  const failures = useRef(0);
  const timers = useRef<number[]>([]);
  const scannerRef = useRef<IScannerHandle | null>(null);

  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((t) => window.clearTimeout(t));
  }, []);

  // Kamera dianggap aktif begitu aliran video ada.
  useEffect(() => {
    if (phase !== "starting" || cameraError) return;
    const id = window.setInterval(() => {
      if (scannerRef.current?.getStream()?.active) setPhase("ready");
    }, 250);
    return () => window.clearInterval(id);
  }, [phase, cameraError]);

  const startHold = useCallback(() => {
    setPhase("hold");
    setMessage(null);
    setHoldLeft(HOLD_SECONDS);
    const id = window.setInterval(() => {
      setHoldLeft((left) => {
        if (left <= 1) {
          window.clearInterval(id);
          busy.current = false;
          setPhase("ready");
          return 0;
        }
        return left - 1;
      });
    }, 1000);
    timers.current.push(id);
  }, []);

  const fail = useCallback(() => {
    failures.current += 1;
    if (failures.current >= MAX_FAILURES) {
      failures.current = 0;
      startHold();
      return;
    }
    setMessage(MSG_UNKNOWN_CARD);
    setPhase("ready");
    // Kartu yang sama masih di depan kamera: jangan langsung dicoba ulang beruntun.
    later(() => {
      busy.current = false;
    }, RETRY_PAUSE_MS);
  }, [later, startHold]);

  const attempt = useCallback(
    async (raw: string) => {
      const qr = parseTeamQr(raw);
      if (!qr) {
        fail();
        return;
      }
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithPassword({
        email: authEmail(qr.username),
        password: qr.token,
      });
      if (error) {
        if (isNetworkError(error)) {
          // Masalah jaringan bukan salah kartu: tidak dihitung sebagai kegagalan.
          setMessage(MSG_NETWORK);
          setPhase("ready");
          later(() => {
            busy.current = false;
          }, RETRY_PAUSE_MS);
          return;
        }
        fail();
        return;
      }
      failures.current = 0;
      if (onSignedIn) {
        try {
          await onSignedIn();
        } catch {
          // Izin gagal dipasang: jangan tinggalkan sesi setengah jadi.
          await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
          setMessage(MSG_NETWORK);
          setPhase("ready");
          later(() => {
            busy.current = false;
          }, RETRY_PAUSE_MS);
          return;
        }
      }
      setMessage(null);
      setPhase("success");
      // Muat ulang penuh disengaja: proxy dan server harus melihat cookie sesi baru.
      window.location.href = landing;
    },
    [fail, later, landing, onSignedIn],
  );

  const submitRaw = useCallback(
    (raw: string) => {
      if (busy.current) return;
      busy.current = true;
      setMessage(null);
      setPhase("reading");
      void attempt(raw);
    },
    [attempt],
  );

  const onScan = useCallback(
    (codes: IDetectedBarcode[]) => {
      const raw = codes[0]?.rawValue;
      if (raw) submitRaw(raw);
    },
    [submitRaw],
  );

  // Dev: gambar yang diseret tidak berisi QR yang terbaca.
  const onUnreadable = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    fail();
  }, [fail]);

  const chip = chipFor(phase);
  const statusText = cameraError
    ? MSG_CAMERA
    : phase === "hold"
      ? `Terlalu banyak percobaan. Coba lagi dalam ${holdLeft} detik.`
      : message;
  const detail = cameraError ? cameraDetail(cameraError) : null;

  return (
    <main className="bg-page flex min-h-dvh flex-col items-center justify-center gap-6 px-5 py-8">
      <Brand subtitle={brandSubtitle} />
      <div className="flex w-full max-w-[460px] flex-col gap-4">
        <div>
          <p
            className={cn(
              "text-brand-text text-[13px] font-semibold tracking-[0.12em] uppercase",
              terminal && "font-mono",
            )}
          >
            {eyebrow}
          </p>
          <h1 className={cn("text-ink mt-1 text-[32px] leading-[1.15] font-bold", terminal && "font-mono")}>
            {terminal ? (
              <span aria-hidden className="text-brand-text">
                ${" "}
              </span>
            ) : null}
            {title}
          </h1>
          <p className="text-ink-muted mt-2 text-lg leading-[1.4]">{description}</p>
        </div>

        <div className="border-line bg-card shadow-card rounded-panel relative aspect-square w-full overflow-hidden border">
          {!cameraError ? (
            <Scanner
              onScan={onScan}
              onError={(e) => setCameraError(e)}
              ref={scannerRef}
              formats={["qr_code"]}
              allowMultiple
              scanDelay={250}
              sound={false}
              // `key` memulai ulang kamera saat pengguna berganti kamera depan/belakang.
              key={facing}
              constraints={{ facingMode: facing }}
              components={{ finder: false, torch: false, onOff: false, zoom: false }}
              styles={{
                container: { width: "100%", height: "100%", aspectRatio: "auto" },
                video: { objectFit: "cover", transform: facing === "user" ? "scaleX(-1)" : "none" },
              }}
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
              <CameraOff className="text-bad-text size-14" aria-hidden />
              <p className="text-ink-muted text-lg font-medium">Kamera tidak aktif</p>
            </div>
          )}
          {!cameraError ? (
            <div className="absolute inset-x-0 bottom-4 flex justify-center">
              <span
                className="border-line bg-card text-ink-muted shadow-card inline-flex items-center gap-2 rounded-full border px-4 py-2 text-base font-medium"
                role="status"
              >
                {chip.icon === "check" ? (
                  <Check className="text-ok-text size-5" aria-hidden />
                ) : (
                  <span
                    aria-hidden
                    className={cn("size-2.5 rounded-full", chip.live ? "bg-cyan-text" : "bg-line-strong")}
                  />
                )}
                {chip.text}
              </span>
            </div>
          ) : null}
        </div>

        <Button
          variant="soft"
          onClick={() => {
            setPhase("starting");
            setFacing((f) => (f === "user" ? "environment" : "user"));
          }}
          disabled={Boolean(cameraError) || phase === "reading" || phase === "success"}
        >
          <SwitchCamera className="size-5" aria-hidden />
          Ganti kamera
        </Button>

        {/* Ruang tetap supaya tata letak tidak bergeser saat pesan muncul. */}
        <div aria-live="polite" aria-atomic="true" className="min-h-[76px]">
          {phase === "success" ? (
            terminal ? (
              <div className="ctf-pop rounded-panel border-ok-text/40 bg-ok/16 text-ok-text border px-4 py-3 font-mono text-base">
                {terminalLines.map((line, i) => (
                  <p
                    key={line}
                    className={i === terminalLines.length - 1 ? "font-bold tracking-[0.12em]" : undefined}
                  >
                    {line}
                  </p>
                ))}
              </div>
            ) : (
              <div className="rounded-panel border-ok-text/40 bg-ok/16 text-ok-text flex items-center gap-3 border px-4 py-3 text-lg font-semibold">
                <Check className="size-6 shrink-0" aria-hidden />
                Kartu terbaca. Membuka halaman…
              </div>
            )
          ) : statusText ? (
            <div className="rounded-panel border-bad-text/40 bg-bad/16 text-bad-text flex items-start gap-3 border px-4 py-3 text-lg">
              <AlertCircle className="mt-0.5 size-6 shrink-0" aria-hidden />
              <div>
                <p className="font-semibold text-balance">{statusText}</p>
                {detail ? <p className="mt-1 text-base font-normal">{detail}</p> : null}
              </div>
            </div>
          ) : null}
        </div>

        {pasteEnabled ? (
          <QrPasteDrop
            title="Masuk tanpa kamera"
            onRaw={submitRaw}
            onUnreadable={onUnreadable}
            disabled={false}
          />
        ) : null}
      </div>
    </main>
  );
}

function chipFor(phase: Phase): { text: string; live: boolean; icon?: "check" } {
  switch (phase) {
    case "starting":
      return { text: "Menyalakan kamera…", live: false };
    case "reading":
      return { text: "Membaca kartu…", live: true };
    case "success":
      return { text: "Kartu terbaca. Masuk…", live: true, icon: "check" };
    case "hold":
      return { text: "Menunggu sebentar…", live: false };
    default:
      return { text: "Kamera aktif", live: true };
  }
}

function cameraDetail(error: IScannerError): string | null {
  switch (error.kind) {
    case "permission-denied":
      return "Izin kamera ditolak. Izinkan kamera untuk halaman ini, lalu muat ulang.";
    case "insecure-context":
      return "Kamera hanya bisa dipakai lewat HTTPS.";
    case "in-use":
      return "Kamera sedang dipakai aplikasi lain.";
    default:
      return null;
  }
}
