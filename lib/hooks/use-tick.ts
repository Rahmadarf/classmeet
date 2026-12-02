"use client";

import { useEffect, useState } from "react";

/** Jam peramban (ms) yang diperbarui tiap `ms`; null sebelum detak pertama atau selama `enabled` salah. */
export function useTick(ms: number, enabled = true): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms, enabled]);
  return enabled ? now : null;
}
