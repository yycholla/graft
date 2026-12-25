#!/usr/bin/env bash
# Run generated writes, filters, orders and pages against a scratch database in
# the disposable PostgreSQL from tools/compose.yml. The arguments are another
# compose file and part of the names of the tests to run.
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

-- For tools/schema.blood.in. The first tables fit their models.
CREATE SCHEMA verify;
CREATE DOMAIN verify.code AS text NOT NULL;
CREATE DOMAIN verify.word AS text CHECK (VALUE <> '');
CREATE TABLE verify.writers (id uuid PRIMARY KEY, name varchar(40) NOT NULL);
CREATE TABLE verify.novels (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    writer_id uuid NOT NULL,
    title text NOT NULL,
    pages integer NOT NULL DEFAULT 1,
    level note_level,
    added timestamptz NOT NULL DEFAULT now(),
    price numeric(8, 2),
    rating double precision,
    code verify.word NOT NULL DEFAULT 'x',
    note text DEFAULT 'n' CHECK (note IS NOT NULL),
    deleted_at timestamptz,
    unread text
);
CREATE INDEX ON verify.novels (writer_id) WHERE deleted_at IS NULL;
CREATE TABLE verify.labels (id integer PRIMARY KEY, label verify.code, position smallint);
CREATE TABLE verify.novel_labels (novel_id bigint, label_id integer, remark text, PRIMARY KEY (novel_id, label_id));
CREATE VIEW verify.shelf AS SELECT id, title, pages > 100 AS tall FROM verify.novels;
CREATE TABLE verify.visits (id bigint PRIMARY KEY, novel_id bigint NOT NULL) PARTITION BY HASH (id);
CREATE TABLE verify.visits_0 PARTITION OF verify.visits FOR VALUES WITH (MODULUS 1, REMAINDER 0);
CREATE INDEX ON verify.visits (novel_id);
-- These have the mistakes.
CREATE TABLE verify.bad (
    id bigint PRIMARY KEY,
    title text NOT NULL,
    token bigint NOT NULL,
    uid uuid NOT NULL,
    price numeric NOT NULL,
    active boolean NOT NULL,
    local timestamp NOT NULL,
    clock time NOT NULL,
    doc json,
    maybe text,
    needed text NOT NULL,
    loose text NOT NULL,
    fixed integer GENERATED ALWAYS AS (1) STORED,
    owner_ref text
);
CREATE TABLE verify.flags (id bigint NOT NULL, gone boolean, token integer);
CREATE TABLE verify.parcels (id bigint PRIMARY KEY, title text NOT NULL, code verify.code DEFAULT 'x');
INSERT INTO verify.parcels VALUES (1, 'A');
CREATE VIEW verify.counted AS SELECT count(*) AS id FROM verify.flags;
-- One row with a value of many types.
CREATE TYPE verify.pair AS (a integer, b text);
CREATE DOMAIN verify.small AS integer CHECK (VALUE < 100);
CREATE DOMAIN verify.tiny AS verify.small NOT NULL;
CREATE TABLE verify.samples AS SELECT true AS a_bool, 1::smallint AS an_int2, 1 AS an_int4, 1::bigint AS an_int8, 1::oid AS an_oid,
    7.5::real AS a_float4, 7.5::double precision AS a_float8, 7.5::numeric AS a_numeric, 'x'::text AS a_text, 'x'::varchar(9) AS a_varchar,
    'x'::char(3) AS a_bpchar, 'x'::name AS a_name, '\x01'::bytea AS a_bytea, gen_random_uuid() AS a_uuid, 'LOW'::note_level AS an_enum,
    now() AS a_timestamptz, now()::timestamp AS a_timestamp, current_date AS a_date, '1:00'::time AS a_time, '1 day'::interval AS an_interval,
    '1'::json AS a_json, '1'::jsonb AS a_jsonb, ARRAY[1] AS an_array, int4range(1, 2) AS a_range, ROW(1, 'x')::verify.pair AS a_pair,
    '::1'::inet AS an_inet, 1::verify.tiny AS a_domain, '(1,2)'::point AS a_point, '<a/>'::xml AS an_xml;
SQL
mkdir "$work/site"
cp -r "$root"/{workspace.blood,package.lock,pkg,apps,examples} "$work"
cp -r "$root/site/engine" "$work/site"
cp "$root/tools/writes.blood.in" "$work/pkg/graphed/live_tests.blood"
cp "$root/tools/queries.blood.in" "$work/pkg/graphed/live_query_tests.blood"
cp "$root/tools/schema.blood.in" "$work/pkg/graphed/live_schema_tests.blood"
cd "$work"
GRAPHED_WRITE_URL="postgres://postgres:postgres@127.0.0.1:15434/$db?sslmode=disable" \
    blood test -k "${2:-live generated}" --engine native --show-output
