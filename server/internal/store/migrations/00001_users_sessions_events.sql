-- +goose Up
CREATE TABLE users (
    id         uuid PRIMARY KEY DEFAULT uuidv7(),
    google_sub text NOT NULL UNIQUE,
    email      text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

-- Append-only log. Progress, cards and XP are computed from it.
CREATE TABLE events (
    user_id         uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    id              uuid NOT NULL,
    seq             bigint GENERATED ALWAYS AS IDENTITY,
    type            text NOT NULL,
    payload         jsonb NOT NULL,
    client_ts       timestamptz NOT NULL,
    local_day       date NOT NULL,
    content_version text NOT NULL,
    server_ts       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id)
);
CREATE UNIQUE INDEX events_user_seq ON events (user_id, seq);

-- +goose Down
DROP TABLE events, sessions, users;
