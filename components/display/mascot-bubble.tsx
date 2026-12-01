"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Balon ucapan maskot (hiasan; teksnya mengulang status layar). Terang: kartu putih bergaris, bayangan biru (DESIGN.md: tanpa hitam).
 * `tail` = sisi balon tempat ekornya menunjuk ke maskot.
 */
export function SpeechBubble({
  text,
  tail,
  className,
  textClassName = "text-[40px]",
}: {
  text: string;
  tail: "bottom-right" | "right";
  className?: string;
  textClassName?: string;
}) {
  return (
    <motion.div
      aria-hidden
      className={cn(
        "bg-card border-line-strong shadow-card rounded-panel text-ink absolute border-2 px-[28px] py-[16px] leading-tight font-bold whitespace-nowrap",
        textClassName,
        className,
      )}
      initial={{ opacity: 0, scale: 0.82, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.9, y: 6 }}
      transition={{ type: "spring", stiffness: 260, damping: 20 }}
      style={{ transformOrigin: tail === "right" ? "100% 50%" : "85% 100%" }}
    >
      {text}
      <span
        className={cn(
          "bg-card border-line-strong absolute size-[24px] rotate-45",
          tail === "right"
            ? "top-1/2 -right-[13px] -translate-y-1/2 border-t-2 border-r-2"
            : "right-[22%] -bottom-[13px] border-r-2 border-b-2",
        )}
      />
    </motion.div>
  );
}

/** Balon yang muncul dan hilang bergantian dengan kalimat berputar. `reduced` = tampil terus dengan kalimat pertama. */
export function CyclingBubble({
  phrases,
  showMs = 5200,
  hideMs = 2600,
  reduced,
  tail,
  className,
  textClassName,
}: {
  phrases: readonly string[];
  showMs?: number;
  hideMs?: number;
  reduced: boolean;
  tail: "bottom-right" | "right";
  className?: string;
  textClassName?: string;
}) {
  const [i, setI] = useState(0);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (reduced) return;
    const id = window.setTimeout(
      () => {
        if (visible) setVisible(false);
        else {
          setI((n) => (n + 1) % phrases.length);
          setVisible(true);
        }
      },
      visible ? showMs : hideMs,
    );
    return () => window.clearTimeout(id);
  }, [visible, reduced, phrases.length, showMs, hideMs]);

  return (
    <AnimatePresence mode="wait">
      {visible || reduced ? (
        <SpeechBubble
          key={i}
          text={phrases[i] ?? ""}
          tail={tail}
          className={className}
          textClassName={textClassName}
        />
      ) : null}
    </AnimatePresence>
  );
}

/** Balon sementara: muncul saat `trigger` berganti (mis. pose), hilang sesudah `ms`. */
export function TransientBubble({
  trigger,
  text,
  ms = 5200,
  tail,
  className,
  textClassName,
}: {
  trigger: string;
  text: string;
  ms?: number;
  tail: "bottom-right" | "right";
  className?: string;
  textClassName?: string;
}) {
  const [visible, setVisible] = useState(true);
  const [last, setLast] = useState(trigger);
  if (last !== trigger) {
    // Pola "ubah state saat render": pemicu baru menampilkan balon lagi.
    setLast(trigger);
    setVisible(true);
  }
  useEffect(() => {
    const id = window.setTimeout(() => setVisible(false), ms);
    return () => window.clearTimeout(id);
  }, [trigger, ms]);
  return (
    <AnimatePresence>
      {visible ? (
        <SpeechBubble
          key={trigger}
          text={text}
          tail={tail}
          className={className}
          textClassName={textClassName}
        />
      ) : null}
    </AnimatePresence>
  );
}
