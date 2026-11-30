#!/usr/bin/env bash
# Cetak baris .env.local untuk aplikasi (URL + anon key, keduanya PUBLIK). Tidak pernah mencetak service-role key.
#   ./50-app-env.sh          cetak dua baris NEXT_PUBLIC_*
#   ./50-app-env.sh --url    cetak URL saja
#   ./50-app-env.sh --realtime  cetak REALTIME_DB_URL untuk aplikasi yang jalan di laptop (host loopback; BERISI kata sandi
#                               pendengar, jadi hanya untuk .env.local yang tidak masuk git)
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
need_stack
URL="$(get_env SUPABASE_PUBLIC_URL)"
case "${1:-}" in
  --url) echo "$URL" ;;
  --realtime) echo "REALTIME_DB_URL=postgresql://classmeet_listener:$(get_env LISTENER_PASSWORD)@127.0.0.1:${DB_HOST_PORT:-54322}/postgres" ;;
  "") echo "NEXT_PUBLIC_SUPABASE_URL=$URL"; echo "NEXT_PUBLIC_SUPABASE_ANON_KEY=$(get_env ANON_KEY)" ;;
  *) die "pilihan: --url | --realtime" ;;
esac
