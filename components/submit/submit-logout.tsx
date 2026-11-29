"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";
import { clearSubmitPass } from "@/app/submit/actions";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

/**
 * Keluar dari /submit: hapus izin submit dan cabut sesi di perangkat INI saja (`scope: "local"`), lalu kembali ke pilihan lomba.
 * Sesi tim yang sama di perangkat lain tidak terpengaruh.
 */
export function SubmitLogoutButton({
  label = "Keluar",
  variant = "secondary",
}: {
  label?: string;
  variant?: "secondary" | "soft" | "ghost";
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant={variant}
      loading={busy}
      loadingText="Keluar…"
      onClick={async () => {
        setBusy(true);
        try {
          await clearSubmitPass();
          await createClient().auth.signOut({ scope: "local" });
        } catch {
          // tetap lanjut: halaman berikutnya memeriksa ulang sesi dan izin
        }
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = "/submit";
      }}
    >
      <LogOut className="size-5" aria-hidden />
      {label}
    </Button>
  );
}
