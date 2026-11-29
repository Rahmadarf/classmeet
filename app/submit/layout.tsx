import type { Metadata } from "next";
import { QueryProvider } from "@/lib/query/provider";

export const metadata: Metadata = { title: { default: "Submit", template: "%s · Submit Classmeet" } };

/**
 * Submit punya cangkang sendiri dan BUKAN bagian /team (tidak ada di menu tim). QueryProvider di sini; sesi, peran, dan izin
 * submit diperiksa per halaman lewat SubmitGate karena /submit adalah rute publik di proxy (agar pemindai QR bisa tampil).
 */
export default function SubmitLayout({ children }: { children: React.ReactNode }) {
  return <QueryProvider>{children}</QueryProvider>;
}
