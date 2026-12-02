"use client";

import { motion } from "motion/react";
import { RANK_LABELS, colorOf, pipsFor, rankOf, suitOf, type Suit } from "@/lib/judi/cards";
import { cn } from "@/lib/utils";

const RED = "#c8202d";
const BLACK = "#15171c";

/** Lambang kartu pada kotak 0..100 (diskalakan oleh pemanggil). */
function SuitShape({ suit }: { suit: Suit }) {
  switch (suit) {
    case "heart":
      return <path d="M50 90 C8 60 4 30 26 18 C38 12 49 20 50 30 C51 20 62 12 74 18 C96 30 92 60 50 90 Z" />;
    case "diamond":
      return <path d="M50 4 L88 50 L50 96 L12 50 Z" />;
    case "spade":
      return (
        <path d="M50 4 C50 4 8 38 8 62 C8 78 22 84 34 80 C38 79 42 77 45 74 C45 84 41 92 32 96 L68 96 C59 92 55 84 55 74 C58 77 62 79 66 80 C78 84 92 78 92 62 C92 38 50 4 50 4 Z" />
      );
    case "club":
      return (
        <>
          <circle cx="50" cy="27" r="21" />
          <circle cx="26" cy="63" r="21" />
          <circle cx="74" cy="63" r="21" />
          <path d="M50 50 L40 96 L60 96 Z" />
        </>
      );
  }
}

function Glyph({
  suit,
  x,
  y,
  size,
  flip = false,
}: {
  suit: Suit;
  x: number;
  y: number;
  size: number;
  flip?: boolean;
}) {
  const s = size / 100;
  // Pusat lambang di (x, y); lambang di bagian bawah kartu dibalik 180° seperti kartu asli.
  return (
    <g transform={`translate(${x} ${y}) ${flip ? "rotate(180)" : ""} scale(${s}) translate(-50 -50)`}>
      <SuitShape suit={suit} />
    </g>
  );
}

/** Wajah kartu 100 × 140: indeks sudut (rank + lambang), pip, dan panel J/Q/K. */
export function CardFace({ card, number }: { card: number; number?: number | null }) {
  const suit = suitOf(card);
  const rank = rankOf(card);
  const color = colorOf(card) === "red" ? RED : BLACK;
  const label = RANK_LABELS[rank];
  const pips = pipsFor(card);
  const court = rank >= 10;
  const small = label === "10" ? 17 : 21;
  return (
    <svg viewBox="0 0 100 140" className="block size-full" role="img" aria-label={`${label} ${suit}`}>
      <rect
        x="1.5"
        y="1.5"
        width="97"
        height="137"
        rx="9"
        fill="#ffffff"
        stroke="#c9cdd8"
        strokeWidth="1.5"
      />
      <g fill={color}>
        {/* indeks sudut kiri-atas dan kanan-bawah (diputar 180°) */}
        <text
          x="10"
          y="21"
          fontSize={small}
          fontWeight="800"
          fontFamily="Georgia, 'Times New Roman', serif"
          textAnchor="middle"
        >
          {label}
        </text>
        <Glyph suit={suit} x={10} y={33} size={11} />
        <g transform="rotate(180 50 70)">
          <text
            x="10"
            y="21"
            fontSize={small}
            fontWeight="800"
            fontFamily="Georgia, 'Times New Roman', serif"
            textAnchor="middle"
          >
            {label}
          </text>
          <Glyph suit={suit} x={10} y={33} size={11} />
        </g>

        {rank === 0 ? <Glyph suit={suit} x={50} y={70} size={50} /> : null}
        {pips.map(([x, y], i) => (
          <Glyph key={i} suit={suit} x={x} y={y} size={20} flip={y > 70} />
        ))}
        {court ? (
          <g>
            <rect x="22" y="22" width="56" height="96" rx="4" fill="none" stroke={color} strokeWidth="1.6" />
            <rect x="26" y="26" width="48" height="88" rx="3" fill={color} fillOpacity="0.07" />
            <text
              x="50"
              y="82"
              fontSize="46"
              fontWeight="800"
              fontFamily="Georgia, 'Times New Roman', serif"
              textAnchor="middle"
            >
              {label}
            </text>
            <Glyph suit={suit} x={38} y={38} size={14} />
            <Glyph suit={suit} x={62} y={102} size={14} flip />
          </g>
        ) : null}
      </g>
      {number ? (
        <text
          x="50"
          y="136"
          fontSize="9"
          fontWeight="700"
          fill="#6b7080"
          textAnchor="middle"
          fontFamily="Inter, system-ui, sans-serif"
        >
          {number}
        </text>
      ) : null}
    </svg>
  );
}

