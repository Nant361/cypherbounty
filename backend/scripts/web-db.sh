#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
base="$HOME/.local/share/cipherbounty/web-db"
data="$base/pgdata"
port=5497

if [[ -n "${CIPHERBOUNTY_DATABASE_URL:-}" ]]; then
  [[ ${1:-start} == start ]] || { echo "Only the private local cluster can be stopped here."; exit 1; }
  exec node --import tsx backend/scripts/migrate-web.mjs
fi

if [[ ${1:-start} == stop ]]; then
  exec pg_ctl -D "$data" stop -m fast
fi
mkdir -p "$base"
if [[ ! -f "$data/PG_VERSION" ]]; then
  initdb --no-instructions --encoding=UTF8 --locale=C -A peer --auth-host=reject -D "$data"
fi
if ! pg_ctl -D "$data" status >/dev/null; then
  pg_ctl -D "$data" -l "$base/postgres.log" -o "-k '$base' -p $port -c listen_addresses='' -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0" -w start
fi
exec node --import tsx backend/scripts/migrate-web.mjs
