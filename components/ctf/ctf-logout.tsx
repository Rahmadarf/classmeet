"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

/**
 * Keluar dari CTF: cabut sesi di perangkat INI saja (`scope: "local"`), lalu kembali ke pemindai /ctf. Tidak memengaruhi
 * sesi tim yang sama di perangkat lain, dan tidak melewati /kiosk.
 */
export function CtfLogoutButton({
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
          await createClient().auth.signOut({ scope: "local" });
        } catch {
          // tetap lanjut: layar masuk akan memeriksa ulang sesi
        }
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = "/ctf";
      }}
    >
      <LogOut className="size-5" aria-hidden />
      {label}
    </Button>
  );
}
