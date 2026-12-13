"use client";

import { TeamQrScanner } from "@/components/auth/team-qr-scanner";
import { clearCtfSessionStorage } from "@/lib/ctf/window";

/** Tim baru masuk di perangkat ini: buang riwayat terminal tim/putaran sebelumnya (modul-level agar identitasnya stabil). */
const wipeLocalSession = async () => clearCtfSessionStorage();

/**
 * Layar masuk CTF: pemindai QR bersama (components/auth/team-qr-scanner.tsx) dengan teks dan tampilan terminal CTF. Kartu
 * terbaca sekali, tim langsung masuk ke /ctf.
 */
export function CtfScanner() {
  return (
    <TeamQrScanner
      brandSubtitle="CTF"
      eyebrow="Capture The Flag"
      title="Scan QR untuk masuk"
      description="Dekatkan kartu timmu ke kamera. Kartu terbaca sekali, lalu kamu langsung masuk ke halaman CTF."
      landing="/ctf"
      onSignedIn={wipeLocalSession}
      terminalLines={["$ auth --card ... OK", "$ mount /ctf ... OK", "ACCESS GRANTED"]}
    />
  );
}
