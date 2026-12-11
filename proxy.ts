import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

// Next.js 16: konvensi `middleware` diganti `proxy` (lihat docs/13-log-implementasi.md).
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    // Lewati berkas statis, gambar, dan WASM pembaca QR (/vendor, dipakai /kiosk sebelum ada sesi), serta /ws (WebSocket pemberitahuan;
    // diautentikasi sendiri oleh server/index.ts lewat token akses, bukan cookie).
    // `sw.js` (service worker alarm timer) dan `manifest.webmanifest` harus terbuka tanpa sesi: browser mengambilnya tanpa cookie saat memasang PWA.
    "/((?!_next/static|_next/image|favicon.ico|vendor/|ws$|sw\\.js$|manifest\\.webmanifest$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|wasm)$).*)",
  ],
};
