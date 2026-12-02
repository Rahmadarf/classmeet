# 23. Remember Card (dulu "Pos Judi": taruhan saldo tim)

Minigame di sebuah pos tempat tim **menaruh bid dari saldonya** (`teams.cash`). Jawaban benar dicatat **penjaga pos**. Di akhir ronde tiap tim mendapat kembali sebagian bid; persentasenya naik **per jawaban benar**, bid kembali utuh tepat di **target benar**, dan di atas target hasilnya lebih dari 100%. Modul ini memakai saldo yang sama dengan hadiah pos dan trading (satu saldo).

Skrip: `scripts/sql/judi.sql` (uji: `scripts/sql/test-judi.sql`) dan tambahannya `scripts/sql/judi-cards.sql` (minigame **tebak kartu** dan **pencairan lewat scan ulang**; uji: `scripts/sql/test-judi-cards.sql`). Urutan muat: `pic-lomba.sql` → `judi.sql` → `trading-shop.sql` → `judi-cards.sql` → `game-reset.sql` (reset ikut mengosongkan semua tabel `gamble_*`; muat ulang bila sebelumnya belum memuatnya). `judi-cards.sql` menimpa `admin_set_game_state` (salinan versi `trading-shop.sql`, yang terbaru, + pemblokiran finish) dan `admin_gamble_save_config` (dua argumen baru opsional), jadi muat ulang `judi-cards.sql` bila salah satunya ditimpa lagi oleh skrip lain.

> **Dua perubahan besar (2 Des).** (1) Ronde punya **mode**: `cards` (tebak pasangan kartu; poin naik otomatis) atau `manual` (penjaga menekan +/−, perilaku lama sebagai cadangan). (2) **Selesai tidak lagi mengkredit saldo**: hasil hanya ditetapkan; saldo masuk saat tim **memindai kartunya lagi** (§ Pencairan). Bagian "Alur di lapangan" di bawah adalah alur mode manual; alur mode kartu dan pencairan ada di §§ Mode kartu dan Pencairan.

> **Pembaruan: Remember Card (2 Des).** Nama tampilan "Pos Judi/Taruhan" kini **Remember Card** (rute `/guard/remember-card`, `/display/remember-card`, `/admin/remember-card`; alamat lama `…/judi` dialihkan lewat `next.config.ts`). Nama internal (`gamble_*`, `lib/judi`, `Judi*`, kode galat `not_judi_post`) sengaja tidak diganti. Perubahan model:
> 1. **Satu pos rally terpilih, bukan jenis pos.** `posts.kind` kembali `rally`/`lomba` saja; pos judi lama otomatis dimigrasi menjadi `rally`. Admin menunjuk pos mana yang jadi pos Remember Card di `/admin/remember-card` (`admin_set_remember_card_post`, kolom `posts.is_remember_card`, indeks unik parsial = **maksimal satu**; ditolak `remember_card_busy` selama pos terpilih masih punya ronde belum selesai atau hasil belum diambil). Penjaga pos lain yang membuka `/guard/remember-card` dialihkan ke `/guard/scan`; penjaga pos terpilih yang membuka `/guard/scan` dialihkan ke halaman Remember Card.
> 2. **Ketersediaan pos otomatis.** Pos terpilih tidak punya saklar: `is_open` dihitung `remember_card_sync_open()` lewat trigger pada `gamble_rounds`, `gamble_entries`, `game_settings`. Tersedia bila game `open/paused` dan (tidak ada ronde atau ronde lobi dengan peserta < **maks. pemain**); Tidak tersedia bila penuh atau ronde sudah dimulai. Saklar manual penjaga/admin untuk pos ini ditolak `not_applicable`. **Maks. pemain** (`gamble_config.max_players`, 1..52, bawaan 4) diatur di `/admin/remember-card`, disalin ke ronde, ditegakkan di `gamble_join` (`round_full`).
> 3. **Waktu Mengingat** menggantikan Buka/Tutup kartu. `gamble_config.memorize_sec` (5..600, bawaan 30; admin). Penjaga menekan **Mulai Waktu Mengingat** (`gamble_start_memorize`): semua kartu terbuka sampai `memorize_ends_at`, lalu menutup otomatis (diturunkan dari waktu server, tanpa cron; layar menutup kartu tepat waktu di klien). **Wajib sekali per kocokan**: **Mulai** ronde ditolak `memorize_required` (belum dijalankan) atau `memorizing` (masih berjalan); tombol hanya sekali (`memorize_used`); **Acak ulang** mengosongkannya lagi. `gamble_set_cards_open` dihapus. Layar menampilkan jam mundur kecil bawah tengah selama fase ini.
> Urutan muat tetap `judi.sql → trading-shop.sql → judi-cards.sql → game-reset.sql`; pada database yang sudah ada cukup muat ulang `judi-cards.sql` (migrasi otomatis, lalu bangun ulang aplikasi dan muat ulang tab yang terbuka). Bagian di bawah masih memakai istilah lama; yang bertentangan dengan pembaruan ini (jenis pos `judi`, Buka/Tutup kartu, saklar pos) sudah digantikan oleh ketiga poin di atas.

