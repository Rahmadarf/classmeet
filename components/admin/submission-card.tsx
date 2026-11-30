import { LinkList } from "@/components/submit/link-list";
import { StatusPill } from "@/components/ui/chip";
import { formatDateWib, formatTimeSecondsWib } from "@/lib/money";
import type { SubmissionRow } from "@/lib/submit/admin";
import { CONTESTS, type ContestKey } from "@/lib/submit/view";
import { cn } from "@/lib/utils";

const when = (iso: string) => `${formatDateWib(iso)}, ${formatTimeSecondsWib(iso)} WIB`;

/**
 * Kartu kiriman terbaru satu tim di satu lomba: judul, deskripsi lengkap, link (satu atau lebih; hanya http(s) yang jadi tautan, tab baru), jumlah kirim, dan waktu pertama/terakhir
 * dikirim. Dipakai pop up (`size="sm"`) dan halaman detail lomba (`size="lg"`). Teks buatan tim ditampilkan sebagai teks biasa
 * (React meng-escape; baris baru dipertahankan). `row` null = belum mengirim.
 */
export function SubmissionCard({
  contest,
  row,
  isOpen,
  size = "sm",
}: {
  contest: ContestKey;
  row: SubmissionRow | null;
  isOpen: boolean;
  size?: "sm" | "lg";
}) {
  const lg = size === "lg";
  return (
    <section
      aria-label={`Kiriman ${CONTESTS[contest].label}`}
      className={cn(
        "border-line bg-field flex flex-col gap-2 border",
        lg ? "rounded-panel max-w-3xl gap-3 p-6" : "rounded-row p-4",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className={cn("text-ink font-semibold", lg ? "text-2xl" : "text-lg")}>
          {CONTESTS[contest].label}
        </h3>
        <StatusPill tone={row ? "ok" : "bad"}>{row ? "Sudah mengirim" : "Belum mengirim"}</StatusPill>
      </div>
      {row ? (
        <>
          {row.title ? (
            <p className={cn("text-ink font-semibold break-words", lg ? "text-3xl font-bold" : "text-xl")}>
              {row.title}
            </p>
          ) : (
            <p className={cn("text-ink-muted", lg ? "text-lg" : "text-base")}>
              Kiriman lama tanpa judul dan deskripsi (tim belum melengkapi).
            </p>
          )}
          {row.description ? (
            <p
              className={cn(
                "text-ink leading-snug break-words whitespace-pre-wrap",
                lg ? "text-lg" : "text-base",
              )}
            >
              {row.description}
            </p>
          ) : null}
          <LinkList value={row.url} className={lg ? "text-lg" : "text-base"} />
          <p className={cn("text-ink-muted tnum", lg ? "text-base" : "text-sm")}>
            Dikirim {row.submitCount} kali · pertama {row.firstSubmittedAt ? when(row.firstSubmittedAt) : "–"}{" "}
            · terakhir {row.updatedAt ? when(row.updatedAt) : "–"}
          </p>
        </>
      ) : (
        <p className={cn("text-ink-muted", lg ? "text-lg" : "text-base")}>
          Pengumpulan {isOpen ? "sedang dibuka" : "sedang ditutup"}; tim ini belum mengirim.
        </p>
      )}
    </section>
  );
}
