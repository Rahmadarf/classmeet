# 25. Ronde pos rally: slot, Mulai, timer, juara, hadiah lewat scan ulang

Sejak 3 Des pos rally biasa berjalan dalam **ronde**, bukan lagi saklar Tersedia/Tidak tersedia manual plus nominal hadiah yang diketik penjaga.
Pos Remember Card ([`23-pos-judi.md`](23-pos-judi.md)) dan lomba PIC tidak berubah. SQL: `scripts/sql/pos-rounds.sql` (tes: `test-pos-rounds.sql`).

## 1. Alur satu ronde

| Fase | Yang terjadi | Siapa |
|---|---|---|
| Lobi | Tim membawa kartu QR; penjaga memindainya (`pos_round_join`) dan tim memegang satu slot. Slot kosong lagi bila penjaga mengeluarkan tim (`pos_round_leave`). | Penjaga |
| Penuh | Kuota (`posts.max_teams`) terpenuhi: pos otomatis **Tidak tersedia**, scanner nonaktif. Permainan **belum** mulai. | Otomatis |
| Mulai | Penjaga menekan **Mulai** (`pos_round_start`); hanya bisa bila slot penuh (`round_not_full`). `ends_at = now() + posts.duration_sec`. | Penjaga |
| Berjalan | Hitung mundur dari jam database (tanpa tugas terjadwal). "Akhiri lebih awal" (`pos_round_end_early`) menetapkan `ends_at = now()`. **Pos tanpa timer** (cepat-cepatan): tidak ada hitung mundur dan tidak ada "akhiri lebih awal" (`no_timer`); penjaga langsung mengetuk juara sesuai urutan finis. | Penjaga |
| Waktu habis (tanpa timer: sejak Mulai) | Penjaga mengetuk tim juara berurutan mulai Juara 1 (`pos_round_pick_winner`); bisa diurungkan (`pos_round_undo_winner`) selama belum ada klaim. Jumlah juara = jumlah hadiah pos (1-4). | Penjaga |
| Klaim | Tiap tim juara memindai ulang kartunya (`pos_round_claim`): hadiah masuk saldo dan tercatat di `payouts` (note `Juara N`). Klaim terakhir menutup ronde. | Tim + penjaga |
| Selesai | Ronde `done`, pos otomatis **Tersedia** lagi untuk gelombang berikutnya. Penjaga juga bisa **Tutup ronde** (`pos_round_close`; pos bertimer: sesudah waktu habis, tanpa timer: kapan saja); hadiah yang belum diambil hangus dan dicatat di audit. | Penjaga |

Aturan **pindah pos**: tim tidak boleh bermain di pos yang sama dua kali berturut-turut (`same_post_again`); harus bermain di pos lain dulu. Riwayat dihitung dari ronde yang
tidak dibatalkan; tim yang dikeluarkan dari lobi tidak dihitung. Satu tim hanya boleh aktif di satu ronde pada satu waktu (`team_in_round`, juga terhadap lobi Remember Card).

## 2. Konfigurasi (admin, `/admin/posts`)

Dialog **Tambah/Ubah** pos rally punya bagian *Aturan permainan*: kuota tim (1-50), batas waktu **opsional** (1-120 menit; disimpan sebagai detik; kotak "Pakai batas waktu" mati = pos tanpa timer, `duration_sec` null), dan hadiah per juara (Juara 1..n, maks. 4,
tidak boleh melebihi kuota). Disimpan di kolom `posts.max_teams`, `duration_sec`, `prize_amounts` lewat `admin_upsert_post` (pos baru) dan `admin_set_post_rules` (ubah).

- Perubahan **hanya saat game `setup`** (`game_not_setup` selain itu). Pengecualian: pos yang belum pernah dikonfigurasi boleh diatur di status mana pun (mis. pos baru dibuat sesudah game mulai).
- Nama game, lokasi, dan nama penjaga tetap bisa diubah di semua status game.
- Pos tanpa timer tetap dianggap lengkap (kuota + hadiah cukup). Pos yang belum punya kuota dan hadiah tidak bisa dibuka (`post_not_configured`), dan papan admin menandainya **Belum diatur**.
- Ronde disalin (snapshot) dari aturan pos saat dibuat, jadi perubahan aturan tidak mengubah ronde yang berjalan.

