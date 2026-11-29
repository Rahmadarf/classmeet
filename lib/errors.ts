/**
 * Kode error RPC → pesan Indonesia ramah (docs/04-rpc-contracts.md §7).
 * Pesan SQL mentah TIDAK PERNAH ditampilkan ke pengguna.
 */
const MESSAGES: Record<string, string> = {
  forbidden: "Kamu tidak punya akses untuk aksi ini.",
  invalid_input: "Input tidak valid.",
  invalid_argument: "Input tidak valid.",
  market_closed: "Pasar sedang tutup.",
  game_not_active: "Permainan belum dimulai atau sudah selesai.",
  game_finished: "Permainan sudah selesai.",
  asset_not_found: "Aset tidak tersedia.",
  insufficient_cash: "Saldo tidak cukup.",
  insufficient_holdings: "Jumlah aset yang kamu miliki tidak cukup.",
  insufficient_stock: "Stok aset di pasar tidak cukup.",
  hold_cap_exceeded: "Melebihi batas kepemilikan per aset untuk satu tim.",
  request_id_conflict: "Permintaan bentrok, muat ulang halaman.",
  post_closed: "Pos sedang tidak tersedia.",
  not_applicable: "Lomba tidak punya saklar buka/tutup.",
  member_exists: "Anggota dengan nama itu sudah ada di tim ini.",
  member_not_found: "Anggota tidak ditemukan.",
  invalid_amount: "Nominal tidak valid.",
  team_not_found: "Tim tidak ditemukan.",
  team_name_taken: "Nama tim sudah dipakai.",
  news_not_found: "Berita tidak ditemukan.",
  news_wrong_status: "Berita ini tidak bisa diubah pada statusnya sekarang.",
  game_started_locked: "Game sudah dimulai. Harga, daftar aset, dan berita tidak bisa diubah lagi.",
  asset_suspended: "Aset ini sedang disuspensi sementara. Beli dan jual belum bisa dilakukan.",
  bankruptcy_exists: "Aset ini sudah dipasang bangkrut di berita lain.",
  news_invalid_effects: "Efek berita tidak memenuhi aturan.",
  news_pending: "Masih ada berita yang belum selesai berjalan.",
  invalid_state_transition: "Perpindahan status tidak diizinkan.",
  leaderboard_hidden: "Leaderboard belum dibuka.",
  post_not_found: "Pos tidak ditemukan.",
  symbol_taken: "Kode aset sudah dipakai.",
  guard_invalid: "Penjaga tidak valid atau sudah memegang pos lain.",
  game_not_setup: "Hanya bisa dilakukan saat status game Setup (sebelum pasar dibuka).",
  team_has_activity:
    "Tim ini masih punya saldo, aset, atau riwayat (transaksi, hadiah, dividen, analisa). Reset game dulu agar bersih, lalu hapus.",
  post_has_payouts:
    "Pos ini sudah pernah memberi hadiah. Reset game dulu agar riwayat hadiah bersih, lalu hapus.",
  rate_limited: "Terlalu banyak permintaan, tunggu sebentar.",
  feature_disabled: "Analisa Pasar sedang dimatikan panitia.",
  no_live_news: "Belum ada berita yang tayang untuk dianalisa.",
  window_closed: "Waktu membeli analisa untuk berita ini sudah habis.",
  analysis_unavailable: "Laporan analisa untuk berita ini belum tersedia.",
  submission_closed: "Pengumpulan lomba ini sedang ditutup panitia.",
  invalid_title: "Judul 2–100 huruf.",
  invalid_description: "Deskripsi 10–1000 huruf.",
  invalid_link:
    "Link harus diawali https:// dan berasal dari Google AI Studio (aistudio.google.com atau ai.studio).",
  // CTF (scripts/sql/ctf.sql). `rate_limited` dipakai bersama di atas.
  ctf_not_started: "Kompetisi CTF belum dimulai.",
  ctf_paused: "Kompetisi sedang dijeda. Tunggu panitia melanjutkan.",
  ctf_finished: "Kompetisi CTF sudah selesai.",
  ctf_running: "Tidak bisa dilakukan saat kompetisi sedang berlangsung.",
  ctf_locked: "Pengaturan ini hanya bisa diubah sebelum kompetisi dimulai.",
  challenge_not_found: "Challenge tidak ditemukan.",
  challenge_locked: "Challenge ini belum dibuka.",
  hint_not_found: "Hint tidak ditemukan.",
  hint_order: "Buka hint sebelumnya lebih dulu.",
  already_solved: "Challenge ini sudah kalian selesaikan.",
  reason_required: "Isi alasan perubahan (minimal 3 karakter).",
  challenge_has_solves: "Flag tidak bisa diubah karena sudah ada tim yang menyelesaikan challenge ini.",
  hint_in_use: "Hint ini sudah dibuka tim, jadi tidak bisa dihapus.",
  no_flag: "Tambahkan minimal satu flag sebelum challenge diterbitkan.",
};

export const GENERIC_ERROR = "Terjadi kesalahan, coba lagi.";

/** Error jaringan/transport: boleh diulang dengan `request_id` yang SAMA. */
export function isNetworkError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { message?: string; name?: string; code?: string };
  const text = `${e.name ?? ""} ${e.message ?? ""}`.toLowerCase();
  return (
    text.includes("fetch failed") ||
    text.includes("failed to fetch") ||
    text.includes("retryablefetch") ||
    text.includes("networkerror") ||
    text.includes("network request failed") ||
    text.includes("timeout") ||
    text.includes("econnreset")
  );
}

/** Ambil kode (mis. `insufficient_cash`) dari error PostgREST dan petakan ke pesan ramah. */
export function mapRpcError(error: unknown): { code: string | null; message: string; retryable: boolean } {
  if (isNetworkError(error)) {
    return { code: null, message: "Koneksi bermasalah. Coba lagi.", retryable: true };
  }
  const raw =
    error && typeof error === "object" && "message" in error
      ? String((error as { message?: unknown }).message ?? "").trim()
      : "";
  const code = raw in MESSAGES ? raw : null;
  if (code) return { code, message: MESSAGES[code], retryable: false };
  // Error tak terduga: dicatat di log server oleh pemanggil; pengguna hanya melihat pesan umum.
  return { code: null, message: GENERIC_ERROR, retryable: false };
}
