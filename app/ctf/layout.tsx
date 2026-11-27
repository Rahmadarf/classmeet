import type { Metadata } from "next";
import { QueryProvider } from "@/lib/query/provider";

export const metadata: Metadata = { title: { default: "CTF", template: "%s · CTF Classmeet" } };

/**
 * CTF punya cangkang sendiri dan BUKAN bagian /team (tidak ada di menu tim). QueryProvider di sini; sesi dan peran
 * diperiksa per halaman lewat CtfGate karena /ctf adalah rute publik di proxy (agar pemindai QR bisa tampil).
 */
export default function CtfLayout({ children }: { children: React.ReactNode }) {
  return <QueryProvider>{children}</QueryProvider>;
}
