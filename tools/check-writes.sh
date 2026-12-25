#!/usr/bin/env bash
# Run generated writes against a scratch database in the disposable PostgreSQL
# from tools/compose.yml.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
compose="${1:-$root/tools/compose.yml}"
db="graphed_writes_$$"
work=$(mktemp -d "${TMPDIR:-/tmp}/graphed-writes.XXXXXX")
pg() { docker compose -f "$compose" exec -T pg psql -XqU postgres -v ON_ERROR_STOP=1 "$@"; }
cleanup() {
    pg -c "DROP DATABASE IF EXISTS $db WITH (FORCE)" || true
    rm -rf "$work"
}
trap cleanup EXIT
pg -c "CREATE DATABASE $db"
pg -d "$db" <<'SQL'
CREATE TYPE note_level AS ENUM ('LOW', 'HIGH');
CREATE TABLE notes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text NOT NULL UNIQUE,
    level note_level NOT NULL DEFAULT 'LOW',
    body_text text,
    tenant_id integer NOT NULL,
    locked boolean NOT NULL DEFAULT false,
    deleted_at timestamptz
);
CREATE TABLE entries (
    id uuid PRIMARY KEY,
    label text NOT NULL,
    owner_id bigint NOT NULL,
    editor text
);
SQL
mkdir "$work/site"
cp -r "$root"/{workspace.blood,package.lock,pkg,apps,examples} "$work"
cp -r "$root/site/engine" "$work/site"
cp "$root/tools/writes.blood.in" "$work/pkg/graphed/live_tests.blood"
cd "$work"
GRAPHED_WRITE_URL="postgres://postgres:postgres@127.0.0.1:15434/$db?sslmode=disable" \
    blood test -k "live generated writes" --engine native --show-output
