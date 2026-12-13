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
  not_applicable: "Aksi ini tidak berlaku untuk jenis pos ini.",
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
  invalid_description: "Deskripsi 10–5000 huruf.",
  invalid_link: "Isi minimal satu link (maksimal 2000 karakter).",
  // CTF (scripts/sql/ctf.sql). `rate_limited` dipakai bersama di atas.
  ctf_cooldown: "Terlalu banyak tebakan salah di soal ini. Tunggu 1 menit, lalu pikirkan lagi jawabannya.",
  ctf_not_started: "Kompetisi CTF belum dimulai.",
  ctf_paused: "Kompetisi sedang dijeda. Tunggu panitia melanjutkan.",
  ctf_finished: "Kompetisi CTF sudah selesai.",
  ctf_running: "Tidak bisa dilakukan saat kompetisi sedang berlangsung.",
  ctf_locked: "Pengaturan ini hanya bisa diubah sebelum kompetisi dimulai.",
  event_not_found: "Kejadian tidak ditemukan, atau sudah dibatalkan.",
  phase_not_ahead: "Fase ini sedang berjalan atau sudah lewat. Jam tidak bisa dimundurkan.",
  challenge_not_found: "Challenge tidak ditemukan.",
  challenge_locked: "Challenge ini belum dibuka.",
  hint_not_found: "Hint tidak ditemukan.",
  hint_order: "Buka hint sebelumnya lebih dulu.",
  already_solved: "Challenge ini sudah kalian selesaikan.",
  reason_required: "Isi alasan perubahan (minimal 3 karakter).",
  challenge_has_solves: "Flag tidak bisa diubah karena sudah ada tim yang menyelesaikan challenge ini.",
  hint_in_use: "Hint ini sudah dibuka tim, jadi tidak bisa dihapus.",
  no_flag: "Tambahkan minimal satu flag sebelum challenge diterbitkan.",
  challenge_in_use:
    "Challenge ini sudah dikerjakan tim (ada solve, percobaan, hint dibuka, atau perintah terminal), jadi tidak bisa dihapus. Arsipkan saja.",
  requires_cycle:
    "Prasyarat saling bergantung (berputar). Pilih prasyarat yang tidak bergantung pada challenge ini.",
  // Remember Card (scripts/sql/judi.sql). `insufficient_cash`, `invalid_amount`, `team_not_found`, `game_not_active` dipakai bersama.
  not_judi_post: "Pos ini bukan pos Remember Card.",
  round_not_found: "Ronde tidak ditemukan. Muat ulang halaman.",
  round_not_lobby: "Ronde sudah dimulai atau selesai, jadi daftar peserta tidak bisa diubah.",
  round_not_running: "Ronde belum berjalan atau sudah selesai.",
  round_empty: "Belum ada tim yang ikut. Tambahkan minimal satu tim.",
  team_in_round: "Tim ini masih ikut ronde yang belum selesai (di pos ini atau pos lain).",
  bid_out_of_range: "Bid di luar batas minimal/maksimal pos ini.",
  entry_not_found: "Tim ini tidak ikut ronde tersebut.",
  correct_below_zero: "Jumlah benar tidak bisa kurang dari 0.",
  config_invalid:
    "Aturan tidak valid: target × kenaikan per benar maksimal 100%, batas atas minimal 100%, bid maksimal tidak boleh di bawah minimal, durasi 10 sampai 3600 detik, dan target mode kartu maksimal 26.",
  // Remember Card: tebak kartu dan pencairan (scripts/sql/judi-cards.sql).
  round_full: "Pos penuh: kuota tim untuk ronde ini sudah tercapai.",
  memorize_required: "Jalankan Waktu Mengingat dulu sebelum memulai.",
  memorizing: "Waktu Mengingat masih berjalan. Tunggu sampai kartu menutup.",
  memorize_used: "Waktu Mengingat sudah dipakai untuk susunan ini. Acak ulang untuk mengulang.",
  remember_card_busy:
    "Pos Remember Card masih punya ronde yang belum selesai atau hasil yang belum diambil. Selesaikan dan cairkan dulu.",
  not_your_turn: "Bukan giliran tim ini. Giliran sudah pindah; muat ulang bila tampilannya belum berubah.",
  first_team_required: "Pilih tim yang menebak pertama (pemenang suit) sebelum memulai.",
  cards_not_shuffled: "Kartu belum diacak. Tekan Acak dulu.",
  cards_open: "Kartu masih terbuka. Tutup kartu sebelum memulai.",
  card_taken: "Salah satu kartu itu sudah terpasang. Pilih kartu lain.",
  same_card: "Pilih dua kartu yang berbeda.",
  round_time_up: "Waktu ronde sudah habis. Tebakan tidak bisa dikirim lagi.",
  nothing_to_undo: "Belum ada yang bisa diurungkan.",
  nothing_to_claim: "Tidak ada hasil yang bisa diambil tim ini di pos ini.",
  gamble_unclaimed:
    "Masih ada hasil Remember Card yang belum diambil tim. Minta tim memindai kartunya, atau cairkan paksa dari halaman Remember Card, lalu selesaikan game.",
  // Ronde pos rally (scripts/sql/pos-rounds.sql). `round_full`, `round_not_lobby`, `round_not_running`, `team_in_round`, `nothing_to_undo`, `game_not_setup` dipakai bersama.
  post_not_configured: "Pos ini belum punya aturan (kuota tim, batas waktu, hadiah). Minta admin mengaturnya di /admin/posts.",
  round_not_full: "Slot belum penuh. Mulai hanya bisa setelah kuota tim terpenuhi.",
  round_running: "Ronde sudah berjalan. Tunggu sampai selesai.",
  no_round: "Belum ada ronde di pos ini.",
  not_in_round: "Tim ini tidak ada di ronde pos ini.",
  same_post_again: "Tim ini baru saja bermain di pos ini. Pindah ke pos lain dulu sebelum kembali.",
  time_not_up: "Waktu belum habis.",
  winners_complete: "Semua juara sudah ditetapkan.",
  winners_incomplete: "Juara belum lengkap. Tetapkan semua juara dulu.",
  winners_locked: "Juara tidak bisa diurungkan karena sudah ada tim yang menerima hadiah.",
  not_a_winner: "Tim ini bukan juara di ronde ini.",
  already_claimed: "Tim ini sudah menerima hadiahnya.",
  no_timer: "Pos ini tanpa timer, jadi tidak ada waktu yang bisa diakhiri. Ketuk juara sesuai urutan finis.",
  prizes_exceed_teams: "Jumlah juara tidak boleh melebihi kuota tim.",
  pos_round_unfinished:
    "Masih ada ronde pos yang berjalan atau juara yang belum menerima hadiah. Minta guard menutup ronde, atau batalkan dari /admin/posts, lalu selesaikan game.",
  // Futsal (scripts/sql/futsal.sql). `member_not_found` dan `team_not_found` dipakai bersama di atas.
  match_not_found: "Pertandingan tidak ditemukan. Muat ulang halaman.",
  match_not_scheduled: "Pertandingan ini sudah dimulai atau selesai.",
  match_not_live: "Pertandingan ini belum berjalan atau sudah selesai.",
  match_not_finished: "Pertandingan ini belum selesai.",
  result_mismatch: "Hasil tidak cocok dengan skor. Cek lagi skor atau pilihan menang/seri/kalah.",
  goals_below_zero: "Gol tidak bisa kurang dari 0.",
  member_not_in_match: "Pemain ini bukan anggota salah satu tim di pertandingan ini.",
  member_sent_off: "Pemain ini sudah terkena kartu merah di pertandingan ini, jadi tidak bisa dikartu lagi.",
  card_not_found: "Kartu tidak ditemukan. Muat ulang halaman.",
  // Futsal fase grup (scripts/sql/futsal-groups.sql).
  group_conflict: "Salah satu tim sudah ada di grup lain. Satu tim hanya boleh di satu grup.",
  wo_mismatch: "Tim yang WO harus tim yang kalah menurut skor (juknis: skor 0–3 untuk tim WO). Cek skor atau pilihan WO.",
  invalid_phase: "Tahap pertandingan tidak dikenal (grup, semifinal, juara 3, atau final).",
  member_suspended: "Pemain ini skorsing (kena kartu merah di pertandingan sebelumnya) dan tidak boleh main di pertandingan ini. Pilih pemain lain.",
  group_not_finished: "Fase grup belum selesai. Selesaikan semua pertandingan grup dulu.",
  group_not_ready: "Butuh dua grup (A dan B), masing-masing minimal 2 tim. Impor jadwal fase grup dulu.",
  tie_unresolved: "Ada tim yang sama persis di peringkat 1–2 atau 2–3 (poin, selisih gol, kartu). Isi urutan lempar koin dulu di kartu Lempar koin.",
  knockout_exists: "Semifinal dan final sudah dibuat.",
  semifinal_not_finished: "Kedua semifinal harus selesai dulu sebelum final dan juara 3 dibuat.",
  knockout_draw: "Babak gugur harus ada pemenang. Tambahkan gol adu penalti ke skor (mis. 3–2), lalu Selesai.",
  remove_red_first: "Kuning ini sudah menjadi dasar kartu merah (kuning kedua). Hapus kartu merahnya dulu.",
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
