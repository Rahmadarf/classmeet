#!/usr/bin/env bash
# Jalankan layanan Supabase yang dipakai Classmeet dan tunggu sampai database sehat.
#   ./10-up.sh            jalankan (HTTP; gerbang API di port 8000; hanya untuk mencoba di satu laptop)
#   ./10-up.sh --tunnel   jalankan dengan Cloudflare Tunnel (butuh internet; lihat README, bagian Cloudflare Tunnel)
#   ./10-up.sh --server   seperti --tunnel, ditambah aplikasi Classmeet sebagai kontainer di port 8111 (server sekolah)
#   ./10-up.sh down       hentikan semuanya, termasuk Studio bila sedang menyala (data tetap di stack/volumes/db/data)
#   ./10-up.sh logs       ikuti log
#   ./10-up.sh studio       nyalakan Studio + postgres-meta sewaktu-waktu (opsional; TIDAK jalan di mode lain)
#   ./10-up.sh studio-down  matikan Studio + postgres-meta saja
#   ./10-up.sh realtime       nyalakan Supabase Realtime lama (opsional; TIDAK dipakai aplikasi lagi sejak 29 Nov)
#   ./10-up.sh realtime-down  matikan Realtime lama
# Bawaan hanya 4 layanan inti: db api-gw auth rest (+ cloudflared / app sesuai mode). Pemberitahuan perubahan data memakai
# LISTEN/NOTIFY Postgres + WebSocket /ws di proses aplikasi (server/index.ts), bukan Realtime. Studio dan meta diberi profil
# "studio" oleh docker-compose.slim.yml, yang juga melepas dependensi api-gw ke studio (lihat berkas itu).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
need docker
need_stack

# Overlay ringan (studio/meta berprofil, api-gw tidak menunggu studio) harus selalu ikut di COMPOSE_FILE. Disalin dari sini
# tiap kali jalan, jadi stack/ boleh dibuat ulang oleh 00-setup-stack.sh.
SLIM_FILE="docker-compose.slim.yml"
cp "$HERE/$SLIM_FILE" "$STACK/$SLIM_FILE"
ensure_slim() {
  local cf; cf="$(get_env COMPOSE_FILE)"
  case ":$cf:" in
    *":$SLIM_FILE:"*) ;;
    *) if [ -z "$cf" ]; then cf="docker-compose.yml"; fi
       set_env COMPOSE_FILE "${cf/docker-compose.yml/docker-compose.yml:$SLIM_FILE}" ;;
  esac
}

MODE="${1:-up}"
case "$MODE" in
  down) ensure_slim; dc --profile '*' down --remove-orphans; exit 0 ;;   # --profile '*': Studio/meta yang dinyalakan manual ikut dimatikan
  logs) ensure_slim; dc logs -f --tail 100 "${SERVICES[@]}"; exit 0 ;;
  studio)
    ensure_slim
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$DB_CONTAINER" 2>/dev/null || echo none)" = "healthy" ] \
      || die "database belum sehat. Jalankan ./10-up.sh (atau --tunnel) dulu."
    info "Menyalakan Studio + postgres-meta (opsional) ..."
    dc up -d --wait "${OPTIONAL_SERVICES[@]}"
    echo "Studio: $(get_env SUPABASE_PUBLIC_URL)/  (HTTP Basic: DASHBOARD_USERNAME / DASHBOARD_PASSWORD di stack/.env)"
    case ":$(get_env COMPOSE_FILE):" in
      *docker-compose.tunnel.yml*)
        echo "PERINGATAN: tunnel aktif. Rute '/' gerbang API menuju Studio, jadi Studio ikut terjangkau lewat alamat api.<domain>" \
             "(hanya dijaga kata sandi dasbor). Matikan setelah selesai: ./10-up.sh studio-down" ;;
    esac
    exit 0 ;;
  studio-down) ensure_slim; dc rm -sf "${OPTIONAL_SERVICES[@]}"; exit 0 ;;
  realtime)
    ensure_slim
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$DB_CONTAINER" 2>/dev/null || echo none)" = "healthy" ] \
      || die "database belum sehat. Jalankan ./10-up.sh (atau --tunnel) dulu."
    info "Menyalakan Supabase Realtime lama (opsional) ..."
    dc up -d --wait "${LEGACY_REALTIME_SERVICES[@]}"
    exit 0 ;;
  realtime-down) ensure_slim; dc rm -sf "${LEGACY_REALTIME_SERVICES[@]}"; exit 0 ;;
  up|--tunnel|--server) ;;
  --https) die "mode HTTPS LAN (Caddy) sudah dihapus; pakai --tunnel (Cloudflare Tunnel). Lihat README." ;;
  *) die "pilihan: up | --tunnel | --server | down | logs | studio | studio-down | realtime | realtime-down" ;;
esac

# COMPOSE_FILE disetel ulang di SETIAP mode, supaya sisa mode sebelumnya (tunnel/app) tidak terbawa ke mode `up` biasa.
set_env COMPOSE_FILE "docker-compose.yml:$SLIM_FILE"

