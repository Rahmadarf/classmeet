# 07 — UI dan UX

Ada dua jenis perangkat. **Tim tidak membawa ponsel**: mereka hanya memegang kartu QR dan berdagang di **laptop trading** yang disediakan panitia (kamera untuk memindai kartu, dipakai bergantian). **Penjaga pos dan admin memakai ponsel/laptop sendiri.** Konsekuensinya:

- Layar tim dirancang untuk **laptop** (responsif, tetapi desktop-first), dengan teks besar karena sering ada antrean di belakang. Sesi tim pendek: masuk, berdagang, selesai.
- Layar penjaga tetap **mobile-first**: berdiri, di bawah matahari, satu tangan, tombol besar.
- Berita dan perubahan harga harus terbaca sekilas.

> **Acuan layout: situs peserta IT FEST 2026** (`itfest2026.istts.ac.id`, diperiksa langsung 16 Nov 2026: Dashboard, Post List, Market, Portofolio, History). Yang ditiru adalah **struktur dan pola halaman** (§0). Logo, maskot, nama, dan teks milik IT FEST **tidak** dipakai; Classmeet Market memakai identitas sendiri. Warna, tipografi, dan rupa komponen ada di [`DESIGN.md`](DESIGN.md) (mode light, aksen dari maskot, tanpa latar hitam); §0.4 hanya mencatat pengamatan terhadap IT FEST. Dokumen ini mengatur **struktur, alur, dan perilaku**.

## 0. Kerangka layout bersama (acuan IT FEST)

Semua peran memakai satu kerangka yang sama, supaya satu komponen dipakai di mana-mana.

### 0.1 Cangkang aplikasi (`AppShell`)

```
MOBILE / PENJAGA                         LAPTOP TIM (≥ 1024 px, tanpa bilah atas)
┌──────────────────────────┐             ┌──────────┬─────────────────────────┐
│ [☰]  ◉ CLASSMEET MARKET  │ ← bilah     │ ◉ LOGO   │ EYEBROW                 │
├──────────────────────────┤   atas      │          │ Judul Halaman    [chip] │
│ EYEBROW                  │ ← tetap     │ ▸ Beranda│ ┌─────────────────────┐ │
│ Judul Halaman            │             │ ▸ Pos    │ │ kartu               │ │
│ Subjudul redup    [chip] │             │ ▸ Pasar  │ └─────────────────────┘ │
│ ┌──────────────────────┐ │             │ ▸ Portofolio                      │
│ │ kartu                │ │             │ ▸ Riwayat│                         │
│ └──────────────────────┘ │             │ ┌──────┐ │                         │
└──────────────────────────┘             │ │Tim ▢ │ │ ← kartu akun            │
                                         │ │[Selesai]│  (nama + tombol Selesai)│
                                         │ └──────┘ │                         │
                                         └──────────┴─────────────────────────┘
Admin (laptop): kerangka yang sama dengan tim; Keluar dan status koneksi
("Terhubung") ada di kartu akun, tanpa bilah atas.
```

- **Penjaga (ponsel) memakai bilah atas tetap:** tombol menu (☰) di kiri, logo + nama acara. **Layar tim dan admin (laptop) tidak punya bilah atas** (diputuskan 16 Nov): semua kontrol ada di sidebar. Tombol **Selesai** (tim) atau **Keluar** (admin, bersama status koneksi "Terhubung") ada di kartu akun di dasar sidebar (§2.1).
- **Navigasi = laci kiri** (*off-canvas drawer*) di layar sempit: logo, daftar menu dengan ikon (item aktif diberi sorotan dan penanda oranye di tepi kiri), lalu **kartu akun di dasar** (inisial, nama tim, peran, dan **tombol Selesai selebar kartu** di bawah identitas). Di layar ≥ 1024 px (laptop trading, admin), laci menjadi **sidebar tetap**. IT FEST hanya punya laci; sidebar tetap adalah penyesuaian karena laptop punya ruang.
- **Isi satu kolom**, padding samping 18 px (mobile), kartu berurutan ke bawah. Di laptop, isi dibatasi lebar maksimum dan kartu boleh dua kolom.
- Menu tim: **Beranda, Daftar Pos, Pasar, Portofolio, Riwayat**. Menu penjaga: **Pindai** (atau **Pos** / **Remember Card**, sesuai pos) dan **Riwayat** (`/guard/riwayat`, 8 Des). Menu admin: lihat §2.3. IT FEST juga punya "Submission" dan "Notification Settings"; keduanya tidak dibuat (tidak ada padanannya di Classmeet).

### 0.2 Pola kepala halaman (`PageHeader`)

Setiap halaman dibuka dengan tiga baris yang sama:

1. **Eyebrow**: huruf kapital kecil berwarna aksen (mis. `LANTAI PERDAGANGAN`, `AKTIVITAS`, `STASIUN POS`).
2. **Judul** besar (± 29 px).
3. **Subjudul** satu kalimat redup. Di sisi kanan boleh ada **chip**: penghitung (mis. "3 Tersedia" / "9 Tidak tersedia"), atau tombol filter.

### 0.3 Pola komponen berulang

| Pola | Bentuk | Dipakai di |
|------|--------|-----------|
| **Kartu panel** | Sudut membulat besar, latar putih, garis tepi tipis dan bayangan biru halus, eyebrow + judul kartu di dalamnya | Semua halaman |
| **Kartu hero** | Kartu bergradasi biru royal, angka sangat besar, dua angka kecil di bawahnya, tombol mata di kanan atas (tanpa tombol lain) | Beranda tim |
| **Ubin inisial** | Kotak membulat berisi 1–2 huruf nama aset, di atas kartu pasar atau di kiri baris | Pasar, Portofolio, Riwayat |
| **Baris daftar** | Ubin kiri, dua baris teks (judul tebal + keterangan redup), nilai/status di kanan, tanda panah › bila bisa diketuk | Pengumuman, Riwayat, Daftar Pos, hadiah |
| **Pil status** | Kapsul kecil dengan titik berwarna + teks (`● Tersedia`, `● Tidak tersedia`) | Pos |
| **Pengelompokan tanggal** | Label tanggal kecil di atas sekelompok baris | Riwayat |
| **Keadaan kosong** | Ilustrasi + judul "Belum ada data" + satu kalimat | Portofolio, Riwayat |
| **Tombol utama** | Lebar penuh, warna aksen, ikon + teks | Beli, Kirim |

### 0.4 Pengamatan visual IT FEST (hanya catatan)

IT FEST memakai latar biru royal terang, aksen lime, dan Space Grotesk. **Classmeet memakai mode light (diputuskan 17 Nov; sebelumnya biru gelap): halaman biru sangat pucat, kartu putih, sidebar putih, tombol utama biru royal, aksen oranye, sian, dan kuning dari maskot (oranye hanya aksen), dengan Sora + Plus Jakarta Sans**; detail di [`DESIGN.md`](DESIGN.md). Yang ditiru dari IT FEST adalah struktur halaman di §0.1–§0.3 dan biru royal pada tombol utama. Tidak ada latar hitam.

### 0.5 Yang sengaja TIDAK ditiru dari IT FEST

- **Tombol "Show QR Code" di layar.** Di Classmeet isi QR adalah akun + kata sandi tim. Menampilkannya di layar laptop berarti menyebarkan kredensial ke siapa pun yang berdiri di belakang. QR hanya ada di kartu fisik.
- **Warna transaksi.** Riwayat IT FEST memberi tanda `+` merah untuk satu jenis transaksi dan `-` cyan untuk yang lain, sehingga arah uang membingungkan. Di sini: `+` untuk uang masuk (jual, hadiah), `−` untuk uang keluar (beli), dengan ikon panah dan teks, tidak bergantung warna.
- **Awalan URL `/admin/` untuk halaman peserta.** Rute tetap `/team`, `/guard`, `/admin`, `/display`.
- Halaman pasar IT FEST tidak menampilkan perubahan harga. Di sini kartu aset **wajib** menampilkan perubahan terakhir (▲/▼ + persen).

