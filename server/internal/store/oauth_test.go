package store_test

import (
	"errors"
	"testing"
	"time"

	"github.com/lempiy/ai-ladder/server/internal/store"
	"github.com/lempiy/ai-ladder/server/internal/store/storetest"
)

func TestStolenRefreshTokenRevokesAccess(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	s := storetest.New(t)
	later := time.Now().Add(time.Hour)
	if err := s.SignIn(ctx, "1", "a@example.com", "session", later); err != nil {
		t.Fatal(err)
	}
	u, err := s.UserBySession(ctx, "session")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.CreateGrant(ctx, u.ID, store.Grant{ClientID: "c"}, "code", later); err != nil {
		t.Fatal(err)
	}
	exchange := func(kind store.Kind, secret, next string) error {
		return s.Exchange(ctx, kind, secret, func(store.Grant) bool { return true },
			store.Tokens{Access: "a" + next, Refresh: "r" + next, AccessExpires: later, RefreshExpires: later})
	}
	works := func(access string) bool {
		_, _, err := s.UserByAccessToken(ctx, access)
		if err != nil && !errors.Is(err, store.ErrNoSession) {
			t.Fatal(err)
		}
		return err == nil
	}

	if err := exchange(store.Code, "code", "1"); err != nil {
		t.Fatal(err)
	}
	if err := exchange(store.Refresh, "r1", "2"); err != nil {
		t.Fatal(err)
	}
	// The answer got lost, and the client repeats at once.
	if err := exchange(store.Refresh, "r1", "3"); err != nil {
		t.Fatalf("a quick repeat = %v", err)
	}
	if !works("a2") || !works("a3") {
		t.Fatal("both answers should work")
	}

	if err := s.Exec(ctx, `UPDATE oauth_secrets SET used_at = used_at - interval '2 minutes' WHERE used_at IS NOT NULL`); err != nil {
		t.Fatal(err)
	}
	if err := exchange(store.Refresh, "r1", "4"); !errors.Is(err, store.ErrInvalidGrant) {
		t.Fatalf("a late repeat = %v", err)
	}
	if works("a2") || works("a3") || works("a4") {
		t.Fatal("access should be revoked")
	}
	if err := exchange(store.Refresh, "r3", "5"); !errors.Is(err, store.ErrInvalidGrant) {
		t.Fatalf("the newest refresh token = %v", err)
	}
}
