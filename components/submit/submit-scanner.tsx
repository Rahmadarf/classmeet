"use client";

import { grantSubmitPass } from "@/app/submit/actions";
import { TeamQrScanner } from "@/components/auth/team-qr-scanner";
import { CONTESTS, type ContestKey } from "@/lib/submit/view";

/**
 * Layar konfirmasi tim di /submit: tim memindai kartu QR, lalu server memasang izin submit dan halaman lomba yang dipilih terbuka.
 * Pemindai sama dengan /ctf (components/auth/team-qr-scanner.tsx); scan juga masuk sebagai tim, jadi mengganti tim yang
 * sebelumnya masuk di browser ini. Izin berlaku untuk lomba ini saja; lomba lain meminta scan lagi.
 */
export function SubmitScanner({ contest }: { contest: ContestKey }) {
  const info = CONTESTS[contest];
  return (
    <TeamQrScanner
      brandSubtitle="Submit"
      eyebrow={`Submit ${info.label}`}
      title="Scan QR untuk konfirmasi tim"
      description={`Dekatkan kartu timmu ke kamera. Setelah terbaca, halaman submit ${info.label} langsung terbuka untuk timmu.`}
      landing={`/submit/${contest}`}
      onSignedIn={async () => {
        const res = await grantSubmitPass(contest);
        if (!res.ok) throw new Error(res.message);
      }}
    />
  );
}