## Aturan hasil

Parameter (admin, halaman **Pos Judi**): `target_benar`, `step_bps` (kenaikan per benar; 1000 = 10%), `max_bps` (batas atas), `min_bid`, `max_bid`.

```
base_bps   = 10000 - target_benar * step_bps        persen yang kembali dengan 0 benar (target*step <= 10000)
pct_bps(c) = min(max_bps, base_bps + c * step_bps)
payout     = floor(bid * pct_bps(c) / 10000)
```

Contoh target 5, naik 10%/benar, batas atas 300%: 0 benar kembali 50%, 3 benar 80%, **5 benar 100%** (bid Rp 100.000 kembali Rp 100.000), 6 benar 110%, 8 benar 130%. Tim yang tidak menjawab benar sama sekali tetap mendapat sebagian bid (sisa dari `base_bps`); rugi hanya sebesar selisihnya.

Aturan **disalin ke ronde saat ronde dibuat**, jadi mengubah konfigurasi tidak memengaruhi ronde yang berjalan atau yang sudah selesai.

## Alur di lapangan (`/guard/remember-card`)

Tim tidak membawa ponsel; semua aksi dilakukan penjaga pos berjenis `judi`.

1. **Lobi.** Penjaga memindai kartu tim, saldo tampil besar agar tim melihatnya dan menentukan bid. Penjaga mengetik bid (dalam `min_bid`..`max_bid`, tidak melebihi saldo) lalu **Ikutkan**: bid **langsung memotong saldo**. Tim yang salah masuk bisa **Keluarkan** (bid kembali penuh) selama ronde belum dimulai.
2. **Mulai.** Mengunci daftar peserta (jumlah tim per ronde tidak tentu, jadi penjaga sendiri yang menutup lobi). Tim baru tidak bisa masuk lagi.
3. **Berjalan.** Setiap tim punya tombol `+` dan `−` jawaban benar (kurang untuk koreksi salah pencet; tidak bisa di bawah 0). Tampil persen dan jumlah yang akan kembali saat ini, serta sisa benar menuju balik modal. Tombol dikirim berurutan dan tahan koneksi putus (id permintaan yang sama dikirim ulang, tidak menggandakan).
4. **Selesai.** Dialog menampilkan pratinjau hasil per tim; sesudah dikonfirmasi hasil tiap tim **ditetapkan** menurut rumus dan ronde ditutup. **Saldo belum berubah**: tiap tim memindai kartunya lagi untuk menerima (§ Pencairan). Ringkasan hasil tampil dengan status "Menunggu scan" per tim, lalu **Ronde baru**.

Satu ronde belum selesai per pos, dan satu tim hanya punya **satu bid aktif** di seluruh sistem (tidak bisa ikut dua pos sekaligus).

## Database

