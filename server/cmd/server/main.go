// Command server runs the AI Ladder API. `server migrate` updates the database schema and exits.
package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"

	"github.com/lempiy/ai-ladder/server/internal/auth"
	"github.com/lempiy/ai-ladder/server/internal/httpapi"
	"github.com/lempiy/ai-ladder/server/internal/store"
	"github.com/lempiy/ai-ladder/server/internal/telemetry"
)

func main() {
	slog.SetDefault(telemetry.Logger())
	if err := run(os.Args[1:]); err != nil {
		slog.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	databaseURL, err := env("DATABASE_URL")
	if err != nil {
		return err
	}
	db, err := store.Open(ctx, databaseURL)
	if err != nil {
		return err
	}
	defer db.Close()

	switch {
	case len(args) == 0:
		return serve(ctx, db)
	case len(args) == 1 && args[0] == "migrate":
		return db.Migrate(ctx)
	default:
		return fmt.Errorf("unknown arguments %q", args)
	}
}

func serve(ctx context.Context, db *store.Store) error {
	cfg, err := authConfig()
	if err != nil {
		return err
	}
	flush, err := telemetry.Setup(ctx)
	if err != nil {
		return fmt.Errorf("telemetry: %w", err)
	}
	handler, err := httpapi.New(auth.New(cfg, db), db, httpapi.Config{
		PublicURL:    cfg.PublicURL,
		OAuthClients: list(cmp.Or(os.Getenv("OAUTH_CLIENTS"), "https://claude.ai")),
	})
	if err != nil {
		return err
	}
	srv := &http.Server{
		// Cloud Run passes the port to listen on in PORT.
		Addr:              net.JoinHostPort("", cmp.Or(os.Getenv("PORT"), "8080")),
		Handler:           otelhttp.NewHandler(handler, "http"),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
	}

	failed := make(chan error, 1)
	go func() { failed <- srv.ListenAndServe() }()
	slog.Info("listening", "addr", srv.Addr)

	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}

	// Cloud Run allows 10 seconds between SIGTERM and SIGKILL.
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	err = srv.Shutdown(shutdownCtx)
	if serveErr := <-failed; !errors.Is(serveErr, http.ErrServerClosed) {
		err = errors.Join(err, serveErr)
	}
	return errors.Join(err, flush(shutdownCtx))
}

func authConfig() (auth.Config, error) {
	id, err1 := env("GOOGLE_CLIENT_ID")
	secret, err2 := env("GOOGLE_CLIENT_SECRET")
	public, err3 := env("PUBLIC_URL")
	emails, err4 := env("ALLOWED_EMAILS")
	return auth.Config{
		Issuer:        cmp.Or(os.Getenv("OIDC_ISSUER"), "https://accounts.google.com"),
		ClientID:      id,
		ClientSecret:  secret,
		PublicURL:     strings.TrimSuffix(public, "/"),
		AllowedEmails: list(emails),
	}, errors.Join(err1, err2, err3, err4)
}

func list(s string) []string {
	return strings.FieldsFunc(s, func(r rune) bool { return r == ',' || r == ' ' })
}

func env(name string) (string, error) {
	if v := os.Getenv(name); v != "" {
		return v, nil
	}
	return "", fmt.Errorf("%s is not set", name)
}
