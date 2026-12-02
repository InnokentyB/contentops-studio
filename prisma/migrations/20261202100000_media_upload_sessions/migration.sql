-- Source bytes remain private database staging, never publicly readable storage objects.
CREATE TABLE planner.media_uploads (
 id TEXT PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES planner.projects(id),
 user_id INTEGER NOT NULL REFERENCES planner.users(id), task_id INTEGER NOT NULL REFERENCES planner.content_items(id),
 idempotency_key TEXT NOT NULL, request_hash TEXT NOT NULL, snapshot JSONB NOT NULL,
 file_name TEXT NOT NULL, sha256 TEXT NOT NULL, byte_size INTEGER NOT NULL CHECK(byte_size BETWEEN 1 AND 52428800),
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','completing','completed','aborted','expired')),
 lease_id TEXT, lease_until TIMESTAMPTZ,
 asset_id INTEGER REFERENCES planner.image_assets(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), expires_at TIMESTAMPTZ NOT NULL,
 UNIQUE(project_id,user_id,idempotency_key)
);
CREATE INDEX media_uploads_owner_state_idx ON planner.media_uploads(project_id,user_id,state,expires_at);
CREATE TABLE planner.media_upload_chunks (
 upload_id TEXT NOT NULL REFERENCES planner.media_uploads(id) ON DELETE CASCADE,
 part INTEGER NOT NULL CHECK(part BETWEEN 0 AND 49), sha256 TEXT NOT NULL,
 data BYTEA NOT NULL CHECK(octet_length(data) BETWEEN 1 AND 1048576), PRIMARY KEY(upload_id,part)
);
REVOKE ALL ON planner.media_uploads, planner.media_upload_chunks FROM PUBLIC;
