"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/admin/ctf", label: "Ringkasan" },
  { href: "/admin/ctf/challenges", label: "Challenge" },
  { href: "/admin/ctf/monitor", label: "Monitor" },
  { href: "/admin/ctf/results", label: "Hasil" },
];

/** Tab antar halaman CTF di area admin (satu entri "CTF" di menu samping). */
export function AdminCtfTabs() {
  const pathname = usePathname();
  const active = [...TABS]
    .sort((a, b) => b.href.length - a.href.length)
    .find((t) => pathname === t.href || pathname.startsWith(`${t.href}/`))?.href;
  return (
    <nav aria-label="Bagian CTF" className="mb-6 flex flex-wrap gap-1">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href === active ? "page" : undefined}
          className={cn(
            "rounded-control min-h-11 px-4 py-2.5 text-base font-semibold transition-colors",
            t.href === active
              ? "bg-nav-active text-brand-text"
              : "text-ink-muted hover:bg-soft hover:text-ink",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
