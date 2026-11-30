import { ExternalLink } from "lucide-react";
import { linkLines } from "@/lib/submit/view";
import { cn } from "@/lib/utils";

/**
 * Daftar link kiriman, satu per baris. Hanya baris http(s) yang sah yang menjadi tautan (tab baru, `noopener noreferrer`); baris lain
 * (teks bebas, `javascript:`, dan sejenisnya) tampil sebagai teks biasa dan tidak pernah bisa diklik. Dipakai di kartu kiriman tim
 * dan di pop up/halaman detail admin.
 */
export function LinkList({ value, className }: { value: string | null | undefined; className?: string }) {
  const lines = linkLines(value);
  if (lines.length === 0) return null;
  return (
    <ul aria-label="Link kiriman" className={cn("flex flex-col gap-1.5", className)}>
      {lines.map((l, i) => (
        <li key={`${i}-${l.text}`} className="min-w-0">
          {l.href ? (
            <a
              href={l.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-text inline-flex max-w-full items-center gap-2 font-medium break-all underline underline-offset-4"
            >
              <span>{l.text}</span>
              <ExternalLink className="size-4 shrink-0" aria-hidden />
            </a>
          ) : (
            <span className="text-ink font-medium break-all">{l.text}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
