/**
 * Kunci query bersama. Satu kunci = satu sumber data, dipakai ulang antar komponen dan halaman (mis. `summary` dan
 * `holdings` dipakai Pasar, Portofolio, dan Beranda), sehingga panggilan RPC yang sama digabung menjadi satu.
 * Ubah kunci hanya di sini.
 */
export const qk = {
  game: ["game"] as const,
  /** Papan Pasar tim: game, aset, kepemilikan, bangkrut, dan tawaran analisa dalam satu pengambilan (get_market_snapshot). */
  marketSnapshot: ["market-snapshot"] as const,
  summary: ["summary"] as const,
  news: (limit: number) => ["news", limit] as const,
  portfolio: ["portfolio"] as const,
  history: (teamId: string) => ["history", teamId] as const,
  submission: (teamId: string, contest: string) => ["submission", teamId, contest] as const,
  /** Modul CTF sisi tim (halaman /ctf). */
  ctf: {
    home: ["ctf", "home"] as const,
    challenge: (id: string) => ["ctf", "challenge", id] as const,
    leaderboard: ["ctf", "leaderboard"] as const,
    /** Layar publik /display/ctf. */
    display: ["ctf", "display"] as const,
  },
  /** Pos judi: papan penjaga dan papan admin. */
  judi: {
    guard: ["judi", "guard"] as const,
    /** Layar publik kartu /display/remember-card (satu pos Remember Card). */
    display: ["judi", "display"] as const,
  },
  /** Pos rally biasa: keadaan ronde untuk penjaga (`pos_round_get`). */
  rally: { guard: ["rally", "guard"] as const },
  /** Riwayat hadiah pos penjaga (`get_post_payout_history`). */
  payoutHistory: ["guard", "payout-history"] as const,
  /** Futsal: pertandingan + klasemen + kartu (satu pengambilan) untuk admin, PIC, dan layar publik. */
  futsal: {
    board: ["futsal", "board"] as const,
    roster: (teamId: string) => ["futsal", "roster", teamId] as const,
  },
  display: {
    leaderboard: ["display", "leaderboard"] as const,
    indexHistory: ["display", "index-history"] as const,
    marketBoard: ["display", "market-board"] as const,
    newsBoard: (limit: number) => ["display", "news-board", limit] as const,
    posts: ["display", "posts"] as const,
  },
  guardPost: (guardId: string) => ["guard", "post", guardId] as const,
  admin: (name: string, ...rest: readonly (string | number | boolean)[]) => ["admin", name, ...rest] as const,
} as const;
