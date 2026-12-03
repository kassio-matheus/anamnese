#!/usr/bin/env bash
set -euo pipefail

if ! command -v initdb >/dev/null && command -v pg_config >/dev/null; then
  export PATH="$(pg_config --bindir):$PATH"
fi
for tool in initdb pg_ctl pdftotext; do
  if ! command -v "$tool" >/dev/null; then
    echo "Falta $tool. No Fedora, instale postgresql-server e poppler-utils." >&2
    exit 1
  fi
done

cluster=$(mktemp -d /tmp/anamnese-test.XXXXXXXX)
cleanup() {
  if [[ -f "$cluster/data/postmaster.pid" ]]; then
    pg_ctl -D "$cluster/data" -m immediate -w stop >/dev/null || return 1
  fi
  rm -rf -- "$cluster"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

initdb -D "$cluster/data" -U postgres -A trust --no-locale --encoding=UTF8 >/dev/null
if ! pg_ctl -D "$cluster/data" -l "$cluster/postgres.log" \
     -o "-c listen_addresses='' -k $cluster -p 5432" -w start >/dev/null; then
  cat "$cluster/postgres.log" >&2
  exit 1
fi

ANAMNESE_TEST_SOCKET="$cluster" node --test integration/api.js