Tabel (RLS aktif, **tanpa grant** ke `anon`/`authenticated`, tidak ada di publikasi Realtime; semua lewat RPC `security definer`):
- `gamble_config`: satu baris aturan terkini.
- `gamble_rounds`: `status` `lobby|running|settled|void`, salinan aturan, `post_id`, `guard_id`, `note` (alasan batal). Indeks unik parsial: satu ronde belum selesai per pos.
- `gamble_entries`: bid satu tim di satu ronde (`active|settled|void`), `correct_count`, `payout`. Indeks unik parsial: satu entri `active` per tim.
- `gamble_events`: jejak append-only (`join|leave|correct_inc|correct_dec|settle|void`) dengan `delta_cash` dan `request_id` unik. Jumlah `delta_cash` satu ronde selalu sama dengan perubahan saldo bersih tim di ronde itu.

Fungsi internal (tidak diberikan ke klien): `gamble_pct_bps`, `gamble_config_json`, `gamble_round_json`, `gamble_my_post`, `gamble_settle_internal`.

RPC:
- Penjaga pos judi: `gamble_get_round`, `gamble_join(request_id, team_id, amount)`, `gamble_leave(request_id, team_id)`, `gamble_start(round_id)`, `gamble_adjust(request_id, round_id, team_id, ±1)`, `gamble_settle(round_id)`. Pemindaian tim memakai `resolve_team_qr`. Mulai dan Selesai idempoten menurut id ronde; join, keluar, dan adjust idempoten menurut `request_id`.
- Admin: `admin_gamble_get`, `admin_gamble_save_config`, `admin_gamble_void_round(round_id, reason)` (kembalikan semua bid, alasan wajib), `admin_gamble_settle_round(round_id)` (selesaikan paksa, boleh di status game apa pun).
- `posts.kind` bertambah `judi` (pemegang tetap role `guard`); `admin_upsert_post` menerimanya dan menolak mengubah jenis pos yang sudah punya ronde.

Aturan penting:
- Bid dan Selesai hanya di status game `open` atau `paused` (`game_not_active` selain itu); status buka/tutup pos (`is_open`) tidak menolak taruhan (sama dengan hadiah pos).
- Urutan kunci: kunci advisory pos (`gamble:<post_id>`), lalu baris tim berurutan menurut id. Tidak ada kunci pasar (`ob_lock`) karena aset tidak disentuh.
- Audit: `gamble_config_saved`, `gamble_round_started`, `gamble_round_settled` (total bid dan kembali), `gamble_round_voided` (alasan). Kategori **Pos Judi** di halaman Audit.
- `admin_reset_game` mengosongkan ketiga tabel ronde dan saldo kembali Rp 0 seperti biasa. Karena `gamble_*` punya kunci asing ke `teams` dan `posts`, hapus tim/pos yang pernah ikut taruhan ditolak database; reset game dulu (hapus tim dan pos hanya boleh saat Setup, dan reset mengosongkan riwayatnya).

Kode galat baru (di `lib/errors.ts`, `docs/04` §7): `not_judi_post`, `round_not_found`, `round_not_lobby`, `round_not_running`, `round_empty`, `team_in_round`, `bid_out_of_range`, `entry_not_found`, `correct_below_zero`, `config_invalid`. Dipakai ulang: `forbidden`, `invalid_input`, `team_not_found`, `game_not_active`, `insufficient_cash`, `invalid_amount`, `request_id_conflict`.

## Aplikasi

- Penjaga: `app/guard/judi/{page,actions}.ts(x)`, `components/guard/judi-board.tsx`, `components/guard/judi-bid-sheet.tsx`. `/guard/scan` mengalihkan penjaga pos judi ke `/guard/remember-card`; menu penjaga memakai tautan "Taruhan".
- Admin: `/admin/remember-card` (`components/admin/remember-card-admin.tsx`, `app/admin/remember-card/*`): form aturan dengan pratinjau persen, ringkasan (ronde selesai, total bid, dikembalikan, bid tertahan), daftar pos judi, riwayat ronde dengan peserta, **Selesaikan paksa** dan **Batalkan**. Pos judi dibuat di `/admin/posts` (jenis **Pos judi**: akun `guardN`, nama "Pos N · ...").
- Data dan logika murni: `lib/judi/{view,data}.ts` (rumus dicerminkan di `view.ts` untuk pratinjau; database tetap satu-satunya penghitung uang), `lib/schemas/judi.ts`, kunci `qk.judi.guard` dan `qk.admin("judi")`. Polling 5–6 detik (tanpa Realtime).