## 3. Ketersediaan otomatis

`rally_sync_open()` (trigger pada `pos_rounds`, `pos_round_teams`, `game_settings`, dan kolom aturan di `posts`) menulis `posts.is_open`:
Tersedia bila game `open`/`paused`, aturan lengkap, dan (tidak ada ronde aktif, atau ronde lobi yang belum penuh). `guard_set_post_open` dan `admin_set_post_open`
kini selalu menolak dengan `not_applicable`; `award_payout` menolak pos rally (hadiah rally hanya lewat klaim ronde). Perubahan ronde mengirim sinyal realtime `posts`
(tanpa mengubah protokol WebSocket), jadi layar `/display/posts` dan papan admin ikut menyegarkan.

## 4. Tabel dan RPC

- `pos_rounds`: `status` `lobby | running | done | cancelled`, snapshot kuota/waktu/hadiah, `started_at`, `ends_at`. Satu ronde aktif per pos (indeks unik parsial).
- `pos_round_teams`: peserta (`place`, `claimed_at`, `payout_id`, `active`). Satu tim aktif per waktu (indeks unik parsial). Tabel tertutup untuk klien (RLS + tanpa hak); akses hanya lewat RPC.
- Penjaga: `pos_round_get`, `pos_round_join(qr)`, `pos_round_leave(team)`, `pos_round_cancel`, `pos_round_start`, `pos_round_end_early`, `pos_round_pick_winner(team)`,
  `pos_round_undo_winner`, `pos_round_claim(qr)`, `pos_round_close`. Semua mengembalikan keadaan pos terkini (`state`).
- Admin: `admin_set_post_rules`, `admin_pos_round_cancel(post)` (ronde macet), `admin_pos_round_list`.
- `admin_set_game_state('finished')` ditolak (`pos_round_unfinished`) selama ada ronde `running`; ronde lobi otomatis dibatalkan. `admin_reset_game` mengosongkan ronde dan peserta (aturan pos tetap).

## 5. Aplikasi

- Penjaga: `/guard/scan` memakai `components/guard/pos-board.tsx` (fase diturunkan oleh `lib/rally/round.ts` `derivePhase`; aksi di `app/guard/pos-actions.ts`). PIC lomba tetap memakai `scan-board.tsx` (nominal manual + PIN).
- Admin: `components/admin/posts-board.tsx` (kolom Aturan, status ronde, tombol batalkan ronde), `post-rules-fields.tsx` (form), `lib/admin/post-rules.ts` (parsing/ringkasan, teruji).
- Data: `lib/rally/data.ts` (`fetchRallyState`, `fetchAdminRounds`).
- Riwayat saldo (8 Des): menu **Riwayat** di laci penjaga menuju `/guard/riwayat` (`components/guard/riwayat-board.tsx`, `lib/guard/payout-history.ts`). Daftar hadiah yang sudah dikreditkan posnya ke tiap tim (tim, jumlah, waktu WIB, keterangan "Juara N"), terbaru dulu dan dikelompokkan per hari, plus total keseluruhan dan total per tim. Sumber: RPC `get_post_payout_history` (`scripts/sql/pos-payout-history.sql`, tes `test-pos-payout-history.sql`), hanya hadiah pos milik penjaga. PIC lomba memakai halaman yang sama di `/pic/riwayat`. Diperbarui lewat event WebSocket `payouts` (pemberitahuan) dengan polling 10 dtk sebagai cadangan.

## 6. Menguji

```bash
docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/pos-rounds.sql
docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-pos-rounds.sql
docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/pos-payout-history.sql
docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-pos-payout-history.sql
npm run typecheck && npm run lint && npm test
```

Urutan muat SQL: `pic-lomba.sql`, `judi.sql`, `trading-shop.sql`, `judi-cards.sql`, `edit-team-post.sql`, `payout-allow-unavailable-post.sql`, `pos-rounds.sql`, lalu `game-reset.sql`
(`pos-rounds.sql` menimpa `admin_upsert_post`, `admin_set_game_state`, `award_payout`, `guard_set_post_open`, `admin_set_post_open`; `game-reset.sql` memuat tabel barunya).
`now()` konstan di dalam satu transaksi, jadi tes mensimulasikan waktu habis dengan menggeser `ends_at` ke masa lalu.

