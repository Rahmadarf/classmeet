import { cn } from "@/lib/utils";

/**
 * Panel bergaya jendela terminal untuk halaman CTF. Tetap terang dan hanya memakai token yang ada (DESIGN.md melarang latar
 * hitam): bilah judul `--bg-2` dengan teks monospace dan prompt `$`, badan putih. Bilah judul hanya hiasan (aria-hidden); judul
 * yang dibaca pembaca layar adalah `title` (h2) atau `aria-label` bagian ini.
 */
export function ConsolePanel({
  prompt,
  title,
  action,
  children,
  className,
  ...rest
}: {
  /** Teks prompt di bilah judul, mis. `ctf@classmeet:~$ uptime` (tanpa `$` di depan; ditambahkan otomatis). */
  prompt: string;
  title?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLElement>, "title">) {
  return (
    <section className={cn("rounded-panel border-line-strong bg-card shadow-card overflow-hidden border", className)} {...rest}>
      <div className="border-line bg-soft flex items-center gap-3 border-b px-4 py-2.5">
        <span aria-hidden className="flex shrink-0 gap-1.5">
          <span className="bg-bad size-2.5 rounded-full" />
          <span className="bg-accent-2 size-2.5 rounded-full" />
          <span className="bg-ok size-2.5 rounded-full" />
        </span>
        <p aria-hidden className="text-ink-muted min-w-0 flex-1 truncate font-mono text-sm font-medium">
          <span className="text-brand-text">$ </span>
          {prompt}
        </p>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className="p-6">
        {title ? <h2 className="text-ink mb-4 font-mono text-2xl leading-tight font-semibold">{title}</h2> : null}
        {children}
      </div>
    </section>
  );
}

/**
 * Banner hasil pengiriman flag: ACCESS GRANTED / ACCESS DENIED. Warna tidak satu-satunya penanda: teks dan ikon karakter.
 * `role="status"` supaya hasilnya diumumkan; animasi singkat dan mati bila reduced-motion.
 */
export function AccessBanner({
  kind,
  children,
  className,
}: {
  kind: "granted" | "denied";
  children?: React.ReactNode;
  className?: string;
}) {
  const granted = kind === "granted";
  return (
    <div
      role={granted ? "status" : "alert"}
      className={cn(
        "ctf-pop rounded-control border px-4 py-3 font-mono",
        granted ? "border-ok-text/40 bg-ok/16 text-ok-text" : "border-bad-text/40 bg-bad/16 text-bad-text",
        className,
      )}
    >
      <p className="text-lg font-bold tracking-[0.12em]">
        <span aria-hidden>{granted ? "[ OK ] " : "[ !! ] "}</span>
        {granted ? "ACCESS GRANTED" : "ACCESS DENIED"}
      </p>
      {children ? <p className="mt-1 text-base font-medium">{children}</p> : null}
    </div>
  );
}
