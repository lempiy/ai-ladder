package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// ErrInvalidGrant means a code or refresh token is unknown, expired, used or does not fit the request.
var ErrInvalidGrant = errors.New("invalid grant")

// refreshGrace lets a client repeat a refresh whose answer got lost. A later repeat means theft.
const refreshGrace = time.Minute

// Kind is the type of an OAuth secret that can be exchanged for tokens.
type Kind string

// The secrets a client can exchange.
const (
	Code    Kind = "code"
	Refresh Kind = "refresh"
)

// Grant is what the user approved. RedirectURI and Challenge are set only for codes.
type Grant struct {
	ClientID, RedirectURI, Challenge string
}

// Tokens is a new pair of secrets.
type Tokens struct {
	Access, Refresh               string
	AccessExpires, RefreshExpires time.Time
}

// Connection is a client that currently has access.
type Connection struct {
	ID        string    `json:"id"`
	ClientID  string    `json:"clientId"`
	CreatedAt time.Time `json:"createdAt"`
}

// CreateGrant remembers the user's approval and the code that proves it.
func (s *Store) CreateGrant(ctx context.Context, userID string, g Grant, code string, expires time.Time) error {
	_, err := s.pool.Exec(ctx, `
		WITH g AS (INSERT INTO oauth_grants (user_id, client_id) VALUES ($1, $2) RETURNING id)
		INSERT INTO oauth_secrets (hash, grant_id, kind, expires_at, redirect_uri, code_challenge)
		SELECT $3, id, 'code', $4, $5, $6 FROM g`,
		userID, g.ClientID, hash(code), expires, g.RedirectURI, g.Challenge)
	if err != nil {
		return fmt.Errorf("create grant: %w", err)
	}
	return nil
}

// Exchange uses up a code or refresh token and saves the new tokens. check decides whether the
// request fits the grant. Using a secret twice revokes everything issued from it.
func (s *Store) Exchange(ctx context.Context, kind Kind, secret string, check func(Grant) bool, next Tokens) error {
	var stolen bool
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var g Grant
		var grantID string
		var usedAt *time.Time
		err := tx.QueryRow(ctx, `
			SELECT g.id, g.client_id, coalesce(s.redirect_uri, ''), coalesce(s.code_challenge, ''), s.used_at
			FROM oauth_secrets s JOIN oauth_grants g ON g.id = s.grant_id
			WHERE s.hash = $1 AND s.kind = $2 AND s.expires_at > now() FOR UPDATE`, hash(secret), string(kind)).
			Scan(&grantID, &g.ClientID, &g.RedirectURI, &g.Challenge, &usedAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrInvalidGrant
		}
		if err != nil {
			return fmt.Errorf("find %s: %w", kind, err)
		}
		if usedAt != nil && (kind == Code || time.Since(*usedAt) > refreshGrace) {
			stolen = true
			if _, err := tx.Exec(ctx, `DELETE FROM oauth_grants WHERE id = $1`, grantID); err != nil {
				return fmt.Errorf("revoke grant: %w", err)
			}
			return nil
		}
		if !check(g) {
			return ErrInvalidGrant
		}
		batch := &pgx.Batch{}
		batch.Queue(`UPDATE oauth_secrets SET used_at = coalesce(used_at, now()) WHERE hash = $1`, hash(secret))
		const insert = `INSERT INTO oauth_secrets (hash, grant_id, kind, expires_at) VALUES ($1, $2, $3, $4)`
		batch.Queue(insert, hash(next.Access), grantID, "access", next.AccessExpires)
		batch.Queue(insert, hash(next.Refresh), grantID, string(Refresh), next.RefreshExpires)
		batch.Queue(`DELETE FROM oauth_secrets WHERE expires_at < now()`)
		batch.Queue(`DELETE FROM oauth_grants g WHERE NOT EXISTS (SELECT 1 FROM oauth_secrets s WHERE s.grant_id = g.id)`)
		if err := tx.SendBatch(ctx, batch).Close(); err != nil {
			return fmt.Errorf("save tokens: %w", err)
		}
		return nil
	})
	if err == nil && stolen {
		return fmt.Errorf("%w: %s used twice, access revoked", ErrInvalidGrant, kind)
	}
	return err
}

// UserByAccessToken returns ErrNoSession for unknown and expired tokens.
func (s *Store) UserByAccessToken(ctx context.Context, token string) (u User, expires time.Time, err error) {
	err = s.pool.QueryRow(ctx, `
		SELECT u.id, u.email, s.expires_at FROM oauth_secrets s
		JOIN oauth_grants g ON g.id = s.grant_id JOIN users u ON u.id = g.user_id
		WHERE s.hash = $1 AND s.kind = 'access' AND s.expires_at > now()`, hash(token)).
		Scan(&u.ID, &u.Email, &expires)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, time.Time{}, ErrNoSession
	}
	if err != nil {
		return User{}, time.Time{}, fmt.Errorf("find access token: %w", err)
	}
	return u, expires, nil
}

// Connections lists the clients that can still get access, newest first.
func (s *Store) Connections(ctx context.Context, userID string) ([]Connection, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, client_id, created_at FROM oauth_grants g
		WHERE user_id = $1 AND EXISTS (
			SELECT 1 FROM oauth_secrets s WHERE s.grant_id = g.id AND s.kind = 'refresh' AND s.expires_at > now())
		ORDER BY id DESC`, userID)
	if err != nil {
		return nil, fmt.Errorf("list connections: %w", err)
	}
	list, err := pgx.AppendRows([]Connection{}, rows, pgx.RowToStructByPos[Connection])
	if err != nil {
		return nil, fmt.Errorf("list connections: %w", err)
	}
	return list, nil
}

// Disconnect revokes one client's access. Unknown and other people's connections are ignored.
func (s *Store) Disconnect(ctx context.Context, userID, id string) error {
	if _, err := s.pool.Exec(ctx, `DELETE FROM oauth_grants WHERE user_id = $1 AND id = $2`, userID, id); err != nil {
		return fmt.Errorf("disconnect: %w", err)
	}
	return nil
}