## 7. Alarm waktu habis (push + dering)

Guard memegang HP dan tidak selalu menatapnya, jadi saat timer ronde habis HP berbunyi. SQL: `scripts/sql/pos-alarm.sql` (tes: `test-pos-alarm.sql`); dimuat SESUDAH `pos-rounds.sql`.

**Alur.** Guard menekan **Aktifkan alarm** sekali (kontrol kecil di bawah judul pos; izin notifikasi wajib lewat ketukan). HP terdaftar di `push_subscriptions` (maks. 5 per akun). Penjadwal
`server/push-scheduler.ts` (jalan di proses `server/index.ts`) memanggil `pos_alarm_due()` tiap 5 detik. Database yang menentukan dan menandai terkirim (`for update skip locked`), jadi dua proses tidak
mengirim ganda dan keterlambatan maksimal sekitar 5 detik, juga sesudah server restart.

| Alarm | Kapan | Isi |
|---|---|---|
| `prewarn` | Sekali, 60 dtk sebelum habis, hanya ronde berdurasi >= 3 menit | "Sisa 1 menit · Pos N" |
| `end` | Saat waktu habis; diulang tiap 30 dtk, maksimal 10 kali | "Waktu habis · Pos N" |

Push berhenti bila guard merespons: menetapkan juara pertama (ada `place`), `pos_round_ack_alarm()` (halaman disentuh atau dibuka lagi sesudah waktu habis, atau notifikasi diketuk), atau ronde berakhir
(selesai, ditutup, dibatalkan). Ack hanya berlaku sesudah waktu habis. Pos tanpa timer tidak pernah beralarm. Isi push tanpa data pribadi (label pos dan jenis alarm).

**Di halaman** (`lib/guard/use-round-alarm.ts`, tanpa tampilan tambahan): bila waktu habis terjadi selagi halaman terlihat, nada dua-nada berulang + getar sampai guard menyentuh layar di mana saja, menetapkan
juara pertama, atau 60 dtk berlalu. Bunyi pendek di sisa 1 menit. **Wake Lock** menjaga layar menyala selama ronde berjalan dan sampai juara pertama ditetapkan. Audio dibuka oleh sentuhan pertama di halaman
(guard menekan Mulai sebelum waktu habis). Service worker (`public/sw.js`) melewati notifikasi bila halaman guard terlihat (kecuali iOS, yang mewajibkan setiap push menampilkan notifikasi).

**Pemasangan.**
- Kunci VAPID: `npx web-push generate-vapid-keys`, isi `VAPID_PUBLIC_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (sama dengan publik), dan `VAPID_PRIVATE_KEY` di `.env.local` serta env deploy (kunci privat rahasia).
  `VAPID_SUBJECT` opsional (`mailto:` atau `https://`); bila kosong dipakai `https://<host pertama CLASSMEET_PUBLIC_HOSTS>`. Subjek dikirim ke layanan push, jangan pakai email pribadi.
- Mulai ulang server (`npm run dev` / `npm start`) agar penjadwal dan variabel `NEXT_PUBLIC_*` terbaca. Tanpa kunci VAPID penjadwal mati (log `[push] alarm push nonaktif`) dan aplikasi tetap jalan.
- Situs harus lewat HTTPS (service worker dan push tidak jalan di HTTP, kecuali localhost).
- **iPhone**: push hanya untuk situs yang ditambahkan ke Layar Utama (iOS 16.4+). `app/manifest.ts` dan ikon di `public/icons/` menyiapkan itu; papan guard menampilkan petunjuknya.

**Daftar cek guard**: izinkan notifikasi; matikan penghemat baterai untuk Chrome/Safari; volume tidak nol dan HP tidak mode senyap/DND; jangan tutup paksa aplikasi; tekan Tes sebelum acara.
**Batasan**: nada push = nada notifikasi bawaan HP (tidak bisa dering panjang kustom saat aplikasi tertutup); HP mati atau tanpa sinyal tidak menerima apa pun; push bisa tertunda bila HP dalam mode hemat daya ketat.
Penyerahan push ke HP sungguhan tidak bisa diuji otomatis: uji manual di Android (layar terkunci) dan iPhone (PWA terpasang) dengan tombol **Tes**.
