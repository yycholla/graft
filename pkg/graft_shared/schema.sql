-- What server processes share: the limits of each user, stored queries and
-- metrics. Run this once as the database owner, then let the servers use it:
--
--   GRANT USAGE ON SCHEMA graft TO my_app;
--   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA graft TO my_app;
CREATE SCHEMA graft;

-- Every time comes from the database, so the clocks of the servers do not matter.
-- Limits and metrics may be lost in a crash, so their tables skip the write-ahead log.
CREATE UNLOGGED TABLE graft.callers (
    -- SHA-256 of the user.
    name text PRIMARY KEY,
    -- Each request moves this ahead by the time that one request may take on average.
    paid_until timestamptz NOT NULL
);

-- One row for each running request and open subscription. It stops counting
-- when its server no longer renews it.
CREATE UNLOGGED TABLE graft.seats (
    id text PRIMARY KEY,
    caller text NOT NULL,
    stream boolean NOT NULL,
    until timestamptz NOT NULL
);
CREATE INDEX seats_by_caller ON graft.seats (caller);

CREATE TABLE graft.documents (
    hash text PRIMARY KEY,
    body text NOT NULL,
    -- SHA-256 of the user, or empty once a second one has used the document.
    owner text NOT NULL,
    used_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_by_owner ON graft.documents (owner, used_at);

CREATE UNLOGGED TABLE graft.servers (
    name text PRIMARY KEY,
    metrics text NOT NULL,
    seen_at timestamptz NOT NULL
);

-- Returns 0 for a caller who may go on, -1 for one with `most` seats already,
-- and otherwise the seconds to wait.
CREATE FUNCTION graft.enter(seat text, who text, is_stream boolean, lease_ms bigint, most bigint, per_minute bigint, burst bigint)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
    paid timestamptz;
    moment timestamptz;
    each interval;
    excess interval;
BEGIN
    -- Locks the caller, so that two servers cannot both take the last seat.
    INSERT INTO graft.callers AS c VALUES (who, clock_timestamp())
        ON CONFLICT (name) DO UPDATE SET paid_until = c.paid_until RETURNING c.paid_until INTO paid;
    moment := clock_timestamp();
    IF (SELECT count(*) FROM graft.seats s WHERE s.caller = who AND s.stream = is_stream AND s.until > moment) >= most THEN
        RETURN -1;
    END IF;
    IF per_minute > 0 THEN
        each := interval '1 minute' / per_minute;
        paid := greatest(paid, moment);
        excess := paid - moment - each * greatest(burst - 1, 0);
        IF excess > interval '0' THEN RETURN ceil(extract(epoch FROM excess)); END IF;
        UPDATE graft.callers SET paid_until = paid + each WHERE name = who;
    END IF;
    INSERT INTO graft.seats VALUES (seat, who, is_stream, moment + lease_ms * interval '1 millisecond');
    RETURN 0;
END $$;

-- Keeps the newest `most` documents that only this owner has used.
CREATE FUNCTION graft.store_document(document_hash text, document text, who text, most bigint)
RETURNS void LANGUAGE sql AS $$
    INSERT INTO graft.documents (hash, body, owner) VALUES (document_hash, document, who) ON CONFLICT DO NOTHING;
    DELETE FROM graft.documents WHERE who <> '' AND hash IN (
        SELECT d.hash FROM graft.documents d WHERE d.owner = who ORDER BY d.used_at DESC, d.hash OFFSET most);
$$;

-- Removes what no longer matters. One server at a time does this.
CREATE FUNCTION graft.tidy(most_documents bigint, document_days bigint)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF NOT pg_try_advisory_xact_lock(hashtextextended('graft.tidy', 0)) THEN RETURN; END IF;
    -- A server that could not renew its seats for a while still gets them back.
    DELETE FROM graft.seats WHERE until < now() - interval '1 hour';
    DELETE FROM graft.callers WHERE paid_until < now();
    DELETE FROM graft.servers WHERE seen_at < now() - interval '1 day';
    DELETE FROM graft.documents WHERE used_at < now() - document_days * interval '1 day';
    -- Documents that several users share are the last to go.
    DELETE FROM graft.documents WHERE hash IN (
        SELECT hash FROM graft.documents ORDER BY owner = '' DESC, used_at DESC, hash OFFSET most_documents);
END $$;
