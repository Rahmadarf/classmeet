# 26. Klasemen futsal

Lomba futsal hari ke-4: panitia memilih pertandingan yang berlangsung, mencatat gol (+/−), hasil (menang/seri/kalah), dan kartu kuning/merah **per pemain**; klasemen real-time terhitung otomatis dan tampil di layar publik. SQL: [`scripts/sql/futsal.sql`](../scripts/sql/futsal.sql) lalu [`scripts/sql/futsal-groups.sql`](../scripts/sql/futsal-groups.sql) (grup, tahap, WO, lempar koin, impor jadwal; jalankan keduanya berurutan), uji: [`test-futsal.sql`](../scripts/sql/test-futsal.sql) dan [`test-futsal-groups.sql`](../scripts/sql/test-futsal-groups.sql).

## 1. Alur satu pertandingan

| Fase | Yang terjadi | Siapa |
|------|--------------|-------|
| Terjadwal (`scheduled`) | Admin mengimpor jadwal dari sheet atau membuat pertandingan manual: dua tim, tahap, grup, nomor, jam sesi (`admin_futsal_match_create`, `admin_futsal_import_schedule`). Admin boleh menghapus pertandingan berstatus apa pun (klasemen dihitung ulang). | Admin |
| Berlangsung (`live`) | **Mulai** (`futsal_match_start`). Gol +1/−1 per tim (`futsal_goal`, tidak bisa di bawah 0), kartu per pemain (`futsal_card_add`, hapus: `futsal_card_remove`). Skor langsung tampil di kartu pertandingan dan layar. | Admin atau PIC |
| Selesai (`finished`) | **Selesai** dengan memilih hasil: menang Home / seri / menang Away, dan bila ada tim WO, pilih tim itu (`futsal_match_finish`). Pilihan awal mengikuti skor; hasil yang tidak cocok skor ditolak (`result_mismatch`). Poin masuk klasemen. | Admin atau PIC |
| Koreksi | Admin membuka ulang pertandingan selesai (`admin_futsal_match_reopen`): kembali `live`, poinnya ditarik dari klasemen sampai Selesai lagi. | Admin |

## 2. Aturan klasemen (juknis panitia: "Klasemen Fase Grup – Futsal Class Meeting IDN Solo 2026")

- Dua grup, **A** dan **B** (masing-masing 5 tim, round robin 10 pertandingan), klasemen dipisah per grup. Grup diambil dari kolom "Grup / Babak" saat impor jadwal; satu tim hanya boleh di satu grup (`group_conflict`).
- Kolom (mengikuti sheet): Main, Menang, Seri, Kalah, **WO**, Gol Masuk, Gol Kemasukan, Selisih Gol, Kartu, Poin.
- Poin: **menang 3, seri 1, kalah 0, WO −1** (rumus sheet: `Menang×3 + Seri×1 − WO×1`). **Kartu tidak mempengaruhi poin** (aturan 6 Des; sebelumnya merah di fase grup mengurangi 1 poin tim). Kolom Kalah **tidak** memuat kekalahan WO.
- **WO**: skor diisi manual sesuai juknis (tim WO kalah 0–3, jadi gol kemasukannya +3); operator memilih tim yang WO saat Selesai ("Ada tim WO / surrender?"). Tim WO harus yang kalah menurut skor (`wo_mismatch`). Lawan menang (3 poin), tim WO −1 poin dan kolom WO +1.
- **Urutan (penentu naik-turun): 1) poin tertinggi → 2) produktivitas = **selisih gol** (gol masuk − gol kemasukan; kolom "Jumlah Gol" di bracket) → 3) kartu tersedikit (**jumlah kartu**: tiap kartu dihitung 1, merah juga 1; kolom Kartu menampilkan jumlah ini) → 4) lempar koin → nama.** Lempar koin: admin mengisi urutan hasil undian (1 = lebih baik) di kartu "Lempar koin" yang muncul hanya bila ada tim yang sama persis pada poin, selisih gol, dan kartu.
- Hanya pertandingan **fase grup yang Selesai** yang masuk klasemen (kartu fase grup juga). Semifinal, perebutan juara 3, dan final tidak mengubahnya; gol pertandingan live terlihat di kartu pertandingan tetapi baru masuk klasemen saat Selesai.
- Aturan urutan hanya ada di satu tempat di aplikasi: `rankStandings` / `rankGroups` ([`lib/futsal/standings.ts`](../lib/futsal/standings.ts)); SQL `futsal_standings()` mengurutkan dengan aturan yang sama sebagai bawaan.
- **Kartu (tambahan PIC):**
  - **Kuning kedua** pemain yang sama **otomatis menjadi merah** (disimpan sebagai merah dengan penanda kuning-kedua, supaya sanksi uang tetap 350rb, bukan 400rb merah langsung). Hitungan kuning terpisah antara "sebelum final" dan "final".
  - **Merah** = pemain **skorsing**: tidak boleh main di pertandingan saat kena merah dan di **pertandingan berikutnya timnya** (urut nomor match), setelah itu boleh lagi. **Kartu tidak mempengaruhi poin tim dan skor** (perubahan aturan 6 Des; sebelumnya merah di fase grup = tim −1 poin). Kartu hanya berpengaruh lewat penentu peringkat ketiga (jumlah kartu) dan sanksi uang.
  - **Pemutihan di final**: kartu dan skorsing sebelumnya tidak dihitung (kuning mulai dari nol, tidak ada skorsing); di final merah tetap mengeluarkan pemain. Denda uang dari tahap sebelum final tetap berlaku.
  - Aplikasi menolak mencatat kartu untuk pemain skorsing (`member_suspended`), menandainya di pemilih kartu ("Skorsing") dan di kartu pertandingan/layar ("Skorsing: nama"); penegakan di lapangan tetap oleh PIC/wasit. Mencatat merah atau kuning kedua meminta konfirmasi. Kuning pertama tidak bisa dihapus selama merah turunannya ada (`remove_red_first`; hapus merah dahulu).
  - Pemain yang sudah merah di pertandingan itu tidak bisa dikartu lagi (`member_sent_off`).