## 1. Peta halaman

```mermaid
flowchart TD
  K[/kiosk/] -->|pindai QR| T
  L[/login/] --> R{peran}
  R -->|team| T[/team/]
  R -->|guard| G[/guard/]
  R -->|admin| A[/admin/]
  R -->|display| D[/display/]

  T --> TM[/team/market/]
  T --> TP[/team/portfolio/]
  T --> TH[/team/history/]
  T --> TO[/team/posts/]

  G --> GS[/guard/scan/]

  A --> AQ[/admin/payouts/]
  A --> AS[/admin/state/]
  A --> AA[/admin/assets/]
  A --> AN[/admin/news/]
  A --> AT[/admin/teams/]
  A --> AP[/admin/posts/]
  A --> AU[/admin/audit/]
  A --> AE[/admin/export/]
```

Satu akun hanya melihat bagian peran miliknya. Mengakses halaman peran lain mengarah kembali ke beranda peran sendiri (middleware), dan data tetap dilindungi database. **Tidak ada halaman leaderboard di area tim.** Leaderboard hanya di `/display` (layar ruang publik) dan di panel admin.

## 2. Halaman per peran

### 2.1 Tim

| Halaman | Isi | Aksi utama |
|---------|-----|------------|
| **Masuk laptop** `/kiosk` | Layar tunggu dengan **kamera aktif**: "Scan QR untuk trading". Setelah QR terbaca dan login berhasil, langsung ke `/team/market`. Selalu mulai dari keadaan keluar. Tidak ada kolom nama/kata sandi | Pindai kartu |
| **Beranda** `/team` | Eyebrow `RINGKASAN`, judul sapaan ("Halo, Tim Elang"; tanpa tanggal atau jam). **Kartu hero** dengan **tiga angka saja:** (1) **Total** = saldo + nilai aset (besar), (2) **Saldo saat ini**, (3) **Nilai aset yang dipegang** menurut **harga tayang** saat ini (harga beli di Pasar), sama dengan yang dipakai peringkat. Tombol mata menyembunyikan semua angka (berguna saat ada antrean di belakang). **Tidak ada tombol Ke Pasar**; pindah halaman lewat sidebar. **Kartu Berita** (§3.0) ada **di bawah kartu hero**, selebar penuh | Sembunyikan angka, baca berita, Selesai (di sidebar) |
| **Pasar** `/team/market` | **Model toko** (docs/17). Eyebrow `LANTAI PERDAGANGAN`, judul **Pasar Langsung**, satu baris **Berita terbaru**, banner status pasar/suspensi/bangkrut. Tiga kolom (xl): **(1) Daftar aset** (pencarian, filter sektor, baris: ubin simbol, nama, harga beli, chip perubahan ▲/▼ persen terhadap harga open hari ini atau chip Suspensi; baris terpilih disorot; di layar kecil tingginya dibatasi 30 rem dan memilih aset menggulir ke detail); **(2) Detail aset**: nama, harga beli besar + chip perubahan, label stok (Stok aman / menipis / **Langka** / habis) + sisa dari stok awal, kotak Harga beli, Harga jual (−2 %), Open hari ini, Acuan berita, Tekanan stok, Batas pegang, dan baris Dimiliki (jumlah, rata-rata beli, perkiraan untung/rugi bila dijual); **(3) Panel Beli/Jual**: tab Beli/Jual, Saldo (atau Dimiliki), stepper Jumlah unit, ringkasan (harga satuan, jumlah, total, saldo sesudah), tombol berisi jumlah dan total. Penolakan muncul di dalam panel (saldo kurang + maksimal, stok, batas pegang, aset tidak cukup). Tautan dari Portofolio (`?asset=SIMBOL&side=sell`) membuka tab Jual | Beli, Jual |
| **Portofolio** `/team/portfolio` | Eyebrow `KEUANGANKU`, judul Portofolio. Kartu berisi **Total nilai portofolio**, lalu baris per aset (ubin inisial, nama, "3 × Rp 800.000", nilai sekarang, untung/rugi), ketuk untuk membuka Pasar pada aset itu (menjual lewat panel Jual di Pasar). Kosong: ilustrasi + "Kamu belum punya aset" | Jual |
| **Riwayat** `/team/history` | Eyebrow `AKTIVITAS`, judul Riwayat Transaksi. Satu kartu "Aktivitas terbaru", baris **dikelompokkan per tanggal**: ubin inisial + lencana panah, nama aset, "2 × Rp 800.000 · 14:07", nominal di kanan (`+` masuk, `−` keluar), ketuk untuk rincian. Hadiah pos tampil sebagai baris dengan ubin pos | — |
| **Daftar pos** `/team/posts` | Eyebrow `STASIUN AKTIVITAS`, judul Daftar Pos, subjudul "Lihat lokasi tiap pos dan apakah sedang tersedia". Di kanan kepala: chip **"3 Tersedia"** (hijau) dan **"9 Tidak tersedia"** (merah) + tombol filter. Satu kartu "Ketersediaan saat ini" dengan lencana jumlah pos (12); baris: **ubin nomor (01–12)**, nama game, ikon pin + lokasi, **pil status** di kanan. Data dari `get_post_list()`; tidak menampilkan rentang hadiah. Berubah lewat Realtime `posts` (cadangan: muat ulang tiap 15 detik) | Filter |

**Tombol Selesai** (keluar) ada di **kartu akun di dasar sidebar** semua halaman tim, di bawah nama tim; tidak ada bilah atas. Hitung mundur sesi **tidak tampil** selama sesi berjalan normal; pada 30 detik terakhir muncul **banner kuning di paling atas area isi** ("Sesi segera berakhir. Sentuh layar untuk melanjutkan." + pil hitung mundur "Keluar dalam 0:30", berkedip; digambar di Figma sebagai layar *Tim — Sesi hampir habis*). Sentuhan apa pun menutup banner dan mengatur ulang hitungan. Setiap ketukan atau gerakan mengatur ulang hitungan 5 menit. Setelah keluar, layar kembali ke `/kiosk` untuk tim berikutnya.

Tim **tidak** melihat peringkat. Kartu hero di Beranda hanya memuat tiga angka milik sendiri; daftar berita di bawahnya bukan angka dan tidak melanggar aturan itu. Status hadiah ada di Riwayat. "Nilai aset" di Beranda adalah **harga beli** (diputuskan 16 Nov); halaman Portofolio tetap menampilkan nilai pasar sekarang dan untung/rugi per aset.

### 2.2 Penjaga pos

| Halaman | Isi | Aksi utama |
|---------|-----|------------|
| **Pindai** `/guard/scan` | Kepala halaman (eyebrow `POS 3`, judul Pindai Hadiah), kartu pindai (kamera), **toggle buka/tutup pos** (hijau/merah, tanpa teks), dan **form nominal yang muncul di halaman yang sama** sebagai lembar dari bawah setelah pindai (bukan halaman baru). Form memuat nama tim, **saldo tim saat itu**, kolom nominal, Kirim, dan Batal. Tidak ada kode cadangan, daftar hadiah, indikator antrean, tombol nominal, maupun catatan | Pindai, kirim hadiah, buka/tutup pos |

Toggle pos meminta konfirmasi satu ketukan ("Tutup pos sementara?") agar tidak tertekan tak sengaja. Pos yang ditutup tidak bisa memberi hadiah baru (`post_closed`); hadiah yang sudah terkirim tidak terpengaruh. Pos baru selalu mulai **Tidak tersedia**; penjaga membukanya saat siap. Tombol tidak berfungsi setelah game selesai.