/** Definisi bersama (pola punggung kartu): dipasang SEKALI di layar yang memakai `CardBack`, bukan di tiap kartu. */
export function CardDefs() {
  return (
    <svg width="0" height="0" aria-hidden className="absolute">
      <defs>
        <pattern
          id="judi-back-lattice"
          width="14"
          height="14"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width="14" height="1.6" fill="#ffffff" fillOpacity="0.16" />
          <rect width="1.6" height="14" fill="#ffffff" fillOpacity="0.16" />
        </pattern>
      </defs>
    </svg>
  );
}

/** Punggung kartu: biru merek dengan pola belah ketupat; `number` (setelah game mulai) di lingkaran putih tengah. */
export function CardBack({ number }: { number?: number | null }) {
  return (
    <svg viewBox="0 0 100 140" className="block size-full" aria-hidden>
      <rect
        x="1.5"
        y="1.5"
        width="97"
        height="137"
        rx="9"
        fill="#ffffff"
        stroke="#c9cdd8"
        strokeWidth="1.5"
      />
      <rect x="6" y="6" width="88" height="128" rx="6" fill="var(--primary, #0d2be3)" />
      <rect x="6" y="6" width="88" height="128" rx="6" fill="url(#judi-back-lattice)" />
      <rect
        x="10"
        y="10"
        width="80"
        height="120"
        rx="4"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.55"
        strokeWidth="1.2"
      />
      {number ? (
        <>
          <circle cx="50" cy="70" r="27" fill="#ffffff" />
          <text
            x="50"
            y={number >= 10 ? 81 : 82}
            fontSize={number >= 10 ? 32 : 36}
            fontWeight="800"
            fill="#15171c"
            textAnchor="middle"
            fontFamily="Inter, system-ui, sans-serif"
            style={{ fontVariantNumeric: "tabular-nums" }}
          >
            {number}
          </text>
        </>
      ) : (
        <g fill="#ffffff" fillOpacity="0.85">
          <path d="M50 44 L66 70 L50 96 L34 70 Z" />
        </g>
      )}
    </svg>
  );
}

/**
 * Satu kartu yang berputar (3D) antara punggung dan wajah. `card` null = tertutup. Kartu terpasang (`dim`) tetap terbuka namun
 * dipudarkan. `highlight` memberi cincin pada kartu tebakan terakhir. Layar publik: gerak tidak mengikuti "kurangi gerak" milik mesin layarnya.
 */
export function PlayingCard({
  card,
  number,
  dim = false,
  highlight = false,
  className,
}: {
  card: number | null;
  /** Nomor slot 1..52 yang dicetak di punggung (hanya sesudah game dimulai). */
  number: number | null;
  dim?: boolean;
  highlight?: boolean;
  className?: string;
}) {
  const open = card !== null;
  const hidden = { backfaceVisibility: "hidden", WebkitBackfaceVisibility: "hidden" } as const;
  return (
    <div className={cn("relative", className)}>
      {/* Kepudaran ada di pembungkus luar: `opacity` pada elemen ber-`preserve-3d` meratakan 3D dan membuat punggung kartu ikut terlihat. */}
      <motion.div
        className="absolute inset-0 [perspective:900px]"
        initial={false}
        animate={{ opacity: dim ? 0.35 : 1 }}
        transition={{ duration: 0.5 }}
      >
        <motion.div
          className="absolute inset-0 [transform-style:preserve-3d]"
          initial={false}
          animate={{ rotateY: open ? 180 : 0 }}
          transition={{ type: "spring", stiffness: 120, damping: 16 }}
        >
          <div className="absolute inset-0" style={hidden}>
            <CardBack number={number} />
          </div>
          <div className="absolute inset-0" style={{ ...hidden, transform: "rotateY(180deg)" }}>
            {card !== null ? <CardFace card={card} number={number} /> : null}
          </div>
        </motion.div>
      </motion.div>
      {highlight ? (
        <div aria-hidden className="ring-accent absolute -inset-1.5 rounded-[14px] ring-4" />
      ) : null}
    </div>
  );
}
