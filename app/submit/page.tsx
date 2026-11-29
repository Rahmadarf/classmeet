import type { Metadata } from "next";
import { ChevronRight, Gamepad2, Globe } from "lucide-react";
import Link from "next/link";
import { Brand } from "@/components/shell/brand";
import { CONTESTS, CONTEST_KEYS, type ContestKey } from "@/lib/submit/view";

export const metadata: Metadata = { title: "Pilih lomba" };

const ICON: Record<ContestKey, React.ReactNode> = {
  website: <Globe className="size-8" aria-hidden />,
  scratch: <Gamepad2 className="size-8" aria-hidden />,
};

/**
 * Pintu submit: dua tombol, Website dan Scratch. Menekan salah satunya membuka halaman lomba itu, yang meminta tim memindai
 * kartu QR lebih dulu (SubmitGate). Halaman ini statis dan tidak membaca sesi.
 */
export default function SubmitHubPage() {
  return (
    <main className="bg-page flex min-h-dvh flex-col items-center justify-center gap-8 px-5 py-8">
      <Brand subtitle="Submit" />
      <div className="flex w-full max-w-[560px] flex-col gap-4">
        <div>
          <p className="text-brand-text text-[13px] font-semibold tracking-[0.12em] uppercase">
            Lomba hari pertama
          </p>
          <h1 className="text-ink mt-1 text-[32px] leading-[1.15] font-bold">Pilih lomba untuk submit</h1>
          <p className="text-ink-muted mt-2 text-lg leading-[1.4]">
            Setelah memilih, pindai kartu QR timmu untuk memastikan kiriman atas nama tim yang benar.
          </p>
        </div>
        {CONTEST_KEYS.map((key) => (
          <Link
            key={key}
            href={`/submit/${key}`}
            className="border-line bg-card shadow-card rounded-panel hover:border-brand-text focus-visible:border-brand-text flex min-h-24 items-center gap-4 border px-5 py-4 transition-colors"
          >
            <span className="text-brand-text bg-nav-active grid size-14 shrink-0 place-items-center rounded-full">
              {ICON[key]}
            </span>
            <span className="min-w-0 flex-1">
              <span className="text-ink block text-2xl font-semibold">{CONTESTS[key].label}</span>
              <span className="text-ink-muted block text-base">{CONTESTS[key].subtitle}</span>
            </span>
            <ChevronRight className="text-ink-muted size-6 shrink-0" aria-hidden />
          </Link>
        ))}
      </div>
    </main>
  );
}
