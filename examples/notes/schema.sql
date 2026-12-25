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
CREATE INDEX notes_by_author ON notes (author_id) WHERE deleted_at IS NULL;

GRANT SELECT ON members, sessions, notes TO notes_app;
GRANT INSERT (tenant_id, author_id, title, body) ON notes TO notes_app;
GRANT UPDATE (title, body, deleted_at) ON notes TO notes_app;
