# 22. Classmeet CTF

Modul kompetisi logika 3 jam untuk 11 tim (acuan: "CTF Product Requirements v1.0", 26 Nov 2026). Terpisah dari permainan trading: jam sendiri, skor sendiri (CTF Points), dan **tidak menyentuh saldo Classmeet** (`teams.cash`, `payouts`, `transactions`).

## Akses
- Halaman peserta ada di **`/ctf`**, bukan di bawah `/team`. Menu `/team` tidak berubah, jadi CTF tidak tampil di halaman tim.
- Masuk lewat **scan QR kartu tim** di `/ctf` sendiri (komponen `components/ctf/ctf-scanner.tsx`), tidak lewat `/kiosk`. Mekanismenya sama dengan kiosk: isi QR (`CM1:<username>:<token>`) = akun Supabase tim; `signInWithPassword` di browser menyetel cookie sesi. Bedanya: tanpa `log_kiosk_event`, tanpa mencabut sesi lain saat dibuka, dan mendarat di `/ctf`.
- `/ctf` ada di `PUBLIC_PATHS` (`lib/auth/routes.ts`) supaya pemindai bisa tampil tanpa sesi. Peran diperiksa per halaman (`lib/ctf/session.ts`, `components/ctf/ctf-gate.tsx`); penjaga data sesungguhnya adalah RPC database (`app_role() = 'team'`).
- Keluar (`CtfLogoutButton`) mencabut sesi di perangkat itu saja (`scope: "local"`). `/kiosk` memanggil signOut global, jadi tim yang memakai kiosk mematikan sesi CTF-nya di perangkat lain dan harus scan ulang.
- Admin: satu menu "CTF" di `/admin`, dengan tab Ringkasan, Challenge, Monitor, Hasil (`/admin/ctf/...`).

## Database (`scripts/sql/ctf.sql`, uji: `scripts/sql/test-ctf.sql`)
Idempoten. Semua tabel `ctf_*` memakai RLS tanpa grant ke `anon`/`authenticated`: baca dan tulis hanya lewat RPC `SECURITY DEFINER`.
- `ctf_event` (satu baris): `state` setup|open|paused|finished, `started_at`, `paused_at`, `ended_at`, `total_paused_sec`. Waktu bermain = (sekarang atau `paused_at`) - `started_at` - `total_paused_sec`. Jeda tidak menghitung waktu. Bila waktu habis saat `open`, keadaan efektif menjadi `finished` (submit otomatis tertutup); admin tetap menekan Akhiri.
- `ctf_phases`: nama, urutan, `duration_min`, `hints_free` (bawaan Warm-up 30 gratis, Main 60, Strategy 50, Final 40). Hanya bisa diubah saat `setup`.
- `ctf_challenges` (status draft|published|hidden|archived; `unlock_mode` open|phase), `ctf_challenge_flags` (rahasia, banyak flag = banyak variasi benar), `ctf_hints`, `ctf_hint_unlocks`.
- `ctf_submissions` (semua percobaan), `ctf_solves` (`primary key (team_id, challenge_id)` = satu poin per tim per challenge), `ctf_adjustments`, `ctf_announcements`.

Aturan:
- Jawaban dinormalisasi (`ctf_norm`): spasi dirapikan, huruf kecil, pembungkus `FLAG{...}` opsional. Penilaian hanya di database.
- Poin solve = poin challenge - biaya hint yang dibuka tim untuk challenge itu (min 0), dihitung **sekali** saat solve. Hint di fase `hints_free` berbiaya 0. Hint dibuka berurutan, sekali per hint (membuka lagi tidak menarik biaya).
- Dua anggota submit bersamaan: advisory lock per (tim, challenge) + primary key `ctf_solves`; hanya satu solve dan satu penambahan poin.
- Laju: maksimal 5 percobaan per tim per challenge per 15 detik (`rate_limited`).
- Ranking: skor desc, jumlah solved desc, waktu event skor terakhir asc; bila tetap seri, panitia memutuskan dan mencatat alasannya lewat koreksi skor.
- Mengubah poin/flag challenge terbit setelah kompetisi mulai butuh alasan (`reason_required`); flag dikunci bila sudah ada solve (`challenge_has_solves`). Perubahan poin tidak mengubah poin yang sudah diberikan.
- Semua aksi admin (status, fase, challenge, koreksi skor sebelum/sesudah+alasan, pengumuman, reset) masuk `audit_log` (`ctf_*`, kategori "CTF"). Nilai flag tidak pernah masuk audit.
- `admin_ctf_reset` (latihan) menghapus solve, percobaan, hint dibuka, koreksi, pengumuman dan mengembalikan jam ke setup; ditolak saat `open`. `admin_reset_game` tidak menyentuh CTF.

RPC tim: `ctf_get_state`, `ctf_list_challenges`, `ctf_get_challenge`, `ctf_submit_flag`, `ctf_unlock_hint`, `ctf_leaderboard`, `ctf_list_announcements`.
RPC admin: `admin_ctf_set_state(start|pause|resume|end)`, `admin_ctf_save_phases`, `admin_ctf_save_challenge`, `admin_ctf_set_status`, `admin_ctf_duplicate`, `admin_ctf_test_flag`, `admin_ctf_list_challenges`, `admin_ctf_get_challenge`, `admin_ctf_submissions`, `admin_ctf_results`, `admin_ctf_adjust_score`, `admin_ctf_post_announcement`, `admin_ctf_reset`.
Fungsi internal (tak bisa dipanggil klien): `ctf_norm`, `ctf_clock`, `ctf_phase_rank`, `ctf_unlocked`, `ctf_scoreboard`.

