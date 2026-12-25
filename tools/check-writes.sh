#!/usr/bin/env bash
# Run generated writes, filters, orders and cursor pages against a scratch database in the disposable stack
# started by tools/start-local.sh. The seeded database is never touched.
set -euo pipefail
compose="${1:?Pass the compose.yml printed by tools/start-local.sh}"
root=$(cd "$(dirname "$0")/.." && pwd)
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
CREATE TABLE books (
    book_id bigint PRIMARY KEY,
    shelf integer NOT NULL,
    title varchar(40) NOT NULL,
    rating double precision,
    level note_level,
    added timestamptz,
    owner_id uuid NOT NULL,
    hidden_rank integer,
    next_id bigint,
    deleted_at timestamptz
);
-- Few distinct values, so that pages have to break ties and cross nulls.
INSERT INTO books SELECT n, n % 3, 'Book ' || n % 7,
    CASE WHEN n % 4 > 0 THEN (n % 5) / 3.0 END,
    CASE WHEN n % 5 > 0 THEN (ARRAY['HIGH', 'LOW'])[n % 2 + 1]::note_level END,
    CASE WHEN n % 6 > 0 THEN timestamptz '2026-01-01 00:00:00.000001+02' + (n % 4) * interval '1 microsecond' END,
    ('00000000-0000-0000-0000-00000000000' || n % 3)::uuid, n % 2,
    CASE WHEN n % 6 > 0 THEN n + 3 END,
    CASE WHEN n > 40 THEN now() END
FROM generate_series(1, 45) n;
CREATE TABLE book_links (from_id bigint NOT NULL, to_id bigint NOT NULL, PRIMARY KEY (from_id, to_id));
INSERT INTO book_links SELECT a, b FROM generate_series(1, 6) a, generate_series(1, 45) b WHERE b % a = 0 AND b > a;
UPDATE books SET title = '100%_"a\b'' ÄÖ' WHERE book_id = 9;
SQL
cp -r "$root"/{workspace.blood,package.lock,pkg,apps,examples} "$work"
cp "$root/tools/writes.blood.in" "$work/pkg/graphed/live_tests.blood"
cp "$root/tools/queries.blood.in" "$work/pkg/graphed/live_query_tests.blood"
cd "$work"
GRAPHED_WRITE_URL="postgres://postgres:postgres@127.0.0.1:15434/$db?sslmode=disable" \
    blood test -k "live generated" --engine native --show-output
