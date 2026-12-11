import type { Metadata } from "next";
import { RiwayatPage } from "@/components/guard/riwayat-page";

export const metadata: Metadata = { title: "Riwayat saldo" };

export default function Page() {
  return <RiwayatPage />;
}
