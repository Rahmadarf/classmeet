# 27. Suara berita lewat speaker sekolah (TTS)

Berita yang baru tayang dibacakan otomatis lewat speaker sekolah. Satu komputer pemutar membuka `/display/suara` dan disambungkan ke mixer/PA;
tidak ada model suara di server sekolah.

## Cara kerja

```
berita terbit (news_feed) ──WebSocket/polling──▶ /display/suara (komputer pemutar)
                                                     │  chime + minta tiap bagian
                                                     ▼
                                   GET /api/tts/news/<id>?part=<n>  (hanya akun display/admin)
                                                     │  teks → bagian (lib/tts/prepare.ts)
                                                     ▼
                         cache disk .tts-cache/<hash>.mp3 ──(belum ada)──▶ perintah `edge-tts` ──▶ layanan suara Microsoft Edge
```

- Teks dipecah per bagian (judul, lalu paragraf); bagian pertama bisa diputar sebelum sisanya selesai. Angka, rupiah, persen, dan singkatan dieja
  (`lib/tts/prepare.ts`, teruji).
- Hasil disimpan per teks di `.tts-cache/` (kunci = suara + kecepatan + teks). Berita yang sama tidak diminta dua kali dan bisa diputar ulang
  tanpa internet. Folder ini di-ignore git; di server ia hidup di dalam kontainer aplikasi (hilang bila kontainer dibuat ulang, tidak masalah:
  dibuat lagi saat dibutuhkan).
- Hanya selama game `open`. Berita yang sudah ada saat halaman dibuka tidak dibacakan. Antrean maksimal 5; berita yang basi (>3 menit) dibuang.
- Halaman punya tombol **Aktifkan suara** (kebijakan autoplay browser), **Tes suara** (membacakan berita terakhir), dan **Matikan pembacaan**.

## Memasang

- **Server sekolah:** `Dockerfile` memasang `edge-tts` di image aplikasi (`EDGE_TTS_BIN=/opt/edge-tts/bin/edge-tts`). Bangun ulang image
  (`./10-up.sh --server`). Belum diuji di server sekolah.
- **Laptop (dev):**

  ```bash
  python3 -m venv .tts-venv && .tts-venv/bin/pip install edge-tts
  ```

  lalu `EDGE_TTS_BIN=.tts-venv/bin/edge-tts` di `.env.local`.
- Tanpa `edge-tts` aplikasi tetap jalan; halaman suara menampilkan peringatan dan berita hanya ditandai chime.

| Env | Bawaan | Arti |
|---|---|---|
| `EDGE_TTS_BIN` | `edge-tts` | perintah edge-tts |
| `TTS_VOICE` | `id-ID-ArdiNeural` | suara (laki-laki); perempuan: `id-ID-GadisNeural` |
| `TTS_RATE` | `+0%` | kecepatan bicara |
| `TTS_CACHE_DIR` | `.tts-cache` | folder cache MP3 |
| `TTS_TIMEOUT_MS` | `40000` | batas waktu satu bagian |

## Risiko (baca sebelum hari-H)

- **edge-tts bukan layanan resmi.** Microsoft tidak menjanjikan apa pun dan pernah mengubah protokolnya (token `Sec-MS-GEC` v2) sampai pustaka
  npm `edge-tts-universal` 1.4.0 ditolak dengan HTTP 403; paket Python `edge-tts` (dipakai di sini) mengikuti perubahan itu. Bila suatu hari berhenti
  jalan: `pip install -U edge-tts` (di image: bangun ulang) atau ganti mesin lewat `Runner` di `lib/tts/synth.ts`.
- **Butuh internet** pada saat bagian berita yang BELUM pernah dibacakan diminta (±3-5 detik per bagian). Jeda ini tertutup chime hanya untuk
  bagian pertama; bagian berikutnya diambil sambil bagian sebelumnya diputar.
- Teks berita dikirim ke layanan Microsoft. Jangan taruh data pribadi di isi berita.
- Cadangan terkuat (belum ada alatnya): mengisi cache untuk semua berita sebelum acara, supaya hari-H tidak bergantung pada layanan itu. Sekarang
  cache hanya terisi untuk berita yang sudah pernah dibacakan (mis. lewat **Tes suara**).
