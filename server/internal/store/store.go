// Package store keeps users, sessions and the event log in Postgres.
package store

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
)

//go:embed migrations/*.sql
var migrations embed.FS

// ErrNoSession means the session does not exist or has expired.
var ErrNoSession = errors.New("no session")

// User is a person who has signed in.
type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
}

// Event is one entry of the learner's log, in the shape the app stores it.
type Event struct {
	ID             string          `json:"id"`
	Type           string          `json:"type"`
	Payload        json.RawMessage `json:"payload"`
	ClientTS       string          `json:"clientTs"` // Always like JavaScript's toISOString: the app compares these strings.
	LocalDay       string          `json:"localDay"`
	ContentVersion string          `json:"contentVersion"`
}

// Store is safe for concurrent use.
type Store struct{ pool *pgxpool.Pool }

// Open connects lazily: a database that is still waking up does not fail the start.
func Open(ctx context.Context, url string) (*Store, error) {
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	return &Store{pool}, nil
}

// Close waits for running queries and closes the connections.
func (s *Store) Close() { s.pool.Close() }

// Migrate brings the schema up to date.
func (s *Store) Migrate(ctx context.Context) error {
	dir, err := fs.Sub(migrations, "migrations")
	if err != nil {
		return err
	}
	db := stdlib.OpenDBFromPool(s.pool)
	defer func() { _ = db.Close() }()
	provider, err := goose.NewProvider(goose.DialectPostgres, db, dir)
	if err != nil {
		return fmt.Errorf("migrations: %w", err)
	}
	if _, err := provider.Up(ctx); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	return nil
}

// SignIn finds or creates the user and starts a session for the token.
func (s *Store) SignIn(ctx context.Context, googleSub, email, token string, expires time.Time) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var userID string
		// The subject is the stable identity: an email can change hands.
		err := tx.QueryRow(ctx, `
			INSERT INTO users (google_sub, email) VALUES ($1, $2)
			ON CONFLICT (google_sub) DO UPDATE SET email = excluded.email
			RETURNING id`, googleSub, email).Scan(&userID)
		if err != nil {
			return fmt.Errorf("save user: %w", err)
		}
		if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE expires_at < now()`); err != nil {
			return fmt.Errorf("clean sessions: %w", err)
		}
		_, err = tx.Exec(ctx, `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
			hash(token), userID, expires)
		if err != nil {
			return fmt.Errorf("save session: %w", err)
		}
		return nil
	})
}

// UserBySession returns ErrNoSession for unknown and expired tokens.
func (s *Store) UserBySession(ctx context.Context, token string) (User, error) {
	var u User
	err := s.pool.QueryRow(ctx, `
		SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now()`, hash(token)).Scan(&u.ID, &u.Email)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNoSession
	}
	if err != nil {
		return User{}, fmt.Errorf("find session: %w", err)
	}
	return u, nil
}

// SignOut ends the session. Unknown tokens are fine.
func (s *Store) SignOut(ctx context.Context, token string) error {
	if _, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, hash(token)); err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	return nil
}

// AddEvents appends the events and returns how many were new. Sending an event again changes nothing.
func (s *Store) AddEvents(ctx context.Context, userID string, events []Event) (added int64, err error) {
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// One writer per user: otherwise a lower seq could become visible after a higher one,
		// and a device that has already read the higher one would skip it.
		if _, err := tx.Exec(ctx, `SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, userID); err != nil {
			return fmt.Errorf("lock user: %w", err)
		}
		batch := &pgx.Batch{}
		for _, e := range events {
			batch.Queue(`
				INSERT INTO events (user_id, id, type, payload, client_ts, local_day, content_version)
				VALUES ($1, $2, $3, $4, $5::text::timestamptz, $6::text::date, $7)
				ON CONFLICT DO NOTHING`,
				userID, e.ID, e.Type, e.Payload, e.ClientTS, e.LocalDay, e.ContentVersion)
		}
		results := tx.SendBatch(ctx, batch)
		for range events {
			tag, err := results.Exec()
			if err != nil {
				_ = results.Close()
				return fmt.Errorf("add event: %w", err)
			}
			added += tag.RowsAffected()
		}
		return results.Close()
	})
	return added, err
}

// EventsAfter returns up to limit events that follow the cursor, and the next cursor.
func (s *Store) EventsAfter(ctx context.Context, userID string, cursor int64, limit int) ([]Event, int64, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT seq, id, type, payload,
			to_char(client_ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
			local_day::text, content_version
		FROM events WHERE user_id = $1 AND seq > $2 ORDER BY seq LIMIT $3`, userID, cursor, limit)
	if err != nil {
		return nil, 0, fmt.Errorf("read events: %w", err)
	}
	events := []Event{}
	var e Event
	_, err = pgx.ForEachRow(rows,
		[]any{&cursor, &e.ID, &e.Type, &e.Payload, &e.ClientTS, &e.LocalDay, &e.ContentVersion},
		func() error {
			events = append(events, e)
			e = Event{} // Payload must not share memory with the next row.
			return nil
		})
	if err != nil {
		return nil, 0, fmt.Errorf("read events: %w", err)
	}
	return events, cursor, nil
}

// Events returns the user's whole log.
func (s *Store) Events(ctx context.Context, userID string) ([]Event, error) {
	events, _, err := s.EventsAfter(ctx, userID, 0, math.MaxInt32)
	return events, err
}

// The database never sees the token itself, so a leaked backup cannot be used to sign in.
func hash(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}