if [ "$MODE" = "--tunnel" ] || [ "$MODE" = "--server" ]; then
  [ "$(get_env SUPABASE_PUBLIC_URL | cut -c1-8)" = "https://" ] \
    || die "SUPABASE_PUBLIC_URL harus https://api.<domain>. Jalankan ./55-tunnel-env.sh app.<domain> api.<domain>."
  [ -n "$(get_env TUNNEL_TOKEN)" ] || die "TUNNEL_TOKEN belum diisi di stack/.env (lihat README, bagian Cloudflare Tunnel)."
  cp "$HERE/docker-compose.tunnel.yml" "$STACK/docker-compose.tunnel.yml"
  set_env COMPOSE_FILE "docker-compose.yml:$SLIM_FILE:docker-compose.tunnel.yml"
  # Kontainer Caddy lama (mode HTTPS LAN yang sudah dihapus), bila masih ada, dihentikan supaya tidak menahan port 443/3443.
  docker stop supabase-caddy >/dev/null 2>&1 || true
  SERVICES+=(cloudflared)
fi

if [ "$MODE" = "--server" ]; then
  [ -f "$HERE/../../.env.local" ] || die ".env.local aplikasi belum ada di akar repo (lihat README, bagian Server sekolah)."
  cp "$HERE/docker-compose.app.yml" "$STACK/docker-compose.app.yml"
  set_env COMPOSE_FILE "docker-compose.yml:$SLIM_FILE:docker-compose.tunnel.yml:docker-compose.app.yml"
  SERVICES+=(app)
fi

if [ "$MODE" = "--server" ]; then
  # NEXT_PUBLIC_* dipanggang saat build, sedangkan .env.local tidak masuk image (.dockerignore): salin kunci publik VAPID ke stack/.env agar
  # compose meneruskannya sebagai build arg. Nilainya publik (bukan VAPID_PRIVATE_KEY). Kosong di .env.local = alarm push mati.
  vapid_pub="$(grep -E '^NEXT_PUBLIC_VAPID_PUBLIC_KEY=' "$HERE/../../.env.local" | tail -1 | cut -d= -f2- | sed 's/^"//; s/"$//' || true)"
  if [ -n "$vapid_pub" ]; then set_env NEXT_PUBLIC_VAPID_PUBLIC_KEY "$vapid_pub"
  else info "PERINGATAN: NEXT_PUBLIC_VAPID_PUBLIC_KEY belum diisi di .env.local; alarm push guard tidak akan aktif."; fi
  info "Membangun image aplikasi (pertama kali beberapa menit) ..."; dc build app
fi

# Mode tanpa tunnel/server: kontainer cloudflared/app sisa dari mode sebelumnya dihentikan (bukan lagi bagian COMPOSE_FILE).
[ "$MODE" = "up" ] && docker stop supabase-cloudflared >/dev/null 2>&1 || true
[ "$MODE" = "--tunnel" ] || [ "$MODE" = "up" ] && docker stop classmeet-app >/dev/null 2>&1 || true

# Studio/meta sisa (mis. dari tumpukan lama atau ./10-up.sh studio) dihentikan: mode ini tidak menjalankannya.
if [ -n "$(docker ps -q --filter name='^supabase-(studio|meta)$' 2>/dev/null)" ]; then
  info "Menghentikan Studio + meta yang masih menyala (nyalakan lagi bila perlu: ./10-up.sh studio) ..."
  dc rm -sf "${OPTIONAL_SERVICES[@]}" >/dev/null
fi

# Realtime lama sisa (kontainer dari tumpukan sebelum 29 Nov) dihentikan: aplikasi memakai LISTEN/NOTIFY + /ws.
if [ -n "$(docker ps -q --filter name='^realtime-dev.supabase-realtime$' 2>/dev/null)" ]; then
  info "Menghentikan Supabase Realtime lama yang masih menyala (tidak dipakai lagi; ./10-up.sh realtime bila perlu) ..."
  dc rm -sf "${LEGACY_REALTIME_SERVICES[@]}" >/dev/null
fi

# LISTENER_PASSWORD harus ada di stack/.env SEBELUM compose dijalankan (mode --server membacanya untuk kontainer app).
if [ -z "$(get_env LISTENER_PASSWORD || true)" ]; then need openssl; set_env LISTENER_PASSWORD "$(openssl rand -hex 24)"; fi

info "Menjalankan: ${SERVICES[*]} (pertama kali mengunduh image, bisa beberapa GB) ..."
dc up -d "${SERVICES[@]}"

info "Menunggu database sehat ..."
for _ in $(seq 1 60); do
  state="$(docker inspect -f '{{.State.Health.Status}}' "$DB_CONTAINER" 2>/dev/null || echo none)"
  [ "$state" = "healthy" ] && break
  sleep 2
done
[ "$(docker inspect -f '{{.State.Health.Status}}' "$DB_CONTAINER" 2>/dev/null || echo none)" = "healthy" ] \
  || die "database belum sehat. Lihat: ./10-up.sh logs"

info "Role pendengar LISTEN dan trigger NOTIFY ..."
ensure_listener_role
apply_realtime_triggers

dc ps
echo
echo "Aplikasi di laptop (npm run dev / npm start) perlu REALTIME_DB_URL di .env.local: ./50-app-env.sh --realtime >> ../../.env.local"
echo "Berikutnya: dump dari cloud (./20-dump-cloud.sh) lalu ./30-restore-local.sh"
