-- Run as the database owner. The server connects as notes_app, which owns
-- nothing and can touch only the columns the GraphQL schema writes.
CREATE TYPE member_role AS ENUM ('MEMBER', 'ADMIN');

CREATE TABLE members (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id integer NOT NULL,
    name text NOT NULL,
    email text NOT NULL UNIQUE,
    role member_role NOT NULL DEFAULT 'MEMBER',
    UNIQUE (tenant_id, id)
);

-- Store only the SHA-256 of each random session token.
CREATE TABLE sessions (
    token_hash text PRIMARY KEY,
    member_id uuid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE TABLE notes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id integer NOT NULL,
    author_id uuid NOT NULL,
    title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    body text CHECK (length(body) <= 20000),
    created_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz,
    UNIQUE (tenant_id, title),
    FOREIGN KEY (tenant_id, author_id) REFERENCES members (tenant_id, id)
);
CREATE INDEX notes_by_age ON notes (tenant_id, created_at DESC, id) WHERE deleted_at IS NULL;
CREATE INDEX notes_by_author ON notes (author_id, created_at DESC, id) WHERE deleted_at IS NULL;

-- Tell the servers which note changed. PostgreSQL delivers this only if the
-- transaction commits. The payload has no content, because anyone who can
-- connect to the database can listen.
CREATE FUNCTION notify_note() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('graphed_changes', json_build_object(
        'topic', 'notes:' || NEW.tenant_id,
        'action', CASE
            WHEN NEW.deleted_at IS NOT NULL THEN 'DELETED'
            WHEN TG_OP = 'INSERT' OR OLD.deleted_at IS NOT NULL THEN 'CREATED'
            ELSE 'UPDATED' END,
        'key', json_build_object('id', NEW.id))::text);
    RETURN NULL;
END $$;
CREATE TRIGGER note_created AFTER INSERT ON notes
    FOR EACH ROW WHEN (NEW.deleted_at IS NULL) EXECUTE FUNCTION notify_note();
CREATE TRIGGER note_changed AFTER UPDATE ON notes
    FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.* AND (OLD.deleted_at IS NULL OR NEW.deleted_at IS NULL))
    EXECUTE FUNCTION notify_note();

GRANT SELECT ON members, sessions, notes TO notes_app;
GRANT INSERT (tenant_id, author_id, title, body) ON notes TO notes_app;
GRANT UPDATE (title, body, deleted_at) ON notes TO notes_app;

-- What the servers share. Its tables come from pkg/graft_shared/schema.sql.
GRANT USAGE ON SCHEMA graft TO notes_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA graft TO notes_app;
