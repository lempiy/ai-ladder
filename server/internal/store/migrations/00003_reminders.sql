-- +goose Up
-- When to remind. Without a row the defaults of the store apply.
CREATE TABLE reminders (
    user_id      uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    at           time NOT NULL,
    days         smallint[] NOT NULL, -- 1 is Monday, 7 is Sunday.
    paused_until date
);

-- Browsers that agreed to notifications. The endpoint and keys let anybody notify them.
CREATE TABLE push_devices (
    endpoint   text PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    p256dh     text NOT NULL,
    auth       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_devices_user ON push_devices (user_id);

-- +goose Down
DROP TABLE push_devices, reminders;
