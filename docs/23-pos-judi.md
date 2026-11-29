# 23. Pos Judi (taruhan saldo tim)

Minigame di sebuah pos tempat tim **menaruh bid dari saldonya** (`teams.cash`). Jawaban benar dicatat **penjaga pos**. Di akhir ronde tiap tim mendapat kembali sebagian bid; persentasenya naik **per jawaban benar**, bid kembali utuh tepat di **target benar**, dan di atas target hasilnya lebih dari 100%. Modul ini memakai saldo yang sama dengan hadiah pos dan trading (satu saldo).

Skrip: `scripts/sql/judi.sql` (uji: `scripts/sql/test-judi.sql`). Muat sesudah `pic-lomba.sql`; `game-reset.sql` sudah ikut mengosongkan tabelnya (muat ulang bila sebelumnya belum memuatnya).

## Aturan hasil

Parameter (admin, halaman **Pos Judi**): `target_benar`, `step_bps` (kenaikan per benar; 1000 = 10%), `max_bps` (batas atas), `min_bid`, `max_bid`.

```
base_bps   = 10000 - target_benar * step_bps        persen yang kembali dengan 0 benar (target*step <= 10000)
pct_bps(c) = min(max_bps, base_bps + c * step_bps)
payout     = floor(bid * pct_bps(c) / 10000)
```

Contoh target 5, naik 10%/benar, batas atas 300%: 0 benar kembali 50%, 3 benar 80%, **5 benar 100%** (bid Rp 100.000 kembali Rp 100.000), 6 benar 110%, 8 benar 130%. Tim yang tidak menjawab benar sama sekali tetap mendapat sebagian bid (sisa dari `base_bps`); rugi hanya sebesar selisihnya.

Aturan **disalin ke ronde saat ronde dibuat**, jadi mengubah konfigurasi tidak memengaruhi ronde yang berjalan atau yang sudah selesai.

## Alur di lapangan (`/guard/judi`)

Tim tidak membawa ponsel; semua aksi dilakukan penjaga pos berjenis `judi`.

1. **Lobi.** Penjaga memindai kartu tim, saldo tampil besar agar tim melihatnya dan menentukan bid. Penjaga mengetik bid (dalam `min_bid`..`max_bid`, tidak melebihi saldo) lalu **Ikutkan**: bid **langsung memotong saldo**. Tim yang salah masuk bisa **Keluarkan** (bid kembali penuh) selama ronde belum dimulai.
2. **Mulai.** Mengunci daftar peserta (jumlah tim per ronde tidak tentu, jadi penjaga sendiri yang menutup lobi). Tim baru tidak bisa masuk lagi.
3. **Berjalan.** Setiap tim punya tombol `+` dan `−` jawaban benar (kurang untuk koreksi salah pencet; tidak bisa di bawah 0). Tampil persen dan jumlah yang akan kembali saat ini, serta sisa benar menuju balik modal. Tombol dikirim berurutan dan tahan koneksi putus (id permintaan yang sama dikirim ulang, tidak menggandakan).
4. **Selesai.** Dialog menampilkan pratinjau hasil per tim; sesudah dikonfirmasi saldo semua peserta ditambah sesuai rumus dan ronde ditutup. Ringkasan hasil tampil, lalu **Ronde baru**.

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

- Penjaga: `app/guard/judi/{page,actions}.ts(x)`, `components/guard/judi-board.tsx`, `components/guard/judi-bid-sheet.tsx`. `/guard/scan` mengalihkan penjaga pos judi ke `/guard/judi`; menu penjaga memakai tautan "Taruhan".
- Admin: `/admin/judi` (`components/admin/judi-admin.tsx`, `app/admin/judi/*`): form aturan dengan pratinjau persen, ringkasan (ronde selesai, total bid, dikembalikan, bid tertahan), daftar pos judi, riwayat ronde dengan peserta, **Selesaikan paksa** dan **Batalkan**. Pos judi dibuat di `/admin/posts` (jenis **Pos judi**: akun `guardN`, nama "Pos N · ...").
- Data dan logika murni: `lib/judi/{view,data}.ts` (rumus dicerminkan di `view.ts` untuk pratinjau; database tetap satu-satunya penghitung uang), `lib/schemas/judi.ts`, kunci `qk.judi.guard` dan `qk.admin("judi")`. Polling 5–6 detik (tanpa Realtime).

## Keputusan dan batasan

- Tanpa PIN penjaga di halaman ini (hadiah pos memakai PIN sebagai pengaman salah-kirim); konfirmasi dialog ada di Mulai dan Selesai. Bisa ditambahkan bila panitia mau.
- Uang bid yang dipotong dan hasil yang dikreditkan **tidak** ditulis ke `payouts`, jadi tidak muncul di papan Hadiah admin atau riwayat tim; jejaknya ada di `gamble_events` dan halaman Pos Judi. Menampilkannya di riwayat tim adalah tindak lanjut.
- Belum ada layar publik untuk ronde.
- Bila ronde menggantung saat game ditutup (penjaga lupa Selesai), admin menyelesaikan paksa atau membatalkannya dari halaman Pos Judi.
