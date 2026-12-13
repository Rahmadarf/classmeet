import { notFound } from "next/navigation";
import { Suspense } from "react";
import { DisplayRotator } from "@/components/display/display-rotator";
import { CtfScreen } from "@/components/display/ctf-screen";
import { DisplayGate } from "@/components/display/game-gate";
import { LeaderboardScreen } from "@/components/display/leaderboard-screen";
import { MarketScreen } from "@/components/display/market-screen";
import { NewsScreen } from "@/components/display/news-screen";
import type { CtfDisplayData } from "@/lib/ctf/data";
import type { MarketBoardData, NewsBoardData } from "@/lib/display/data";
import type { Game } from "@/lib/market/data";
import { QueryProvider } from "@/lib/query/provider";

// Pratinjau layar publik bergaya futsal dengan data contoh (hanya pengembangan, tanpa database):
// /dev/display?screen=leaderboard|market|news|ctf|ctf-setup|gate|rotator|rotator-setup
const GAME: Game = {
  state: "open",
  sellSpreadBps: 0,
  holdCapPct: 20,
  stockMidPct: 50,
  stockLowPct: 20,
  priceStep: 1000,
  pressureBpsPerUnit: 1,
  pressureCapBps: 500,
};

const TEAMS = [
  "Elang Perkasa",
  "Garuda Muda",
  "Macan Putih",
  "Naga Biru",
  "Harimau Emas",
  "Rajawali",
  "Singa Laut",
];

const LEADERBOARD = {
  hidden: false as const,
  rows: TEAMS.slice(0, 5).map((name, i) => ({
    teamId: `t${i}`,
    name,
    rank: i + 1,
    total: 12_450_000 - i * 1_730_000,
    cash: 3_200_000 - i * 400_000,
    holdings: 9_250_000 - i * 1_330_000,
  })),
};

const NOW = Date.now();
const iso = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();

const NEWS = [
  ["Harga bahan baku melonjak, sektor industri tertekan", 4],
  ["Bank sentral mempertahankan suku bunga acuan", 42],
  ["Perusahaan teknologi umumkan ekspansi ke tiga kota baru", 130],
  ["Panen raya dorong sektor agribisnis", 200],
  ["Kapal kargo tertahan di pelabuhan utara", 340],
  ["Tarif listrik industri dievaluasi", 600],
].map(([title, ago], i) => ({
  id: `n${i}`,
  title: String(title),
  body: "Para analis menilai pergerakan ini akan memengaruhi harga sejumlah aset dalam beberapa jam ke depan.\n\nTim diminta memantau perkembangan dan menyesuaikan portofolio masing-masing.",
  publishedAt: iso(Number(ago)),
}));

const MARKET: MarketBoardData = {
  game: GAME,
  index: {
    ikc: 1048.2,
    sectors: ["Teknologi", "Energi", "Agribisnis", "Industri", "Keuangan"].map((name, i) => ({
      name,
      value: 1000 + i * 23,
      pct: [2.4, -1.1, 0.6, -3.2, 0][i],
    })),
  },
  assetCount: 12,
  best: [
    { symbol: "AP", name: "Antara Pangan", price: 824_000, pct: 3.04 },
    { symbol: "BC", name: "Bumi Cipta", price: 1_111_000, pct: 2.1 },
    { symbol: "IN", name: "Indo Nusa", price: 120_000, pct: 1.4 },
  ],
  worst: [
    { symbol: "SM", name: "Sinar Mas Raya", price: 111_111, pct: -4.9 },
    { symbol: "MI", name: "Mitra Industri", price: 750_000, pct: -1.2 },
    { symbol: "KA", name: "Karya Abadi", price: 540_000, pct: -0.8 },
  ],
  lastTrades: [
    { symbol: "AP", side: "buy", qty: 12, price: 824_000, at: iso(1) },
    { symbol: "SM", side: "sell", qty: 30, price: 111_111, at: iso(2) },
    { symbol: "BC", side: "buy", qty: 4, price: 1_111_000, at: iso(3) },
  ],
  news: { ...NEWS[0] },
};