## 2a. Sistem grup dan bracket (dari bracket panitia)

- **Fase grup:** Grup A (Asli Lawu, Air Panas, Arabika, Matahari Pagi, Plukat Aligator) dan Grup B (Triple Z, King RX, Parade Sepur, Djenggot, Angkatan Bersenjata RI); tiap grup round robin (10 pertandingan per grup).
- **Lolos:** peringkat **1 (oranye)** dan **2 (hijau)** tiap grup masuk semifinal; ditandai di klasemen setelah ada pertandingan selesai di grup itu.
- **Semifinal silang:** SF1 = juara A (Home) vs runner-up B (Away); SF2 = juara B (Home) vs runner-up A (Away).
- **Sore:** Final = pemenang SF1 (Home) vs pemenang SF2 (Away); Perebutan juara 3 = kalah SF2 (Home) vs kalah SF1 (Away) (sesuai bracket; jadwal sheet menulis sebaliknya, selisih Home/Away saja).
- **Buat otomatis:** tombol **Buat semifinal** di `/admin/futsal` setelah semua pertandingan fase grup selesai (ditolak bila peringkat 1–2 atau 2–3 sama persis dan belum diundi koin: `tie_unresolved`); setelah kedua semifinal selesai muncul **Buat final & juara 3**. Nomor match dan jam sesi mengikuti sheet (21–24) bila kosong. Babak gugur harus ada pemenang: Selesai dengan seri ditolak (`knockout_draw`), tambahkan gol adu penalti ke skor.

## 2b. Jadwal dan tahap

- Tahap pertandingan: `group` (fase grup), `semifinal`, `third` (perebutan juara 3), `final`. Kolom jadwal: nomor match, jam sesi (mis. "06.30 - 06.42"), grup.
- **Impor dari Google Sheet**: di `/admin/futsal` → **Impor jadwal**, tempel (Ctrl+C dari sheet `Jadwal Pertandingan`, kolom Match sampai Keterangan). Pratinjau menghitung baris. Nama tim dicocokkan dengan halaman Tim tanpa membedakan huruf besar/kecil; bila ada nama tidak dikenal, tidak ada yang ditulis dan daftar namanya ditampilkan. Baris dengan tim yang belum diketahui ("Juara Grup A", "Kalah Semifinal 1", dst.) dilewati: admin membuat semifinal dan final lewat **Tambah pertandingan** sesudah fase grup selesai. Impor boleh diulang: pertandingan yang belum mulai diperbarui, yang sudah mulai tidak disentuh. Skor dan kartu di sheet tidak diimpor.
- Jadwal 2026 sudah dimuat dengan [`scripts/sql/futsal-jadwal-2026.sql`](../scripts/sql/futsal-jadwal-2026.sql) (20 pertandingan fase grup; 4 baris tahap gugur dilewati).

## 2c. Sanksi uang per kartu dan hadiah

Dari sheet Classmeet 2026, tab "Day 4 Futsal" (hadiah dan sanksi): kuning Rp250.000, kuning kedua Rp350.000, merah langsung Rp400.000; juara 1 Rp1.500.000, juara 2 Rp750.000, juara 3 Rp400.000.
- Kartu **Sanksi kartu** di `/admin/futsal` menampilkan total potongan per tim (`futsal_sanctions()`, admin saja). Kuning (pertama) = 250rb; kuning kedua pemain yang sama (otomatis menjadi merah) = 350rb, jadi dua kuning = 600rb; merah langsung = 400rb. Dihitung dari semua kartu semua pertandingan (denda tahap sebelum final tidak ikut diputihkan).
- Panitia memotongnya dari hadiah; **tidak mengubah saldo trading**. Nilai rupiah hanya ada di [`lib/futsal/sanctions.ts`](../lib/futsal/sanctions.ts) (database hanya menghitung jumlah kartu per jenis sanksi).

