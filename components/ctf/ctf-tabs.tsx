"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/** Tab navigasi CTF (halaman CTF punya cangkang sendiri, bukan menu /team). */
export function CtfTabs() {
  const pathname = usePathname();
  const onLeaderboard = pathname === "/ctf/leaderboard";
  const tabs = [
    { href: "/ctf", label: "Challenge", active: !onLeaderboard },
    { href: "/ctf/leaderboard", label: "Papan skor", active: onLeaderboard },
  ];
  return (
    <nav aria-label="Menu CTF" className="flex gap-1">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.active ? "page" : undefined}
          className={cn(
            "rounded-control min-h-11 px-4 py-2.5 text-base font-semibold transition-colors",
            t.active ? "bg-nav-active text-brand-text" : "text-ink-muted hover:bg-soft hover:text-ink",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
