package store

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// Reminder says when to remind the learner.
type Reminder struct {
	At          string `json:"at"`          // HH:MM on the learner's clock.
	Days        []int  `json:"days"`        // 1 is Monday, 7 is Sunday.
	PausedUntil string `json:"pausedUntil"` // The day reminders start again, or empty.
}

// DefaultReminder applies until the learner chooses something else.
func DefaultReminder() Reminder { return Reminder{At: "09:00", Days: []int{1, 2, 3, 4, 5, 6, 7}} }

// PushDevice is a browser that agreed to notifications.
type PushDevice struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
}

// Reminder returns the settings of the user.
func (s *Store) Reminder(ctx context.Context, userID string) (Reminder, error) {
	var r Reminder
	err := s.pool.QueryRow(ctx, `
		SELECT to_char(at, 'HH24:MI'), days, coalesce(paused_until::text, '') FROM reminders WHERE user_id = $1`,
		userID).Scan(&r.At, &r.Days, &r.PausedUntil)
	if errors.Is(err, pgx.ErrNoRows) {
		return DefaultReminder(), nil
	}
	if err != nil {
		return Reminder{}, fmt.Errorf("read reminder: %w", err)
	}
	return r, nil
}

// SaveReminder replaces the settings of the user.
func (s *Store) SaveReminder(ctx context.Context, userID string, r Reminder) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO reminders (user_id, at, days, paused_until) VALUES ($1, $2::text::time, $3, nullif($4, '')::date)
		ON CONFLICT (user_id) DO UPDATE
		SET at = excluded.at, days = excluded.days, paused_until = excluded.paused_until`,
		userID, r.At, r.Days, r.PausedUntil)
	if err != nil {
		return fmt.Errorf("save reminder: %w", err)
	}
	return nil
}

// AddPushDevice saves the browser. One browser belongs to whoever signed in on it last.
func (s *Store) AddPushDevice(ctx context.Context, userID string, d PushDevice) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO push_devices (endpoint, user_id, p256dh, auth) VALUES ($1, $2, $3, $4)
		ON CONFLICT (endpoint) DO UPDATE
		SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
		d.Endpoint, userID, d.Keys.P256dh, d.Keys.Auth)
	if err != nil {
		return fmt.Errorf("save push device: %w", err)
	}
	return nil
}

// RemovePushDevice forgets the browser. Unknown ones are fine.
func (s *Store) RemovePushDevice(ctx context.Context, userID, endpoint string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM push_devices WHERE user_id = $1 AND endpoint = $2`, userID, endpoint)
	if err != nil {
		return fmt.Errorf("remove push device: %w", err)
	}
	return nil
}

// PushDevices returns the browsers of the user.
func (s *Store) PushDevices(ctx context.Context, userID string) ([]PushDevice, error) {
	rows, err := s.pool.Query(ctx, `SELECT endpoint, p256dh, auth FROM push_devices WHERE user_id = $1`, userID)
	if err != nil {
		return nil, fmt.Errorf("read push devices: %w", err)
	}
	devices, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (d PushDevice, err error) {
		err = row.Scan(&d.Endpoint, &d.Keys.P256dh, &d.Keys.Auth)
		return d, err
	})
	if err != nil {
		return nil, fmt.Errorf("read push devices: %w", err)
	}
	return devices, nil
}

// PushUsers returns everybody who has at least one browser to notify.
func (s *Store) PushUsers(ctx context.Context) ([]User, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, email FROM users u WHERE EXISTS (SELECT 1 FROM push_devices d WHERE d.user_id = u.id) ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("read push users: %w", err)
	}
	users, err := pgx.CollectRows(rows, pgx.RowToStructByPos[User])
	if err != nil {
		return nil, fmt.Errorf("read push users: %w", err)
	}
	return users, nil
}