## 3. Data

- Tim = `teams` yang sudah ada; pemain = `team_members` (diisi admin di /admin/participants). `team_members` tertutup untuk PIC (RLS), jadi PIC mengambil daftar pemain lewat `futsal_roster` (hanya id, nama, kapten).
- **Home dan Away** hanyalah peran tim dalam satu pertandingan (Home = tuan rumah, rompi hijau = `team_a`; Away = tamu, rompi merah = `team_b`), tidak ada hubungannya dengan Grup A/B (pembagian 10 tim menjadi dua grup berisi 5 tim untuk jadwal dan klasemen terpisah).
- Tabel `futsal_matches` (`team_a` = Home, `team_b` = Away, `status`, `goals_a`, `goals_b`, `label`, `kickoff_at`, `started_at`, `finished_at`) dan `futsal_cards` (`match_id`, `team_id`, `member_id`, `kind`). Keduanya tertutup untuk klien; semua akses lewat RPC.
- Tabel `futsal_group_teams` (tim → grup, urutan koin). `futsal_matches` mendapat `phase`, `grp`, `match_no`, `slot`, `wo_side`.
- **Reset game tidak menghapus data futsal** (lomba terpisah dari game trading). Hapus tim ikut menghapus pertandingan dan kartunya (`on delete cascade`).
- **Reset hasil** (tombol di `/admin/futsal`, harus mengetik RESET): `admin_futsal_reset()` mengosongkan HASIL, **bukan jadwal**: semua pertandingan fase grup kembali Terjadwal (skor 0, tanpa WO, tanpa waktu mulai/selesai), kartu dan urutan lempar koin dihapus, dan babak gugur (semifinal, juara 3, final; timnya turunan hasil) dihapus. Jadwal (tim Home/Away, nomor, jam sesi), grup A/B, tim, dan pemain **tetap**. Dipakai mis. sesudah uji coba, sebelum hari-H.
- **Hapus semua** (tombol terpisah, harus mengetik HAPUS): `admin_futsal_delete_all()` menghapus semua pertandingan (jadwal), kartu, grup, dan urutan koin; mulai dari nol, lalu impor jadwal lagi. Tim dan pemain tetap. Keduanya hanya admin dan tercatat di audit.
- Audit: aksi `futsal_*` dan `admin_futsal_*` (kategori Futsal di /admin/audit). Payload hanya id; nama pemain tidak pernah dicatat.
- Layar publik menampilkan jumlah kartu per tim di baris pertandingan (layar Pertandingan); daftar nama pemain terkena kartu tidak lagi tampil di layar (desain Figma baru tidak memuatnya).

## 4. RPC

| Fungsi | Peran | Galat khas |
|--------|-------|------------|
| `admin_futsal_match_reopen`, `admin_futsal_import_schedule(rows)`, `admin_futsal_set_coin_order(team, order)`, `admin_futsal_generate_knockout()`, `admin_futsal_reset()` | admin | `forbidden`, `invalid_input`, `team_not_found`, `match_not_finished`, `group_conflict`, `invalid_phase` |
| `admin_futsal_match_create(a, b, kickoff?, label?, phase?, grp?, match_no?, slot?)`, `admin_futsal_match_delete` (PIC hanya yang belum mulai), `futsal_teams()`, `futsal_match_start`, `futsal_goal(match, 'a'\|'b', ±1)`, `futsal_match_finish(match, 'a'\|'draw'\|'b', wo?)`, `futsal_card_add(match, member, 'yellow'\|'red')`, `futsal_card_remove`, `futsal_roster(team, match?)` | admin, pic | `match_not_found`, `match_not_live`, `goals_below_zero`, `result_mismatch`, `wo_mismatch`, `member_not_found`, `member_not_in_match`, `member_sent_off`, `member_suspended`, `remove_red_first`, `card_not_found` |
| `futsal_matches_list()`, `futsal_standings()`, `futsal_cards_summary()` | semua akun yang login (termasuk `display`) | – |

Sinyal realtime: trigger `classmeet_notify_futsal()` pada kedua tabel mengirim `{"t":"futsal"}` (tanpa skor atau nama); klien mengambil ulang lewat RPC baca.

## 5. Aplikasi