const NEWS_BOARD: NewsBoardData = { game: GAME, news: NEWS };

const CTF: CtfDisplayData = {
  clock: {
    state: "open",
    rawState: "open",
    startedAt: null,
    elapsedSec: 2_400,
    totalSec: 7_200,
    remainingSec: 4_800,
    serverNowMs: NOW,
    phase: { id: 2, name: "Fase 2", hintsFree: false, endsInSec: 600 },
    phases: [
      { id: 1, name: "Pemanasan", durationMin: 20, hintsFree: true, startsSec: 0 },
      { id: 2, name: "Inti", durationMin: 40, hintsFree: false, startsSec: 1_200 },
      { id: 3, name: "Final", durationMin: 60, hintsFree: false, startsSec: 3_600 },
    ],
    me: null,
    frozen: false,
    frozenAt: null,
    scoring: { decayPct: 8, floorPct: 50, firstBloodPct: 20 },
  },
  leaderboard: TEAMS.map((name, i) => ({
    rank: i + 1,
    teamId: `t${i}`,
    name,
    score: 900 - i * 110,
    solved: 8 - i,
    lastAt: iso(i + 1),
    isMe: false,
  })),
  activity: TEAMS.slice(0, 5).map((team, i) => ({
    key: `a${i}`,
    teamId: `t${i}`,
    team,
    challengeId: `c${i}`,
    challenge: ["Sandi Caesar", "Urutan Fibonacci", "Gerbang Logika", "Peta Rahasia", "Kunci Ganda"][i],
    pointsAwarded: 100 - i * 8,
    bonusPoints: i === 0 ? 20 : 0,
    solveRank: i === 0 ? 1 : i + 1,
    firstBlood: i === 0,
    solvedAt: iso(i * 3 + 1),
  })),
  announcements: [
    { id: 1, body: "Papan skor akan dibekukan 15 menit sebelum waktu habis.", createdAt: iso(5) },
  ],
};

type Screen = "leaderboard" | "market" | "news" | "ctf" | "ctf-setup" | "gate" | "rotator" | "rotator-setup";

export default function DevDisplay({ searchParams }: { searchParams: Promise<{ screen?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Suspense>
      <Preview searchParams={searchParams} />
    </Suspense>
  );
}

async function Preview({ searchParams }: { searchParams: Promise<{ screen?: string }> }) {
  const { screen } = await searchParams;
  const s = (
    ["leaderboard", "market", "news", "ctf", "ctf-setup", "gate", "rotator", "rotator-setup"] as const
  ).includes(screen as Screen)
    ? (screen as Screen)
    : "leaderboard";
  return (
    <div className="fixed inset-0">
      <QueryProvider>
        {s === "leaderboard" ? <LeaderboardScreen initial={LEADERBOARD} live={false} /> : null}
        {s === "market" ? <MarketScreen initial={MARKET} live={false} /> : null}
        {s === "news" ? <NewsScreen initial={NEWS_BOARD} live={false} /> : null}
        {s === "ctf" ? <CtfScreen initial={CTF} live={false} /> : null}
        {s === "ctf-setup" ? (
          <CtfScreen
            initial={{ ...CTF, clock: { ...CTF.clock, state: "setup", rawState: "setup" } }}
            live={false}
          />
        ) : null}
        {s === "rotator" || s === "rotator-setup" ? (
          <DisplayRotator
            leaderboard={LEADERBOARD}
            market={MARKET}
            news={NEWS_BOARD}
            posts={[]}
            futsal={null}
            ctf={CTF}
            gameState={s === "rotator-setup" ? "setup" : "open"}
          />
        ) : null}
        {s === "gate" ? (
          <DisplayGate initialState="setup" previewPose="wave">
            <div />
          </DisplayGate>
        ) : null}
      </QueryProvider>
    </div>
  );
}