## Keputusan dan batasan

- Tanpa PIN penjaga di halaman ini (hadiah pos memakai PIN sebagai pengaman salah-kirim); konfirmasi dialog ada di Mulai dan Selesai. Bisa ditambahkan bila panitia mau.
- Uang bid yang dipotong dan hasil yang dikreditkan **tidak** ditulis ke `payouts`, jadi tidak muncul di papan Hadiah admin atau riwayat tim; jejaknya ada di `gamble_events` dan halaman Pos Judi. Menampilkannya di riwayat tim adalah tindak lanjut.
- Layar publik untuk ronde kartu: `/display/remember-card` (§ Mode kartu).
- Bila ronde menggantung saat game ditutup (penjaga lupa Selesai), admin menyelesaikan paksa atau membatalkannya dari halaman Pos Judi.

## Mode kartu (tebak pasangan, `judi-cards.sql`)

52 kartu remi (tanpa joker) diacak server ke 52 slot bernomor 1..52 dan ditampilkan di layar publik. Tim menebak **pasangan**: dua kartu dengan **rank dan warna sama** (bentuk boleh beda; mis. As sekop + As keriting, atau 7 hati + 7 wajik). 52 kartu = tepat **26 pasangan** (tiap rank punya 2 merah dan 2 hitam), jadi `target_benar` maksimal 26 di mode kartu. Tebakan benar menambah `correct_count` **otomatis** dan mengunci kedua kartu; tebakan salah **tidak berakibat apa pun** (dua kartu terbuka ±4 detik ke semua orang, lalu menutup lagi). Tim menebak **bergiliran** (lihat Alur ronde); papan kartu dipakai bersama. Rumus bayar tidak berubah.

Kode kartu `0..51`: `suit = kartu / 13` (0 sekop, 1 hati, 2 wajik, 3 keriting), `rank = kartu % 13` (0 = As ... 12 = K); merah = hati/wajik. Kunci pasangan = `rank * 2 + (merah ? 1 : 0)` (SQL `gamble_card_pair_key`, cermin TypeScript di `lib/judi/cards.ts`).

**Alur ronde** (penjaga di laptop; satu halaman `/guard/remember-card`, dua kolom di layar lebar):
1. **Lobi**: tim memindai kartu di webcam laptop → nama, saldo, dan input bid muncul → Enter. Daftar peserta memuat nama dan bid (**Keluarkan** selama belum mulai). **Tim yang menebak pertama ditentukan di sini**: sesudah tim-tim suit, penjaga menekan **Jadikan pertama** pada tim pemenang (`gamble_set_first`). **Mulai ditahan sampai tim pertama dipilih** (`first_team_required`); bila hanya ada satu tim, otomatis dia yang pertama. Tim pertama yang keluar dari lobi harus dipilih ulang.
2. **Acak** (`gamble_shuffle`; boleh diulang sebelum Mulai; kartu tertutup) → **Mulai Waktu Mengingat** (`gamble_start_memorize`; kartu terbuka `memorize_sec` detik lalu menutup sendiri).
3. **Mulai** (`gamble_start`): wajib sudah diacak dan Waktu Mengingat sudah selesai; timer berjalan (`ends_at = now() + duration_sec`) dan nomor 1..52 muncul di punggung kartu.
4. **Berjalan, bergiliran**: tim menebak **berurutan menurut daftar peserta** (yang masuk lebih dulu di atas), mulai dari **tim pertama** lalu berputar ke atas setelah tim terakhir. Giliran **selalu pindah** ke tim di bawahnya sesudah tiap tebakan, benar atau salah (tebakan yang ditolak, mis. kartu sudah terpasang, tidak menghabiskan giliran). Tim yang sedang giliran otomatis terpilih (penanda GILIRAN di daftar tim, panel "Giliran menebak" dengan "Berikutnya: …"), jadi penjaga tidak perlu memilih tim: ia **mengeklik dua kartu** di papan nomor 13 × 4 (hanya angka; wajah kartu tidak pernah dikirim ke penjaga; kartu terpasang dipudarkan dan tidak bisa diklik) lalu menekan **Enter** (tombol Tebak melakukan hal yang sama; `gamble_pick`). Tanpa kolom isian nomor. Aturan klik (`toggleSlot`, `lib/judi/cards.ts`): klik kartu ketiga **mengganti kartu kedua** dan mempertahankan yang pertama; klik kartu yang sudah terpilih membatalkannya (cara mengganti kartu pertama); **Esc** membatalkan pilihan. Enter diabaikan bila dialog terbuka. Pilihan kartu gugur sendiri bila giliran pindah. **Pemindai (kamera dan kotak tempel QR) dihilangkan selama ronde berjalan**: ia hanya dipakai untuk bid di lobi dan pencairan sesudah Selesai; kamera berhenti saat Mulai dan tampil lagi sesudah Selesai. **Giliran dikunci server**: tebakan tim di luar giliran ditolak (`not_your_turn`). Bila giliran keliru, penjaga mengeklik tim lain lalu **Pindahkan giliran** (`gamble_set_turn`, dicatat di audit). **Batalkan pasangan terakhir** (`gamble_undo_pick`) mengoreksi pilihan yang keliru terkirim dan, bila itu tebakan paling akhir, mengembalikan giliran ke tim itu. `+`/`−` ditolak server di ronde kartu.
5. Timer habis → tebakan ditolak (`round_time_up`) dan layar membuka semua kartu; penjaga tetap menekan **Selesai** sendiri.