- Admin: `/admin/futsal` ([`components/admin/futsal-board.tsx`](../components/admin/futsal-board.tsx)): impor jadwal, pertandingan berjalan (kontrol live), tambah/hapus/buka ulang, klasemen per grup, lempar koin, hasil, kartu per pemain.
- **PIC juga boleh menambah jadwal pertandingan sendiri** (halaman terpisah **Jadwal**, `/pic/futsal/jadwal`, menu "Jadwal" di laci PIC di bawah "Futsal"; tombol **Tambah pertandingan**, sama dengan admin: tahap, grup, nomor, jam sesi; grup otomatis mengikuti grup tim) dan menghapus pertandingan yang **belum mulai** (ikon tong sampah di daftar Terjadwal). Halaman Jadwal juga menampilkan pertandingan berlangsung dan hasil (hanya baca); memulai dan mencatat skor tetap di halaman Futsal. Menghapus yang sudah live/selesai, membuka ulang, impor jadwal, lempar koin, sanksi, dan reset tetap admin saja. PIC mengambil daftar tim lewat `futsal_teams()` karena tidak bisa membaca tabel `teams`. Audit mencatat PIC sebagai pembuat.
- PIC (ponsel): `/pic/futsal` ([`components/futsal/pic-futsal-board.tsx`](../components/futsal/pic-futsal-board.tsx)), menu **Futsal** di laci PIC; `/pic/futsal/jadwal` ([`components/futsal/pic-jadwal-board.tsx`](../components/futsal/pic-jadwal-board.tsx)), menu **Jadwal**. Kontrol live dipakai bersama admin: [`components/futsal/match-control.tsx`](../components/futsal/match-control.tsx). Siapa pun PIC boleh mencatat (tidak dibatasi ke pos tertentu).
- Layar publik: `/display/futsal` ([`components/display/futsal-screen.tsx`](../components/display/futsal-screen.tsx)), desain Figma "/display/futsal" (file BukuKu, node `1418:1330`): tiga layar bergilir tiap 10 detik (layar baru masuk dari kanan, yang lama keluar ke kiri) di atas satu latar (biru `#0011fd`, pita pink/hijau, bentuk arsir `public/futsal/latar.svg` yang bergoyang seperti api: dipotong jadi 42 irisan vertikal yang miring/memanjang/berkedip dengan fase bergeser, komponen `Flames`; pita bergeser pelan; pergantian layar berupa geser/dorong 0,9 detik; semua animasi CSS di `globals.css` (`futsal-flame`, `futsal-sway`, `futsal-slide-*`), mati bila "kurangi gerak" aktif; font Outfit + Bebas Neue dihosting sendiri di `app/fonts/`).
  1. **Klasemen:** panel kaca per grup, kolom No, Nama Tim (+ Grup), Match, Menang, Seri, Kalah, Jumlah Gol (= selisih gol; Kalah memuat WO). Poin, kartu, dan penanda lolos **tidak** ada di desain, tetapi urutan tetap poin → selisih gol → kartu → lempar koin.
  2. **Bracket:** semifinal silang kiri/kanan, final di tengah, juara 3 di bawah (logika: [`lib/futsal/bracket.ts`](../lib/futsal/bracket.ts)). Kotak berisi teks desain ("1st Place Group A (TBA)", "TBA Finals (H)", ...) sampai tim pasti: grup selesai → nama peringkat 1/2; semifinal dibuat → tim di pertandingan; semifinal selesai → pemenang ke final dan yang kalah ke juara 3.
  3. **Pertandingan** (tambahan di luar desain Figma, bergaya sama; hanya bila ada pertandingan): live dahulu, lalu berikutnya dan hasil terbaru, dengan skor dan jumlah kartu.
  Ikut bergilir di `/display` (layar kelima, lama tampil = jumlah layar × 10 detik, **hanya bila sudah ada pertandingan**); `/display?screen=futsal` menahannya. Layar futsal **tidak** ditutup cover "Game belum dimulai" saat berdiri sendiri atau dipin (`skipSetupCover`). Pratinjau tanpa database: `/dev/display-futsal?stage=grup|kosong|semifinal|final` (hanya pengembangan).
- Data: [`lib/futsal/`](../lib/futsal/) (`standings.ts` murni + uji, `data.ts`, `actions.ts`), skema zod [`lib/schemas/futsal.ts`](../lib/schemas/futsal.ts).

## 6. Menguji

```bash
docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/futsal.sql
docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/futsal-groups.sql
docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-futsal.sql
docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < scripts/sql/test-futsal-groups.sql
# (sekali) isi jadwal 2026:
docker exec -i supabase-db psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -1 < scripts/sql/futsal-jadwal-2026.sql
npm run typecheck && npm run lint && npm test
```

Cek manual: buat 3–4 pertandingan di `/admin/futsal`; di `/pic/futsal` Mulai, gol +/−, kartu kuning/merah, Selesai; `/display/futsal` berubah tanpa memuat ulang; urutan klasemen mengikuti poin → gol masuk → kartu → lempar koin; uji juga WO (skor 0–3, poin −1).