Penjaga **melihat saldo tim hanya untuk tim yang kartunya sedang dipindai**, selama form terbuka (diputuskan 16 Nov; sebelumnya penjaga tidak boleh melihat saldo). Penjaga tetap tidak punya daftar tim, tidak melihat saldo tim lain, dan tidak melihat peringkat; satu-satunya jalan memilih tim adalah memindai QR. Konsekuensinya: siapa pun yang memegang akun penjaga dan satu kartu QR bisa membaca saldo tim itu (lihat [06](06-security.md)). Menu penjaga: **Pindai** dan **Riwayat** (ditambah 8 Des atas permintaan panitia: daftar hadiah yang sudah diberikan posnya (`/guard/riwayat`); hanya nama tim, jumlah, waktu, dan keterangan, tanpa saldo tim).

### 2.2a PIC lomba

Halaman **Pindai** `/pic/scan` memakai komponen yang sama dengan penjaga (`ScanBoard`, `variant="pic"`): kamera, form nominal sebagai lembar dari bawah, dan pop-up PIN. Bedanya: eyebrow "LOMBA N", subjudul merek "PIC Lomba", **tanpa toggle buka/tutup dan tanpa chip Tersedia**, PIN memakai `PIC_PIN`, antrean hadiah tersimpan terpisah (`classmeet.pic.payouts`). Di admin, halaman Pos mendapat filter Semua | Pos rally | Lomba; baris lomba tanpa tombol buka/tutup.

### 2.3 Admin

| Halaman | Isi | Aksi utama |
|---------|-----|------------|
| **Hadiah** `/admin/payouts` | Daftar hadiah terbaru (tim, pos, penjaga, nominal, waktu), total per pos dan per tim, penanda hadiah yang jauh di atas rata-rata pos itu. **Hanya tampilan; tidak ada persetujuan** | Pintasan ke koreksi saldo |
| **Status** `/admin/state` | Status game, kumpulan berita (siap / boleh terbit / terpakai + peringatan), kontrol leaderboard | **Buka pasar**, **Tutup pasar**, akhiri game, tampil/sembunyikan, bekukan |
| **Aset** `/admin/assets` | Tabel aset (8 teratas dari 25) dengan pencarian dan filter sektor. Kolom: kode, nama, sektor, harga, rentang harga (30%–160% harga), stok, status aktif. Harga berubah **hanya lewat berita yang dipilih sistem**; setelah game dibuka kolom harga, rentang, dan status tidak bisa diubah siapa pun | Sebelum dibuka: ubah harga/rentang, tambah aset. Sesudah dibuka: hanya ubah **stok** |
| **Berita** `/admin/news` | Sebelum game dibuka: daftar kumpulan berita dan tabel efek. Sesudah dibuka: hanya kartu jumlah (§3.8), tanpa isi, urutan, atau hitung mundur | Sebelum dibuka: tandai siap / keluarkan. Sesudah: tidak ada |
| **Tim** `/admin/teams` | Peringkat langsung semua tim. Kolom: peringkat (1 emas, 2 biru muda, 3 oranye, 4+ abu-abu), tim, saldo, nilai aset (harga terakhir), total | Koreksi saldo (dialog: saldo sekarang, selisih, alasan wajib, saldo sesudah), ganti kartu QR (rotasi lewat skrip lokal); **Hapus** (dialog konfirmasi; hanya status Setup, lihat tambahan 24 Nov). **Anggota** (25 Nov): kolom jumlah anggota, tombol Anggota per tim (dialog daftar, tambah, ubah, hapus dua langkah, unduh CSV tim itu), tombol Ekspor (unduh semua tim dan anggota saat ini sebagai CSV format templat, 28 Nov), dan tombol Impor anggota di kepala kartu (dialog tiga langkah: pilih berkas atau tempel, pratinjau per tim dengan galat dan peringatan per baris, konfirmasi dengan kotak centang bila ada anggota lama yang diganti). Format dokumen impor per blok: nama tim di satu baris, lalu `nama, kelas, peran`, satu baris kosong antar tim (lihat `lib/admin/members.ts`) |
| **Peserta** `/admin/participants` (27 Nov) | Semua peserta lintas tim dalam satu tabel: nama, kelas, tim, peran (Ketua/Anggota). Hanya admin | Cari (nama, kelas, tim), filter peran dan tim, klik lencana peran untuk ganti Ketua/Anggota, Ubah (nama, kelas, pindah tim), Hapus dua langkah, Tambah peserta. Impor tetap di halaman Tim |
| **Pos** `/admin/posts` | Pola baris Daftar Pos (ubin nomor, nama, lokasi, pil status) ditambah penjaga dan total hadiah; chip ringkasan "N Tersedia / N Tidak tersedia" di kepala halaman | Buka/tutup pos, **Hapus** (pos + akun penjaga; hanya status Setup, lihat tambahan 24 Nov) |
| **Pengaturan** `/admin/settings` (27 Nov) | Satu kartu: saklar **Masuk tanpa kamera (tempel QR)** dengan status teks (Menyala/Mati), penjelasan cara memakai, dan peringatan keamanan. Bawaan mati | Nyalakan/matikan (langsung tersimpan, toast, tercatat di Audit kategori Perangkat). Berlaku untuk halaman scan tim saat dibuka atau dimuat ulang |
| **Audit** `/admin/audit` | Log perubahan (100 terakhir): waktu, pil aksi (payout_awarded, adjust_cash, set_price, set_state, set_post_open, rotate_team_qr), pelaku, ringkasan. Chip filter: Semua, Hadiah, Koreksi saldo, Harga, Status game, Pos. Hanya baca | — |
| **Ekspor** `/admin/export` | Kartu **Hasil akhir** (tombol utama aktif setelah game selesai dan snapshot final tersimpan) dan kartu **Semua tabel** (jumlah baris + Unduh CSV per tabel). Banner kuning: berkas memuat saldo dan transaksi, simpan di dua tempat | Unduh CSV |

Layout admin: **sidebar tetap** (§0.1) berisi menu di atas; tiap halaman memakai kepala halaman §0.2 dan kartu panel. Tabel besar (aset, tim, audit) ditaruh di dalam kartu panel dan di layar sempit berubah menjadi baris daftar (tanpa gulir horizontal, seperti Riwayat IT FEST). Admin bekerja dari laptop, jadi desktop-first.

### 2.4 Layar ruang publik (`display`)

> **Gaya futsal (11 Des):** semua layar publik (Peringkat, Pasar, Berita, Daftar Pos, CTF, Remember Card, penutup "Game belum di mulai", futsal) kini memakai satu gaya: latar biru dengan pita dan api bergerak, panel kaca (`bg-black/40` + blur), judul Bebas Neue, teks Outfit, aksen lime `#befe74`, merah muda `#ff8f8f`, dan oranye `#fa9f1f`. Komponen bersama ada di `components/display/display-stage.tsx`. Keterangan "terang" dan "bernuansa terminal" di bawah (khususnya CTF) tidak berlaku lagi; yang tetap: panggung 1920×1080, hanya baca, status selalu berupa teks.

> **Tambahan 17 Nov:** akun `display` juga mendapat layar **Display pasar** (indeks gabungan IHAI, indeks sektor, terbaik/terlemah, berita, transaksi terakhir; Figma `Layar publik — Display pasar`), bergilir dengan layar 5 tim teratas. Keduanya hanya baca. Tidak memuat saldo tim.

Satu halaman penuh layar, tanpa interaksi, **tanpa bilah atas dan laci**. Peringkat memakai pola baris daftar yang diperbesar. **Badge peringkat 1–5 adalah kolom tersendiri yang tetap** (elemen terpisah dari kartu), dan **kartu tim di sebelah kanannya adalah daftar yang bergeser dengan animasi** saat urutan berubah; badge tidak ikut bergerak, jadi warnanya mengikuti posisi, bukan tim. Isi: nama acara dan **5 tim teratas** (kartu, §3.6). Tidak ada ticker berita, lencana pembekuan, maupun status pasar. Dimuat ulang tiap ±5 detik lewat `get_leaderboard()`. Saat leaderboard dibekukan, layar menampilkan snapshot beku tanpa penanda apa pun; saat disembunyikan (`leaderboard_hidden`), tampilkan layar tunggu bertema.