Kode galat baru (juga di `lib/errors.ts`): `ctf_not_started`, `ctf_paused`, `ctf_finished`, `ctf_running`, `ctf_locked`, `challenge_not_found`, `challenge_locked`, `hint_not_found`, `hint_order`, `already_solved`, `reason_required`, `challenge_has_solves`, `hint_in_use`, `no_flag`; `rate_limited` dipakai bersama.

## Aplikasi
- Tim: `app/ctf/{page,leaderboard/page,c/[id]/page}.tsx`, `components/ctf/*`, `app/ctf/actions.ts` (`submitFlag`, `unlockHint`). Polling 6-10 dtk (tabel sensitif tidak masuk publication Realtime). Timer di browser hanya menghitung mundur antar polling dari jam server (`lib/ctf/view.ts` `liveRemaining`).
- Admin: `app/admin/ctf/**`, `components/admin/ctf-*.tsx`, `app/admin/ctf/actions.ts`.
- Lapisan data: `lib/ctf/{view,data,session}.ts`, `lib/schemas/ctf.ts`, kunci `qk.ctf`, kategori audit `ctf`.
- Teks challenge dirender sebagai teks polos; lampiran hanya `/ctf/...` (berkas di `public/ctf/`) atau gambar `https://`.

## Impor challenge dari CSV
Tombol **Impor CSV** di `/admin/ctf/challenges` (`components/admin/ctf-import-dialog.tsx`). Format dan pengurai: `lib/ctf/import.ts`, meniru templat "Bank Soal" (kategori, pertanyaan, A-D, kunci, gambar) ditambah kolom khas CTF. Satu baris = satu challenge; baris pertama = judul kolom (urutan bebas, huruf besar/kecil diabaikan, pemisah koma/titik koma/tab otomatis).

| Kolom | Wajib | Isi |
|---|---|---|
| `judul` | ya | maks 120 huruf; judul yang sudah ada (tanpa membedakan huruf/spasi) dilewati, bukan ditimpa |
| `kategori` | ya | `logic`, `crypto`, `observation`, `algorithm`, `deduction`, `final` atau nama lengkapnya (mis. Logical Reasoning) |
| `kesulitan` | ya | `easy`, `normal`, `medium`, `hard`, `expert`, `final` (juga mudah, sedang, sulit, ahli) |
| `flag` | ya untuk soal isian | jawaban benar; beberapa variasi dipisah `\|` |
| `A`..`D` (sampai `H`), `kunci` | ya untuk pilihan ganda | `kunci` = huruf opsi yang benar (boleh `A\|C`); flag diambil dari teks opsi |
| `tipe` | tidak | `teks`, `angka`, `pilihan ganda`, `urutan`, `sandi` (bawaan: pilihan ganda bila ada opsi, selain itu teks) |
| `poin` | tidak | bawaan menurut kesulitan (100/200/300/500/800/1000) |
| `deskripsi`, `instruksi` | tidak | teks polos, boleh berbaris-baris dalam tanda kutip |
| `hint1`..`hint5`, `biaya1`..`biaya5` | tidak | biaya bawaan 10 x level |
| `fase`, `buka`, `urutan` | tidak | nama fase (sama dengan di Ringkasan); `buka` = `langsung` atau `fase`; urutan bawaan = nomor baris |
| `gambar`, `keterangan_gambar` | tidak | `https://...` atau `/ctf/nama-berkas` |

Alur: pilih berkas atau tempel → **pratinjau** (tidak menyimpan apa pun; galat dan peringatan per baris, judul yang sudah ada ditandai dilewati) → impor. Selama ada galat, tidak ada yang diimpor. Hasilnya **Draft** kecuali dicentang "Terbitkan langsung". Di database, `admin_ctf_import_challenges(p_rows, p_publish)` atomik (satu baris ditolak membatalkan semuanya), memakai `admin_ctf_save_challenge` per baris, maksimal 100 baris, dan mencatat `ctf_challenges_imported` di audit. Tombol **Buka templat Google Sheets** di dialog membuka spreadsheet templat (`TEMPLATE_SHEET_URL` di `lib/ctf/import.ts`, alamat `/copy` supaya Google menawarkan salinan ke Drive pengguna): tab BankSoal (dropdown kategori, kesulitan, tipe, kunci, fase, buka), Panduan, Contoh (4 soal), dan Referensi (sumber dropdown). Spreadsheet harus dibagikan "siapa saja yang memiliki link" (Pelihat) agar semua admin bisa membukanya. Nama fase di tab Referensi harus sama dengan Ringkasan CTF. `templateCsv()` hanya tersisa sebagai fixture tes.

## Default keputusan PRD (bagian 19), semuanya bisa diubah admin
Hint gratis di Warm-up dan berpenalti 10/20/30 di fase lain; challenge terbuka sejak mulai kecuali yang diset "terbuka saat fasenya tiba" (mis. final); tanpa bonus first-solve; saldo Classmeet tidak dipakai; 20 reguler + 1 final dan 30/60/50/40 menit sebagai baseline (konten diisi admin lewat Challenge Builder).

## Belum ada (P2)
Leaderboard publik `/display/ctf`, grid logika dan maze interaktif (tipe `sequence`/`cipher` sementara berupa isian teks), penggunaan saldo, ekspor selain CSV.
