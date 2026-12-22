-- +goose Up
-- One row per connected client, for example Claude on the web or Claude Code on one computer.
CREATE TABLE oauth_grants (
    id         uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    client_id  text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oauth_grants_user ON oauth_grants (user_id);

-- Authorization codes and tokens. Deleting the grant revokes all of them.
CREATE TABLE oauth_secrets (
    hash           bytea PRIMARY KEY,
    grant_id       uuid NOT NULL REFERENCES oauth_grants ON DELETE CASCADE,
    kind           text NOT NULL CHECK (kind IN ('code', 'access', 'refresh')),
    expires_at     timestamptz NOT NULL,
    used_at        timestamptz,
    redirect_uri   text, -- Only for codes.
    code_challenge text  -- Only for codes.
);
CREATE INDEX oauth_secrets_grant ON oauth_secrets (grant_id);

-- +goose Down
DROP TABLE oauth_secrets, oauth_grants;