> **Layar CTF (27 Nov):** `/display/ctf` adalah layar publik terpisah untuk kompetisi CTF (akun `display`, hanya baca, kini juga ikut bergilir di `/display` sesudah CTF dimulai; jam dan skor CTF tetap terpisah dari trading). Panggung 1920×1080 yang sama: papan skor seluruh tim yang bergeser halus saat urutan berubah, feed solve (First Blood disorot), T-MINUS, dan pengumuman terbaru; keadaan belum mulai, dijeda, selesai (juara disorot), dan papan skor dibekukan (lencana "SCOREBOARD DIBEKUKAN"; data publik berhenti di saat beku sampai admin membukanya). Tetap terang dan bernuansa terminal (font monospace, prompt `$`), tanpa latar hitam. Rincian: `docs/22-ctf.md`.

> **Workspace tim CTF (28 Nov):** `/ctf` untuk tim adalah satu terminal full layar (terang, monospace, tanpa latar hitam) untuk semua tipe soal; soal tampil sebagai window yang bebas digeser (maks 4) dan sidebar kecil di kanan memuat waktu, skor, hint soal aktif, dan rantai target. Semua aksi lewat perintah (`help`, `targets`, `open`, `flag`, `choose`, `hint`, ...); sidebar hanya tampilan (tanpa tombol buka soal atau hint). Di dasar ada bilah pengumuman yang selalu tampil (pengumuman terbaru langsung muncul tanpa mengetik `motd`); terminal berhenti di atasnya. Teks terminal berwarna seperti terminal sungguhan (hijau/biru/kuning/merah/cyan dari token terang yang ada). Di bawah 1024px sidebar menjadi tab Info dan window tampil penuh (bilah bawah Terminal / Soal / Info). Target sentuh tetap 44px; window bisa digeser dengan panah keyboard dan ditutup dengan Esc. Rincian: `docs/22-ctf.md`.

Catatan: `get_leaderboard()` mengembalikan juga saldo dan nilai aset tiap tim. Layar kini menampilkan nama, total, saldo, dan nilai aset; karena akun `display` bisa dibuka di jaringan, **anggap data itu bisa dilihat siapa pun yang memegang perangkatnya.** Karena itu akun `display` dipegang panitia.

## 3. Sketsa tata letak layar utama

### 3.0 Beranda (tim)

```
┌──────────────────────────────────────┐
┌─────────┬────────────────────────────┐
│ ◉ LOGO  │ RINGKASAN                  │
│ Beranda │ Halo, Tim Elang            │
│ Pos     │ Cek saldo dan baca berita… │
│ Pasar   │ ╔════════════════════════╗ │
│ Portofolio║ ◉ TOTAL            [👁] ║ │  ← kartu hero bergradasi biru
│ Riwayat │ ║ Rp 5.525.000           ║ │
│         │ ║ Saldo      Nilai aset  ║ │
│         │ ║ Rp 1.200.000 Rp 4.325.000║ │
│ ┌─────┐ │ ╚════════════════════════╝ │
│ │TE Tim Elang│ ┌────────────────────┐ │
│ │[Selesai]│  │ TETAP TERHUBUNG     │ │  ← kartu Berita DI BAWAH hero
│ └─────┘ │ │ Berita              │ │
│         │ │ [▲] Pasokan pangan… ›│ │  ← ikon, judul, 2 baris isi, waktu
│         │ │ [★] Layanan hiburan…›│ │
│         │ └────────────────────┘ │
└─────────┴────────────────────────────┘
```

Daftar berita memuat semua berita yang sudah tayang (terbaru di atas); efek tidak ditampilkan. Berita terbaru diberi lencana "Baru".

### 3.1 Pasar (tim, laptop trading)

```
┌──────────────────────────────────────────────┐
│ (sidebar kiri: menu + kartu akun [Selesai])  │  ← tanpa bilah atas
│ LANTAI PERDAGANGAN                           │
│ Pasar Langsung                               │  ← tanpa pil status pasar dan saldo
│ Temukan aset dan bangun portofolio.          │     (tanpa hitung mundur; tim tidak
│ [📰 Pasokan pangan terganggu ▾]              │      boleh tahu kapan harga berubah)
│ [🔍 Cari aset………………]            [⚙ filter]  │  ← berita terbaru, ketuk = isi penuh
│ ┌──────────────┐ ┌──────────────┐            │     (efek TIDAK ditampilkan)
│ │ [AP] Apple ▲+3,0%│ │ [NB] Nusabyte ▼−2,0%│  │  ← ubin + nama + chip perubahan
│ │ Rp 800.000   │ │ Rp 650.000   │            │  ← panah + teks, bukan hanya warna
│ │ ● stok 10 · punya 3 │ ● stok 4 · punya 0│ │  ← titik merah bila stok rendah
│ │ [  Beli  ]   │ │ [  Beli  ]   │            │  ← tidak pernah nonaktif
│ └──────────────┘ └──────────────┘            │
│ …                                            │
└──────────────────────────────────────────────┘
```

Kisi dua kolom di layar sempit, empat kolom di laptop lebar.

**Tombol Beli/Jual** dinonaktifkan hanya bila pasar tidak `open` atau aset disuspensi (alasannya tertulis di tombol dan di bawah panel). Untuk saldo, stok, dan batas pegang, tombol tetap aktif: penolakan terjadi **saat tim menekan tombol** dan alasannya ditampilkan di dalam panel (§3.2), sehingga angka maksimum tidak bocor lewat tombol yang mati.

### 3.2 Panel Beli/Jual (di halaman Pasar)

Kolom ketiga halaman Pasar (`/team/market`; model toko, docs/17). Tidak ada dialog konfirmasi terpisah: transaksi terjadi seketika dan hasilnya tampil di bawah tombol serta sebagai toast.

