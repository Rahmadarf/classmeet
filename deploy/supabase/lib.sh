#!/usr/bin/env bash
# Fungsi bersama skrip deploy/supabase. Di-source, bukan dijalankan langsung.
# Tidak ada skrip di sini yang mencetak rahasia (kata sandi, JWT secret, service-role key).

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STACK="$HERE/stack"
DUMP="$HERE/dump"
# Versi berkas resmi Supabase self-hosted yang diuji (commit repo supabase/supabase, folder docker/).
STACK_PIN="f1e7e6e339173fbf41aaad1e2bbd9e5382924348"
# Layanan yang dipakai Classmeet. Storage, Edge Functions, imgproxy, dan pooler tidak dipakai (tidak ada
# bucket atau fungsi edge); tanpa mereka tumpukan jauh lebih ringan. Realtime juga TIDAK dipakai lagi (29 Nov): pemberitahuan
# perubahan data kini lewat LISTEN/NOTIFY Postgres + WebSocket `/ws` di dalam proses aplikasi (server/index.ts), hemat ~220 MiB RAM.
SERVICES=(db api-gw auth rest)
# Opsional, TIDAK jalan secara bawaan (profil "studio" di docker-compose.slim.yml): dasbor Studio dan postgres-meta.
# Skema diubah lewat SQL/psql, jadi tidak diperlukan. Nyalakan sewaktu-waktu dengan ./10-up.sh studio.
OPTIONAL_SERVICES=(meta studio)
# Opsional (profil "realtime"): Supabase Realtime lama, hanya bila perlu kembali ke cara lama. Nyalakan dengan ./10-up.sh realtime.
LEGACY_REALTIME_SERVICES=(realtime)
DB_CONTAINER="supabase-db"
# Role Postgres untuk pendengar LISTEN di aplikasi (scripts/sql/realtime-notify.sql): hanya boleh LOGIN dan terhubung.
LISTENER_ROLE="classmeet_listener"

die() { echo "Galat: $*" >&2; exit 1; }
info() { echo "==> $*"; }

need() {
  for c in "$@"; do command -v "$c" >/dev/null 2>&1 || die "perintah '$c' tidak ditemukan"; done
}

need_stack() {
  [ -f "$STACK/docker-compose.yml" ] || die "tumpukan belum disiapkan. Jalankan ./00-setup-stack.sh dulu."
  [ -f "$STACK/.env" ] || die "$STACK/.env tidak ada. Jalankan ./00-setup-stack.sh dulu."
}

# Ganti/isi KEY=VALUE di $STACK/.env tanpa mencetak nilainya.
set_env() {
  local key="$1" value="$2" file="$STACK/.env"
  if grep -q "^${key}=" "$file"; then
    # Pemisah '#' supaya URL aman; nilai tidak pernah mengandung '#'.
    sed -i.bak "s#^${key}=.*#${key}=${value}#" "$file" && rm -f "$file.bak"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}

# Baca satu nilai dari $STACK/.env (untuk dipakai di skrip, jangan dicetak bila rahasia).
get_env() {
  grep "^$1=" "$STACK/.env" | head -1 | cut -d= -f2- | sed 's/^"//; s/"$//'
}

dc() { (cd "$STACK" && docker compose "$@"); }

# psql di dalam kontainer database lokal sebagai supabase_admin (superuser; dibutuhkan untuk memuat data).
local_psql() { docker exec -i "$DB_CONTAINER" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 "$@"; }

# Pastikan role pendengar LISTEN ada dan kata sandinya sama dengan LISTENER_PASSWORD di stack/.env (dibuat acak sekali, tidak pernah
# dicetak). Sandi disalurkan lewat variabel psql supaya tidak muncul di daftar proses.
ensure_listener_role() {
  local pw; pw="$(get_env LISTENER_PASSWORD || true)"
  if [ -z "$pw" ]; then
    need openssl
    pw="$(openssl rand -hex 24)"
    set_env LISTENER_PASSWORD "$pw"
  fi
  local_psql -q -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname = '$LISTENER_ROLE') then create role $LISTENER_ROLE login nosuperuser nocreatedb nocreaterole noinherit nobypassrls; end if; end \$\$;" >/dev/null
  printf '%s' "alter role $LISTENER_ROLE password :'pw'" | local_psql -q -v "pw=$pw" >/dev/null
}

# Pasang trigger NOTIFY (scripts/sql/realtime-notify.sql) bila tabelnya sudah ada; pada database kosong (sebelum restore) dilewati dan
# dipasang oleh 30-restore-local.sh / 85-import-bundle.sh. Idempoten.
apply_realtime_triggers() {
  if [ "$(local_psql -Atq -c "select to_regclass('public.payouts') is not null")" = "t" ]; then
    info "Memasang pemberitahuan perubahan data (LISTEN/NOTIFY) ..."
    local_psql -q < "$HERE/../../scripts/sql/realtime-notify.sql" >/dev/null
  else
    echo "    (tabel aplikasi belum ada; trigger NOTIFY dipasang sesudah restore/impor)"
  fi
}

# Jalankan perintah klien Postgres 17 terhadap DB cloud. Alamat (berisi kata sandi) lewat variabel lingkungan
# kontainer, tidak muncul di daftar proses atau riwayat shell.
cloud_pg() {
  [ -n "${CLOUD_DB_URL:-}" ] || die "CLOUD_DB_URL belum diisi (lihat README, bagian 'Dump dari cloud')."
  docker run --rm -i -e CLOUD_DB_URL postgres:17 "$@"
}