**Prioritas satu kamera** (halaman penjaga): (1) ronde kartu berjalan dan tim ikut → pilih tim untuk menebak; (2) tim punya hasil belum diambil → cairkan; (3) lobi atau kosong → pasang bid. Tim yang punya hasil lama dan mau ikut ronde baru memindai dua kali (cairkan dulu, lalu bid; saldo yang baru cair bisa dipakai untuk bid).

**Database**: `gamble_config` (+`mode`, `card_duration_sec`), `gamble_rounds` (+`mode`, `duration_sec`, `ends_at`, `cards_open`, `shuffle_seq`), `gamble_cards(round_id, slot, card, matched_by, matched_at, pick_id)`, `gamble_picks` (semua tebakan, `request_id` unik, `undone`), `gamble_events.kind` + `pair`/`claim`. Aturan dan durasi disalin ke ronde saat dibuat. RPC penjaga: `gamble_shuffle`, `gamble_set_cards_open`, `gamble_pick`, `gamble_undo_pick`, `gamble_set_first`, `gamble_set_turn`; RPC layar: `gamble_display`. Kolom ronde `first_team_id` dan `turn_team_id`. Ronde lama tetap `manual`.

**Layar publik `/display/remember-card`** (satu pos judi; tanpa parameter pos) (`components/display/judi-cards-screen.tsx`, `playing-card.tsx`): berdiri sendiri (tidak ikut bergilir di `/display`, tanpa `DisplayGate`); 52 kartu di grid 13 × 4 pada panggung 1920×1080, kartu digambar dengan SVG (♠♥♦♣, pip 2-10, J/Q/K). **Tanpa teks atau tombol** selain nomor kartu dan sisa waktu kecil (mm:ss) di bawah tengah selama ronde berjalan. Keadaan ditentukan server (`gamble_display`): **menunggu** = belum ada tim (tanpa ronde, atau ronde lobi dengan 0 peserta): animasi kartu diacak berulang (menumpuk, terbelah dua, saling menyisip, dipotong, menyatu, menyebar; ±8 dtk per putaran) sampai tim pertama masuk; tertutup rapi tanpa nomor (lobi dengan tim), animasi mengocok (satu kali saat pasangan `round_id` + `shuffle_seq` berubah; `shuffle_seq` mulai dari 0 di tiap ronde; gerak layar ini tidak mengikuti setelan "kurangi gerak" mesin layar), semua terbuka (menghafal), tertutup bernomor (berjalan), dua kartu tebakan terbuka sebentar lalu menutup (salah), kartu terpasang tetap terbuka **dipudarkan** (opacity 35%), semua terbuka (waktu habis atau ronde selesai). **Wajah kartu tidak pernah dikirim ke browser kecuali boleh terlihat** (mode buka, sudah dipasangkan, tebakan terakhir selama 4 detik, atau ronde habis/selesai); keluaran tanpa saldo, bid, atau nama tim. Data diambil lewat polling 1,5 dtk ditambah sinyal realtime `gamble` ([24](24-realtime-ws.md)). **Suara** (disintesis Web Audio, tanpa berkas audio; `lib/judi/sounds.ts`): kartu dibalik berbunyi "fwip" (banyak kartu sekaligus, mis. Buka kartu, menjadi rentetan singkat); **pasangan benar** berbunyi "ting-ting" (dua nada naik) sesudah kartunya terbuka; tebakan salah tidak bersuara (hanya bunyi flip kartunya). Peramban menahan suara sebelum ada interaksi: **klik halaman display sekali** setelah dibuka (atau jalankan Chrome dengan `--autoplay-policy=no-user-gesture-required`); `?debug=1` menampilkan status suara. Pratinjau tanpa database: `/dev/display-remember-card?state=idle|lobby|memorize|running|pick|pick-pair|timeup|ended&pairs=5` dan `&auto=shuffle` (meniru Acak tiap 6 dtk; hanya pengembangan); `state=lobby` = lobi kosong (menunggu), `state=joined` = lobi berisi. `/display/remember-card?debug=1` menampilkan kotak kecil berisi fase, mode gerak, jumlah tim, `shuffle_seq`, dan umur data untuk mendiagnosis di mesin layar (mati secara bawaan).