- Tab **Beli / Jual**; stepper **Jumlah unit** (−/+ atau ketik). Beli memakai **harga beli** (harga tayang); Jual memakai **harga jual** (tayang − selisih jual). Ringkasan: harga satuan, jumlah, total dibayar/diterima, dan (beli) saldo sesudah. Tombol berisi jumlah dan total ("Beli 2 unit · Rp 427.600").
- Isian jumlah tidak dibatasi di klien; petunjuk di bawah stepper menyebut maksimal yang terjangkau (saldo, stok, batas pegang) tanpa menolak isian. Database yang memutuskan.
- Setiap niat punya `request_id` sendiri; percobaan ulang atas isian yang sama memakai id yang sama sehingga tidak menggandakan transaksi.
- Bila database menolak, pesan Bahasa Indonesia dari tabel error ([04-rpc-contracts](04-rpc-contracts.md#7-error-code)) muncul di bawah isian, panel tetap terisi: `insufficient_cash` ("Saldo tidak cukup untuk N unit (maksimal M)."), `insufficient_stock` ("Stok pasar tinggal N unit."), `hold_cap_exceeded` ("Batas pegang N unit per aset ..."), `insufficient_holdings`, `asset_suspended`, `market_closed`.

### 3.3 Masuk laptop trading (`/kiosk`)

```
┌──────────────────────────────────────────────┐
│  CLASSMEET MARKET                            │
│   ┌──────────────────┐                       │
│   │ [pratinjau kamera] │  Scan QR untuk trading │
│   └──────────────────┘                       │
└──────────────────────────────────────────────┘
```

- `/kiosk` adalah satu-satunya halaman tim **tanpa** `AppShell` (tanpa laci dan menu): layar penuh, hanya logo, pratinjau kamera, dan status pasar.
- Halaman **selalu** menghapus sesi lama saat dibuka, lalu menyalakan kamera. QR terbaca sekali, login berjalan otomatis, tim langsung masuk ke Pasar. Bila gagal: "Kartu tidak dikenali. Coba lagi atau minta bantuan panitia." Setelah 5 kegagalan beruntun, tahan 10 detik.
- Tidak ada kolom nama, kata sandi, atau PIN. Layar tidak menampilkan nama laptop maupun status pasar.
- Nama laptop (mis. `laptop-3`) tetap diset sekali per perangkat di konfigurasi dan dikirim ke `log_kiosk_event` agar admin bisa menelusuri laptop mana yang dipakai; **tidak ditampilkan di layar**.
- Bila kamera ditolak/tidak ada: "Kamera tidak bisa dipakai. Pindah ke laptop lain atau hubungi panitia." Kamera memerlukan HTTPS (disediakan Cloudflare Tunnel).
- Kartu QR berisi **akun + rahasia** tim: cetak laminasi, jangan tampil di layar. Kehilangan kartu = kehilangan akses; meja bantuan mengganti kartu lewat rotasi ([08-operations](08-operations.md#8-rencana-darurat)).
- Penjaga memindai kartu yang sama untuk hadiah. Tidak ada input kode cadangan di UI; kartu rusak diganti lewat rotasi kartu.

### 3.4 Pindai dan beri hadiah (penjaga)

Dua keadaan pada **satu halaman** (form bukan halaman baru; ia muncul sebagai lembar di atas layar pindai). Saldo tim diambil dari `resolve_team_qr` ([04 §3.2](04-rpc-contracts.md)) dan dibaca **sekali saat QR terbaca**; angkanya tidak diperbarui selama form terbuka dan tidak dipakai untuk membatasi nominal.

```
KEADAAN 1 — SIAP PINDAI
┌────────────────────────────┐
│ Pos 3 · Merakit Buta  [●━] │  ← toggle buka/tutup pos, tanpa teks status
│ ┌────────────────────────┐ │     hijau = tersedia, merah = tutup
│ │      [ KAMERA ]        │ │
│ └────────────────────────┘ │
└────────────────────────────┘

KEADAAN 2 — FORM (setelah QR terbaca, di halaman yang sama)
┌────────────────────────────┐
│ ░░ kamera digelapkan ░░░░░░ │  ← overlay biru, halaman pindai tetap di belakang
│ ┌────────────────────────┐ │
│ │ ── (pegangan) ──        │ │  ← lembar dari bawah
│ │ TIM TERBACA            │ │
│ │ Tim Cakra              │ │
│ │ ┌────────────────────┐ │ │
│ │ │ Saldo tim saat ini │ │ │  ← saldo tim yang baru dipindai
│ │ │ Rp 930.000         │ │ │
│ │ └────────────────────┘ │ │
│ │ Nominal [ 300000     ] │ │
│ │ [ Kirim Rp 300.000 ]   │ │
│ │ [ Batal ]              │ │
│ └────────────────────────┘ │
└────────────────────────────┘
```

**Toggle pos.** Satu saklar tanpa tulisan status. Hijau (geser ke kanan) = pos tersedia, merah (geser ke kiri) = tutup. Karena tidak ada teks, saklar tetap harus bisa dibaca tanpa warna: posisi tombol bulat kiri/kanan berbeda, dan `aria-label` "Pos tersedia" / "Pos tutup" untuk pembaca layar. Perubahan meminta konfirmasi satu ketukan ("Tutup pos sementara?" / "Buka pos?"). Tidak ada kolom ketik kode, daftar hadiah sebelumnya, maupun indikator antrean di halaman ini.

Perilaku wajib:

1. **Form hilang segera saat "Kirim" ditekan** dan layar kembali ke Keadaan 1 dengan kamera aktif, siap memindai tim berikutnya. Tombol menampilkan nominal terformat (mis. "Kirim Rp 300.000") supaya nol berlebih mudah terbaca; tidak ada dialog konfirmasi tambahan dan tidak ada batas nominal (diputuskan).
2. Sebelum form ditutup, hadiah ditulis ke **antrean lokal** (`request_id` dibuat saat form muncul). Pengiriman berjalan di latar belakang, dengan percobaan ulang memakai `request_id` yang sama. Catatan (`p_note`) tidak dikirim dari UI.
3. Hasil diberi tahu lewat **toast**: "Rp 300.000 terkirim ke Tim Cakra" saat database menerima. **Saldo tim sudah bertambah saat toast muncul.**
4. Hadiah yang gagal permanen (mis. pos ditutup, game selesai) memunculkan toast **merah yang tetap tampil** dengan alasan dan tombol "Kirim ulang" sampai ditutup penjaga; tidak boleh hilang diam-diam.
5. Pindai ganda (QR yang sama terbaca dua kali beruntun) diabaikan selama form terbuka. Karena tidak ada penyaring di database, penjaga yang salah menekan dua kali dengan form baru menghasilkan dua hadiah; hanya `request_id` yang sama yang dijaga.
6. Nominal disaring ke bilangan bulat positif. Tidak ada tombol nominal cepat.

### 3.5 Daftar hadiah (admin)

Tidak ada antrean persetujuan. Halaman ini hanya **tampilan** untuk pengawasan sesudah kejadian:

```
┌──────────────────────────────────────────────────────┐
│ HADIAH TERBARU                     [Total per pos ▾]   │
├──────────────────────────────────────────────────────┤
│ 14:05  Tim Cakra ← Pos 3 (Rina)   Rp 300.000          │
│ 14:04  Tim Elang ← Pos 7 (Dimas)  Rp 5.000.000  ⚠    │  ← jauh di atas rata-rata pos
│ …                                    [ Koreksi saldo ] │
└──────────────────────────────────────────────────────┘
```

- Tampilkan 100 hadiah terbaru, total per pos dan per tim; tandai (⚠) hadiah yang lebih dari 3× rata-rata hadiah pos itu. Ini hanya penanda visual, bukan penahan.
- "Koreksi saldo" membuka `admin_adjust_cash` untuk tim itu (alasan wajib). Itu satu-satunya cara membatalkan hadiah yang salah.
- Daftar disegarkan lewat Realtime pada tabel `payouts` (cadangan polling 10 detik).
- Menutup game tidak lagi tertahan oleh hadiah.

### 3.6 Layar publik

Lima tim dengan **total tertinggi**. **Lima kartu tersusun ke bawah**, peringkat 1 di atas. **Badge peringkat (1–5) adalah kolom terpisah di kiri**, bukan bagian dari kartu, supaya kartu tim bisa **bergeser dengan animasi** saat urutan berubah sementara badge tetap di tempatnya. Di dalam tiap kartu, **nama tim di kiri**, dan **di sebelah kanannya** berjajar menyamping **Total, Saldo, dan Nilai aset**, masing-masing dengan angka tepat di bawah labelnya. Antar kolom diberi **jarak lebar** (space) sebagai pemisah; tanpa garis. Warna badge: 1 kuning, 2 biru muda, 3 oranye, **4 dan 5 abu-abu**.

```
┌────────────────────────────────────────────────────────────────────────┐
│  CLASSMEET MARKET                                                      │
├────────────────────────────────────────────────────────────────────────┤
│ [1]  ┌────────────────────────────────────────────────────────────┐ │
│      │ Tim Elang        Total            Saldo         Nilai aset  │ │
│      │                  4.820.000        1.200.000     3.620.000   │ │
│      └────────────────────────────────────────────────────────────┘ │
│ [2]  ┌────────────────────────────────────────────────────────────┐ │
│      │ Tim Cakra        Total            Saldo         Nilai aset  │ │
│      │                  4.115.000        1.000.000     3.115.000   │ │
│      └────────────────────────────────────────────────────────────┘ │
│  …   sampai peringkat 5; kolom badge tetap, kartu yang bergeser      │
└────────────────────────────────────────────────────────────────────────┘
```

- **Total** = saldo saat ini + nilai aset. **Nilai aset** = Σ unit × **harga tayang** saat ini tiap aset.
- Dasar angka: `get_leaderboard()` memakai harga tayang (`rank_price`, disalin dari `last_price`) untuk `holdings_value` dan `net_worth` ([03 §4](03-database.md#4-kalkulasi-net-worth)); peringkat dan pemenang akhir juga diurut menurut total ini. Layar mengambil seluruh hasil dan menampilkan 5 baris pertama.
- Font sangat besar, kontras tinggi, terbaca dari jauh. Tanpa elemen interaktif.

### 3.7 Panel status (admin)

Pusat kendali harian. Hanya memuat hal yang **harus ditekan atau dipantau**; isi kumpulan berita ada di §3.8 (terkunci setelah game dibuka).

```
┌──────────────────────────────────────────────┐
│ STATUS: ● OPEN  (hari 2, 14:05)              │
│ [ TUTUP PASAR ]  [ AKHIRI GAME ]             │  ← butuh konfirmasi; Buka pasar muncul bila paused/setup
│                                              │
│ KUMPULAN BERITA                              │
│  Siap 38 · boleh terbit 31 · terpakai 12     │
│  ⚠ Boleh terbit tinggal 5 (± dua jam)        │  ← kuning bila ≤ 6; merah bila 0 saat pasar buka
│                                              │
│ Leaderboard:  ☑ tampil   [ Bekukan sekarang ]│
└──────────────────────────────────────────────┘
```

Admin membuka pasar tiap pagi (08.00) dan menutupnya tiap malam (19.00) dengan **Buka pasar** / **Tutup pasar**; tidak ada jadwal otomatis, jadi **jangan lupa menutup** ([08-operations](08-operations.md#7-daftar-periksa-waktu)). **Akhiri game** hanya dipakai di akhir hari ketiga, setelah perubahan harga terakhir; bila masih ada berita live, database menolak dan pesan penolakannya tampil sebagai galat (tidak ada baris peringatan terpisah).

- **Kumpulan berita** adalah satu-satunya tempat admin melihat jumlah berita *siap / boleh terbit / terpakai*. Peringatan kuning bila *boleh terbit* ≤ 6 (± dua jam), merah bila 0 saat pasar buka (pasar akan diam).
- **Tidak ada tombol untuk menjalankan, mempercepat, atau menunda siklus berita.** Siklus sepenuhnya milik sistem (`pg_cron` tiap 10 detik). Bila `pg_cron` mati, perbaikannya ada di server ([08-operations](08-operations.md)), bukan di panel.
- Tidak ada hitung mundur berita, jeda siklus, maupun biaya transaksi di panel ini. Admin **tidak boleh tahu kapan harga berubah**; waktu itu hanya diketahui sistem.
- Sejak game dibuka, panel hanya memanggil `get_news_pool_status()` (jumlah saja). Isi dan urutan berita tidak terbaca admin.

### 3.8 Kumpulan berita (admin)

> **Tambahan 19 Nov:** papan Berita juga menampilkan kartu **Jenis berita siap terbit** (harga / bangkrut / suspensi / dividen, hanya jumlah) dan, **sebelum game dibuka**, **Cakupan event per aset** (30 aset × 3 jenis; aset yang kurang ditandai merah). Berita memuat 10–15 aset dan paling banyak satu event. Lihat [15-mesin-berita-v2](15-mesin-berita-v2.md).

> **Tambahan 19 Nov (2):** kartu "Kumpulan berita terkunci" punya tombol **Mulai ulang berita** (dengan konfirmasi) yang mengembalikan berita terpakai ke kumpulan; ini mengubah aturan §3.7 bahwa admin tidak punya tombol untuk berita.

> **Tambahan 21 Nov:** halaman Status Game punya kartu **Reset game** (konfirmasi dengan mengetik `RESET`) yang mengembalikan game ke keadaan sebelum dimulai: saldo semua tim Rp 0; transaksi, kepemilikan, hadiah pos, dividen, riwayat harga, grafik IHAI, dan daftar berita dihapus; harga dan stok aset kembali ke awal (aset bangkrut aktif lagi); berita kembali ke kumpulan; status `setup`. Tim, pos, aset, isi berita, pengaturan, dan log audit tidak diubah (`scripts/sql/game-reset.sql`).

> **Tambahan 21 Nov (2):** saat status `setup`, Status Game hanya menampilkan satu tombol **Mulai game** (menggantikan Buka pasar dan Akhiri game; memulai game dan berita dari awal), dan semua layar publik menampilkan "Game belum di mulai" (`DisplayGate`).

> **Tambahan 24 Nov:** halaman **Tim** dan **Pos** punya tombol **Hapus** per baris (garis merah, bahaya) dengan dialog konfirmasi yang menyebut nama tim/pos, bahwa akun login (dan kartu QR tim, atau akun penjaga) ikut hilang, dan bahwa ini tidak bisa dibatalkan; fokus awal di "Batal". **Hanya saat status game Setup**: saat Open, Paused, atau Finished tombol nonaktif, `title` dan teks merah di bawah tabel menjelaskan alasannya ("Hapus tim hanya bisa saat status game Setup. Status sekarang: Open. Reset game dari halaman Status Game untuk kembali ke Setup."). Status dibaca langsung (polling 5 dtk + Realtime `game_settings`, kunci query `admin/game` dipakai bersama halaman Status Game), jadi tombol menyala/mati sendiri saat status berubah; dialog yang sedang terbuka ikut menonaktifkan "Hapus" bila status berubah. Tim dengan saldo atau riwayat, dan pos yang pernah memberi hadiah, ditolak database dengan pesan yang mengarahkan ke Reset game. Setelah berhasil: toast, daftar disegarkan (`refresh()`), dicatat di Audit ("Tim dihapus: …" / "Pos dihapus: …"). Detail aturan: [04 §3.10](04-rpc-contracts.md#310-hapus-tim-dan-hapus-pos-admin).

> **Tambahan 8 Des (link masuk):** dialog **Ubah** pos/lomba punya bagian terakhir **Link masuk penjaga/PIC** (`components/admin/post-login-link.tsx`): status link (aktif, dibuat kapan, terakhir dipakai dan berapa kali), tombol **Buat link masuk / Buat link baru** (link lama langsung mati) yang menampilkan link + tombol **Salin** + **QR** sekali saja, dan **Cabut link**. Penjaga/PIC yang membuka link langsung masuk ke halamannya tanpa mengetik apa pun; link yang dicabut/diganti membawa ke `/login` dengan pesan.
> **Tambahan 26 Nov:**
> **Tambahan 26 Nov:** halaman **Tim** dan **Pos** punya tombol **Ubah** (ikon `Pencil`, garis netral) per baris. **Tim**: dialog satu kolom nama (2–40 huruf); saldo tetap lewat Koreksi saldo, anggota lewat dialog Anggota, QR/username tidak berubah, jadi kartu cetak tetap berlaku. **Pos/Lomba**: dialog nama game dan lokasi (nomor, jenis, dan akun penjaga/PIC tetap), ditambah bagian terpisah "Atur ulang kata sandi penjaga/PIC" (kata sandi baru min. 8 karakter; yang sedang masuk tetap sampai keluar). **Boleh di semua status game** (tidak seperti Hapus yang hanya saat Setup): ini hanya label, hadiah dan saldo terhubung lewat id. Tombol Simpan aktif hanya bila ada perubahan. Kolom aksi dilebarkan (Tim 252 px, Pos 176 px) supaya tombol tidak menutupi kolom lain. Audit: "Tim diganti nama: A → B", "Pos diubah: …", "Kata sandi akun … diatur ulang".

> **Tambahan 29 Nov (Submit):** pengumpulan lomba hari pertama pindah dari `/team/submit/*` ke **`/submit`**, di luar menu `/team` (dua item menu dihapus; alamat lama dialihkan oleh `next.config.ts`). `/submit` adalah rute publik dan statis dengan dua tombol besar, **Scratch** dan **Website**. Menekan salah satunya membuka `/submit/<lomba>`, yang meminta tim **memindai kartu QR** lebih dulu (pemindai bersama `components/auth/team-qr-scanner.tsx`, sama dengan /ctf): scan masuk sebagai tim, lalu server memasang cookie izin (`classmeet_submit_pass`, berisi id tim, httpOnly, 6 jam; `lib/submit/pass.ts`). **Scan wajib setiap masuk**: sesi tim yang sudah ada (mis. dari kiosk) tanpa izin ini tetap melihat pemindai. Peran lain (admin/penjaga/PIC) melihat pesan "halaman ini untuk akun tim". Bilah atas: tab Scratch/Website (pindah lomba tanpa scan ulang), nama tim, Keluar (hapus izin dan cabut sesi di perangkat itu). Catatan: scan mengganti tim yang sedang masuk di browser itu. Izin hanyalah konfirmasi tim (UX); data dijaga RPC `team_submit` dan RLS. **Form** sekarang memuat **Judul proyek** (2–100), **Deskripsi proyek** (10–5000, penghitung karakter, boleh beberapa baris), dan **Link karya** (30 Nov: kolom teks beberapa baris, satu atau lebih link satu per baris, tanpa validasi bentuk; hanya baris http(s) yang jadi tautan, selebihnya teks biasa); kolom terisi kiriman terakhir, tombol "Kirim ulang" aktif hanya bila ada perubahan; kiriman lama tanpa judul/deskripsi diminta dilengkapi. **Admin** `/admin/submissions`: SATU tabel, satu baris per tim, dengan kolom Scratch dan Website (judul kiriman atau "Belum mengirim") dan waktu kiriman terakhir. Di atas tabel ada SATU kartu kontrol: status (Dibuka, Ditutup, atau Sebagian dibuka), hitungan per lomba, unduh CSV per lomba, dan SATU tombol buka/tutup untuk kedua lomba (`admin_set_submissions_open`, satu transaksi; bila belum semua terbuka tombolnya "Buka pengumpulan" dan membuka semuanya, bila keduanya terbuka tombolnya "Tutup pengumpulan"). Menekan judul di sel lomba membuka halaman detail lomba itu (`/admin/submissions/<id tim>/website` atau `/scratch`, satu kartu besar dengan judul, deskripsi, link, jumlah kirim, dan waktu); tombol mata membuka pop up berisi kiriman terbaru tim itu di kedua lomba. Sel "Belum mengirim" tidak bisa ditekan. CSV per lomba punya kolom `judul` dan `deskripsi`. **Tim**: bilah atas `/submit` tanpa tab lomba, dan izin scan berlaku **per lomba** (cookie bernilai `<id tim>:<lomba>`, memindai untuk satu lomba menggantikan izin lomba lain), jadi pindah lomba berarti Keluar atau kembali ke `/submit` lalu scan ulang; mengetik alamat lomba lain tidak melewati scan.

> **Tambahan 29 Nov (Impor berita):** halaman **Berita** (sebelum game dibuka) punya tombol **Impor berita** di kartu Persiapan kumpulan. Dialog tiga langkah seperti impor CTF: pilih berkas CSV atau tempel dari spreadsheet (lalu opsi **Ganti kumpulan**, dengan konfirmasi), **pratinjau** (tidak menyimpan; jumlah per jenis, daftar berita, galat dan peringatan per baris), lalu impor dengan kotak centang **Langsung tandai siap** (aktif sejak awal). Format satu baris satu berita: `judul`, `isi`, `efek` (satu sel: `CV +10,8; GA -11,2; MI +3`), dan opsional `event` (Dividen/Suspensi/Bangkrut), `aset_event`, `nilai_event`; format dan aturan di `lib/news/import.ts`. Templat Google Sheets (tab Berita dengan dropdown, tab Aset berisi kode, tab Petunjuk) dan unduh templat CSV ada di dialog. Berkas besar dikirim bertahap (25 berita per batch, tiap batch atomik; judul yang sudah masuk dilewati sehingga impor yang terputus bisa diulang). Laporan Analisa Pasar ditulis di spreadsheet (kolom WAJIB `analisa_1` sampai `analisa_4`: ringkasan, ciri naik, ciri turun, catatan; maks. 1.500 huruf per paragraf) dan dipakai apa adanya. Aplikasi TIDAK lagi membuat laporan otomatis dari efek (dihapus 29 Nov). `{waktu}` diganti perkiraan sisa waktu saat dibeli; berita tanpa `{waktu}` hanya mendapat satu peringatan gabungan di pratinjau. Persen yang ditulis persis yang berlaku (tanpa pengali). **Hapus:** tiap berita draf/siap punya tombol ikon tempat sampah (konfirmasi menyebut judul), dan tombol **Hapus semua berita** di sebelah Impor berita (konfirmasi menyebut jumlah dan meminta mengetik HAPUS). Keduanya hanya sebelum game dibuka dan tidak menyentuh berita yang sedang tayang atau sudah berlaku.

> **Tambahan 24 Nov (2):** semua tombol di halaman **Tim** dan **Pos** (Tambah, Koreksi saldo, Lihat QR, Buka/Tutup pos, Hapus) kini tombol **ikon** lucide-react tanpa teks (`components/ui/icon-button.tsx`: `Plus`, `HandCoins`, `QrCode`, `DoorOpen`/`DoorClosed`, `Trash2`), masing-masing dengan **tooltip** (hover dan fokus keyboard) dan `aria-label` berisi nama tim/pos. Tombol nonaktif dibungkus `span` yang bisa difokus supaya tooltip tetap muncul; isinya alasan nonaktif (mis. alasan hapus diblokir).

> **Tambahan 23 Nov (Analisa Pasar):** Pasar punya kartu **Analisa Pasar** (kolom kanan, di atas panel Beli/Jual; tombol `secondary`) untuk membeli laporan analisa berita yang sedang tayang, dengan konfirmasi dan dialog laporan 4 bagian; Riwayat memuat baris "Analisa Pasar"; Aset (admin) punya kartu harga dan saklar yang tidak terkunci; Transaksi (admin) punya panel log pembelian tanpa isi laporan. Lihat [18](18-analisa-pasar.md).

> **Tambahan 19 Nov (3):** kartu "Berita saat ini" menampilkan **aset yang berubah dan persennya** (kolom Naik / Turun) plus event bila ada, dengan status "Belum berlaku" / "Sudah berlaku" (`admin_current_news_effects`, `scripts/sql/news-effects-admin.sql`). Waktu berlakunya tetap tidak ditampilkan. Ini mengubah aturan §3.7 (admin tidak tahu apa yang akan berubah). Sebelum game dibuka, tiap berita draf punya ringkasan "Lihat aset dan persen perubahannya".

> **Tambahan 24 Nov:** kartu "Berita saat ini" punya tombol **Lewati berita (untuk uji)** (dengan konfirmasi; muncul hanya bila ada berita berstatus "Belum berlaku"). Efek berita yang tayang langsung diterapkan lewat jalur mesin yang sama dan berita berikutnya tayang dengan jeda normal (`admin_skip_news`, `scripts/sql/news-skip.sql`). Admin tetap tidak memilih berita tertentu. Tanpa env pengaman; berlaku juga saat acara, jadi jangan diklik saat game sungguhan.

Berita **tidak dipilih dan tidak dijadwalkan admin**. Halaman ini punya dua wajah, tergantung `game_settings.started_at`:

**Sebelum game dibuka (persiapan).** Tampilan daftar: judul, status (draf / siap), jumlah aset terkena, tabel efek lengkap dengan pratinjau "Sesudah" (dihitung di klien dengan rumus yang sama dengan database), dan peringatan batas harga. Admin boleh menulis, menyunting, menandai siap, atau mengeluarkan berita dari kumpulan. Penulisan dan penandaan massal tetap lewat `scripts/import-news.ts` ([08](08-operations.md#2-setup-awal)); database menolak berita yang melanggar aturan efek (4–7 aset, tanpa aset ganda, maksimum ±70 %). Ringkasan di atas daftar: *ditargetkan ±220 siap*, jumlah siap sekarang, dan jumlah aman diterbitkan.

**Setelah game dibuka (terkunci).** Seluruh isi halaman diganti satu kartu informasi:

```
KUMPULAN BERITA TERKUNCI
Game sudah dimulai. Urutan dan waktu berita diatur sistem.
Siap 188 · terpakai 31 · sedang tayang 1
Harga tidak bisa diubah oleh siapa pun sampai game selesai.
```

- Angka dari `get_news_pool_status()` saja. **Tidak ada** daftar berita siap, judul berita berikutnya, tabel efek, ataupun hitung mundur: RLS menyembunyikan `news` dan `news_effects` dari admin sejak game dibuka.
- Berita yang sedang tayang tampil seperti di layar tim (judul dan isi dari `news_feed`), tanpa efek dan tanpa waktu perubahan harga.
- Tidak ada tombol "pilih sebagai berikutnya", "luncurkan", "percepat", atau "batalkan".

## 4. Status antarmuka

| Situasi | Perilaku |
|---------|----------|
| **Memuat** | Kerangka (skeleton) pada daftar, bukan spinner layar penuh |
| **Kosong** | Pesan jelas: "Kamu belum memiliki aset. Buka Pasar untuk mulai." |
| **Sesi hampir habis** | 30 detik terakhir: **banner di atas isi halaman** (tidak ada bilah atas di layar tim) berisi "Sesi segera berakhir. Sentuh layar untuk melanjutkan." dan hitung mundur berkedip |
| **Sesi habis** | Keluar otomatis ke `/kiosk`; panel Beli/Jual yang terbuka ditutup; transaksi bersifat atomik sehingga tidak ada yang setengah jadi |
| **Pasar tertutup** | Banner di atas; tombol Beli tetap aktif dan penolakan muncul saat Konfirmasi |
| **Pasar dijeda** | Banner "Pasar dijeda panitia", data tetap terlihat |
| **Aksi berjalan** | Tombol dinonaktifkan dan menampilkan "Memproses…" supaya tidak ditekan dua kali |
| **Sukses** | Toast singkat + saldo dan portofolio diperbarui |
| **Gagal** | Pesan Bahasa Indonesia dari tabel error ([04-rpc-contracts](04-rpc-contracts.md#7-error-code)), tombol "Coba lagi" memakai `request_id` yang sama jika penyebabnya jaringan |
| **Offline / koneksi putus** | Banner "Koneksi terputus, mencoba menyambung kembali…". Setelah tersambung, ambil ulang semua data |
| **Harga berubah (efek berita diterapkan)** | Sorot singkat pada angka dengan panah dan teks, bukan hanya warna |
| **Hadiah masuk** | Toast "Hadiah Rp 300.000 dari Pos 3 masuk" di akun tim; saldo dimuat ulang |
| **Berita baru** | Toast dan lencana pada ikon berita |
| **Saldo kurang / stok kurang / batas pegang** | Tombol Beli tetap aktif; penolakan dengan alasan muncul di dalam panel saat ditekan |

## 5. Realtime di sisi klien

- Semua peran berlangganan `assets`, `news_feed`, `game_settings` di layout peran. Tabel `news` hanya dibaca admin **sebelum game dibuka** (halaman persiapan); sesudahnya tidak ada polling `news`.
- `game_settings` memberi `state`. **Tidak ada klien yang menerima `effect_at`**, termasuk admin: setelah game dibuka tabel `news` tidak terbaca siapa pun lewat klien, dan hanya `news_feed` (judul, isi, waktu tayang) yang dilanggan. Hitung mundur berita tidak ada di UI mana pun.
- **Admin** juga berlangganan `payouts` (semua). **Penjaga** menerima hadiah posnya. **Tim** menerima hadiah miliknya dan, pada event itu, memuat ulang `get_my_summary()`.
- Saldo tim tidak datang lewat Realtime; ambil `get_my_summary()` saat dibuka, tiap ±10 detik, dan setelah event hadiah/transaksi.
- Layar publik: `get_leaderboard()` tiap ±5 detik (tanpa Realtime).
- Saat tab kembali aktif atau koneksi tersambung ulang, ambil ulang semua data penting. **Jangan menganggap Realtime tidak pernah terlewat.**

## 6. Aksesibilitas dan keterbacaan

- Target sentuh minimal **44 × 44 px**; tombol kirim dan tombol nominal penjaga lebih besar lagi.
- Kontras teks memenuhi WCAG AA, terutama di bawah sinar matahari. Uji dengan kecerahan layar penuh.
- Naik/turun harga dan status hadiah ditandai **ikon/teks** (▲ +3,0 % / ▼ −5,0 %; ✓ terkirim / ⏳ belum terkirim), tidak hanya hijau/merah, agar terbaca oleh buta warna.
- Hormati `prefers-reduced-motion`: animasi sorot harga dimatikan.
- Angka rupiah selalu dengan pemisah ribuan (`Rp 1.250.000`) dan font angka tabular agar sejajar.
- Bahasa antarmuka: Indonesia. Waktu: WIB, format 24 jam.
- Formulir memakai label yang terhubung, urutan fokus logis, dan keyboard numerik untuk input angka (`inputmode="numeric"`).
- Layar tim (laptop): teks dasar ≥ 18 px, jarak antar tombol cukup untuk layar sentuh maupun tetikus.
- Pemindai QR: minta izin kamera dengan penjelasan singkat; tidak ada jalur kode cadangan; kamera yang tidak berfungsi berarti ganti perangkat.

## 7. Komponen bersama

| Komponen | Dipakai di |
|----------|-----------|
| `MoneyText` (format rupiah) | Semua |
| `PriceChange` (panah + persen) | Pasar, portofolio |
| `NewsCountdown` (menuju `effect_at`) | **Hanya halaman berita admin.** Tidak dipakai di sisi tim, penjaga, atau layar publik |
| `NewsCurrentCard` / `NewsUpcomingList` / `NewsPoolStatus` | Admin berita |
| `MarketStatusBanner` | Layout tim, penjaga, admin |
| `AssetCard` (ubin + nama + chip perubahan, harga, stok, Beli) | Pasar, portofolio |
| `TradeDialog` | Pasar, portofolio |
| `QrScanner` + `PostToggle` + `PayoutSheet` (lembar form nominal dengan saldo tim) | Penjaga |
| `PayoutQueue` (lokal, dengan percobaan ulang; tanpa tampilan daftar) | Penjaga |
| `PayoutList` (tampilan saja) | Admin hadiah |
| `AppShell` (laci/sidebar + kartu akun dengan tombol Selesai/Keluar; bilah atas hanya untuk penjaga) | Layout tim, penjaga, admin |
| `PageHeader` (eyebrow, judul, subjudul, chip) | Semua halaman kecuali `/kiosk` dan `/display` |
| `HeroBalanceCard` (tiga angka + tombol mata, tanpa tombol lain) | Beranda tim |
| `ListRow` (ubin, dua baris teks, nilai/status, ›) | Berita, Riwayat, Daftar Pos, hadiah, peringkat |
| `StatusPill` / `StatChip` | Daftar Pos, kepala halaman, admin pos |
| `AssetTile` (ubin inisial) | Pasar, Portofolio, Riwayat |
| `EmptyState` | Portofolio, Riwayat, daftar kosong |
| `KioskScanner` | Halaman `/kiosk` |
| `SessionBanner` (strip kuning di atas isi + hitung mundur) | Layout tim, hanya di 30 detik terakhir |
| `LeaderboardScreen` (kolom `RankBadges` tetap + daftar `TeamRow` beranimasi) | Layar publik, admin |
| `NewsToast` / `NewsList` | Beranda, layout |
| `ConfirmDialog` | Aksi berbahaya admin |
| `DataTable` | Admin, riwayat |
| `RealtimeProvider` | Layout peran |

## 8. Hal yang sengaja tidak dibuat di versi 1

- Grafik harga interaktif lengkap. Cukup sparkline sederhana dari `price_history` jika sempat.
- Mode gelap. Diputuskan 17 Nov: hanya light, tanpa toggle tema.
- Notifikasi push ke perangkat admin. Notifikasi dalam aplikasi (lencana, judul tab, nada) cukup selama admin membuka halaman yang relevan.
- Antrean persetujuan hadiah (ACC) dan batas nominal: dihapus atas keputusan panitia.
