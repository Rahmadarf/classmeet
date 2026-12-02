"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * Apakah layar masuk tim (/kiosk, /ctf) dan layar pindai penjaga/PIC (/guard/scan, /guard/remember-card, /pic) boleh menampilkan kotak tempel/seret gambar QR sebagai ganti kamera.
 * Mode pengembangan: selalu ya. Produksi: mengikuti saklar admin (`get_qr_paste_enabled`, RPC publik yang hanya
 * mengembalikan satu boolean), dibaca sekali saat halaman dibuka. Gagal atau jaringan putus berarti TIDAK (aman).
 */
export function useQrPasteEnabled(): boolean {
  const dev = process.env.NODE_ENV !== "production";
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (dev) return;
    let cancelled = false;
    createClient()
      .rpc("get_qr_paste_enabled")
      .then(({ data, error }) => {
        if (!cancelled) setEnabled(!error && data === true);
      })
      .then(undefined, () => undefined);
    return () => {
      cancelled = true;
    };
  }, [dev]);
  return dev || enabled;
}