## Pencairan (scan ulang)

`gamble_settle_internal` hanya menetapkan `payout` dan menutup ronde (event `settle` dengan `delta_cash = 0`); saldo tidak disentuh. `gamble_entries.claimed_at` kosong = **belum diambil**. Saat tim memindai kartunya di pos yang sama, `gamble_claim(request_id, team_id)` (hanya saat game `open`/`paused`) mengkredit **semua** hasil belum diambil milik tim itu di pos ini, mengisi `claimed_at`/`claim_id`, mencatat event `claim` (`delta_cash = payout`) dan audit `gamble_payout_claimed`. Idempoten menurut `request_id`; tak ada yang bisa diambil → `nothing_to_claim`. Aturan "jumlah `delta_cash` satu ronde = perubahan saldo bersih tim" tetap berlaku sesudah pencairan.

- **Halaman penjaga**: fase Pencairan menampilkan tiap tim "Menunggu scan" atau "Diterima"; hasil baru terlihat tim saat dipindai (jumlah berhitung naik, rincian bid → kembali). Hasil dari ronde lama tetap tersimpan dan bisa diambil kapan saja selama game belum `finished`; **Ronde baru** tidak ditahan oleh hasil yang belum diambil. Hasil hanya bisa diambil di pos tempat ronde dimainkan.
- **Admin** (`/admin/remember-card`): ringkasan "Belum diambil (N tim)" dan tombol **Cairkan paksa** (semua, atau per ronde) → `admin_gamble_claim(round_id?, team_id?)` (boleh di status game apa pun; audit `by: admin`).
- **Finish game diblokir** (`gamble_unclaimed`) selama ada hasil belum diambil: papan peringkat dibekukan saat finish, jadi saldo yang belum masuk tidak akan terhitung. Admin mencairkan paksa lalu menyelesaikan game.
- Kode galat baru: `not_your_turn`, `first_team_required`, `cards_not_shuffled`, `cards_open`, `card_taken`, `same_card`, `round_time_up`, `nothing_to_undo`, `nothing_to_claim`, `gamble_unclaimed`.

**Aplikasi (tambahan)**: `components/guard/{judi-camera,judi-clock,judi-play,judi-claim}.tsx` (webcam depan dengan pilihan kamera, jam server, form tebakan + papan nomor, hasil pencairan), `guard-shell.tsx` (lebar laptop untuk `/guard/remember-card`), `app/guard/judi/actions.ts` (`shuffleCards`, `setCardsOpen`, `pickCards`, `undoPick`, `claimPayout`), `app/admin/remember-card/actions.ts` (`claimJudiPayouts`), `lib/judi/{cards,preview}.ts`, `lib/hooks/use-tick.ts`.
