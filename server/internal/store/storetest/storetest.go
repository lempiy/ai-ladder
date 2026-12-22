// Package storetest gives each test its own database.
package storetest

import (
	"cmp"
	"context"
	"crypto/rand"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/lempiy/ai-ladder/server/internal/store"
)

// New returns a migrated store. It needs Postgres: run `make db`.
func New(t *testing.T) *store.Store {
	t.Helper()
	admin := cmp.Or(os.Getenv("TEST_DATABASE_URL"), "postgres://ladder:ladder@localhost:55432/ladder")
	u, err := url.Parse(admin)
	if err != nil {
		t.Fatal(err)
	}
	name := "test_" + strings.ToLower(rand.Text())
	exec := func(sql string) {
		t.Helper()
		// t.Context is already canceled in cleanup.
		ctx := context.WithoutCancel(t.Context())
		conn, err := pgx.Connect(ctx, admin)
		if err != nil {
			t.Fatalf("no database, run `make db`: %v", err)
		}
		defer func() { _ = conn.Close(ctx) }()
		if _, err := conn.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	exec("CREATE DATABASE " + name)
	t.Cleanup(func() { exec("DROP DATABASE " + name + " WITH (FORCE)") })

	u.Path = "/" + name
	s, err := store.Open(t.Context(), u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	if err := s.Migrate(t.Context()); err != nil {
		t.Fatal(err)
	}
	return s
}
