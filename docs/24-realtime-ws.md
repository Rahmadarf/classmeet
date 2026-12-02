# 24. Pemberitahuan perubahan data: LISTEN/NOTIFY + WebSocket `/ws`

Sejak 29 Nov Supabase Realtime (kontainer `realtime-dev.supabase-realtime`, ~220 MiB RAM dan detak CPU) diganti dengan server WebSocket
ringan di dalam proses aplikasi. Layanan Supabase di Docker tinggal `db`, `api-gw`, `auth`, `rest` (+ `cloudflared`/`app` sesuai mode).

## 1. Aliran

```
UPDATE/INSERT di Postgres (RPC, pg_cron: process_news_cycle, process_market_cycle)
  └─ trigger classmeet_notify_*  →  pg_notify('classmeet_events', {"t","e","tid?","nid?"})   (kirim saat COMMIT)
       └─ server/index.ts: SATU koneksi pg (role classmeet_listener) LISTEN  →  RealtimeHub
            └─ WebSocket /ws (port aplikasi yang sama)  →  browser: useRealtime → invalidateQueries / refresh
```

Notifikasi hanyalah SINYAL. Data asli tetap diambil browser lewat PostgREST/RPC dengan JWT + RLS, dan polling TanStack Query tetap jadi
cadangan. Jadi WebSocket yang mati hanya membuat pembaruan jatuh ke polling.

## 2. Database (`scripts/sql/realtime-notify.sql`, uji `test-realtime-notify.sql`)

| Tabel | Trigger | Payload |
| --- | --- | --- |
| `assets`, `game_settings`, `posts` | per pernyataan | `{"t","e"}` |
| `payouts` | per baris | `{"t","e","tid": team_id}` |
| `gamble_rounds`, `gamble_entries`, `gamble_cards`, `gamble_picks` | per pernyataan (`judi-cards.sql`) | `{"t":"gamble","e"}`: sinyal saja; layar kartu `/display/judi` mengambil keadaan lewat `gamble_display`. Tanpa data kartu, bid, atau saldo; semua peran yang sudah masuk boleh berlangganan |
| `news_feed` | per baris | `{"t","e","nid": news_id}` |

- TRUNCATE `payouts` dan `news_feed` juga dikabarkan.
- Payload tidak pernah memuat saldo, nominal, `qr_token`, `effect_at`, judul, atau isi berita (diuji). Klien yang butuh judul berita mengambilnya
  lewat PostgREST dengan `nid`.
- Notifikasi kembar dalam satu transaksi digabung Postgres, dan trigger per pernyataan membuat `process_news_cycle` yang mengubah banyak baris
  `assets` menghasilkan satu notifikasi. Server menambah jendela penggabungan 100 ms.
- Role `classmeet_listener`: LOGIN dan CONNECT saja (tanpa hak tabel; `LISTEN` tidak membutuhkannya). Sandinya acak, dibuat `10-up.sh`, ada di `stack/.env`
  (`LISTENER_PASSWORD`), tidak pernah di SQL atau image.
- Trigger di skema `public`, jadi ikut dump/restore dan bundel export/import; `40-verify.sh` mengabaikan trigger/fungsi `classmeet_notify*` saat membandingkan dengan cloud.

## 3. Server (`server/index.ts`, `lib/realtime/*`)

- Satu proses Node.js: Next.js + `ws` di port yang sama. `/ws` ditangani di sini; upgrade lain (HMR Next di dev) tetap ditangani Next (`httpServer`).
  `proxy.ts` melewati `/ws`.
- `npm run dev` = server kustom (dev, HMR jalan); `npm run dev:next` = `next dev` biasa (tanpa WebSocket, polling); `npm run start:next` dan `npm start` = produksi.
  Kontainer `app` menjalankan `tsx server/index.ts`.
- `PgListener`: sambung ulang otomatis dengan backoff (1, 2, 5, 10, 30 dtk), cek hidup `select 1` tiap 30 dtk. Database mati tidak mematikan aplikasi. Setelah
  tersambung ULANG, server mengirim `resync` ke semua klien (notifikasi mungkin terlewat) dan klien mengambil ulang semua data aktif.
- `RealtimeHub`: auth, izin, penyaring tim, penggabungan, detak `hb` + ping WebSocket tiap 25 dtk (klien yang tidak membalas diputus), maks. 2.000 koneksi, pesan maks. 16 KB.
- Variabel: `REALTIME_DB_URL`, `SUPABASE_INTERNAL_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (hanya untuk membaca `profiles.role`).

## 4. Keamanan WebSocket (pengganti RLS Realtime)

1. Pesan pertama `auth` berisi token akses Supabase. Server memvalidasinya ke GoTrue (`/auth/v1/user`) lalu membaca peran dari `profiles` (kunci service; tanpa `JWT_SECRET`).
   Tanpa auth dalam 10 dtk, atau token tidak sah: koneksi ditutup (4401). Hasil di-cache 60 dtk per token; token diperbarui dikirim ulang oleh klien.
2. Izin langganan (`canSubscribe`):
   - `payouts`: tim hanya dengan penyaring `team_id` miliknya; tanpa penyaring hanya admin, penjaga, dan PIC. Pelanggaran: `forbidden`.
   - `assets`, `news_feed`, `game_settings`, `posts`: semua peran yang sudah masuk (RLS tabel ini memang terbuka).
3. Server hanya meneruskan event yang cocok dengan langganan klien, sehingga hadiah tim A tidak pernah sampai ke tim B (diuji dengan akun sungguhan).

## 5. Klien (`lib/realtime/client.ts`, `lib/query/use-realtime.ts`)

- Satu koneksi bersama per tab; langganan dikelompokkan dalam satu pesan `sub`; koneksi ditutup 5 dtk setelah pendengar terakhir pergi.
- Putus → sambung ulang dengan backoff + acak; tersambung kembali (atau `resync` dari server) → `queryClient.invalidateQueries()`. Tanpa pesan 70 dtk (server mengirim `hb` tiap 25 dtk) → dianggap mati dan disambung ulang.
- Kontrak `useRealtime(name, listeners, enabled)` dipertahankan. Perubahan: `onEvent` menerima `{ table, eventType, tid?, nid? }` (bukan baris basis data).
  Toast "Berita baru" dan "Hadiah masuk" kini mengambil judul/nominal lewat PostgREST.

## 6. Menguji

- Tes unit: `lib/realtime/*.test.ts` (protokol, hub, pendengar pg, klien, autentikator).
- SQL: `scripts/sql/test-realtime-notify.sql` (rollback).
- Nyata terhadap Docker: `REALTIME_DB_URL=$(deploy/supabase/50-app-env.sh --realtime | cut -d= -f2-) npx tsx scripts/realtime-notify-check.mts` (isi dan jumlah NOTIFY),
  lalu dengan server jalan `npx tsx scripts/realtime-ws-check.mts [http://localhost:3000]` (WebSocket, izin, penyaring tim; membuat dan menghapus akun uji).
