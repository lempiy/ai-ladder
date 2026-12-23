// Command server runs the AI Ladder API.
//
// `server migrate` updates the database schema and exits. `server vapid-key` prints a new private key
// for reminders: pipe it straight into the secret store.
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
	"golang.org/x/oauth2/google"

	"github.com/lempiy/ai-ladder/server/internal/auth"
	"github.com/lempiy/ai-ladder/server/internal/httpapi"
	"github.com/lempiy/ai-ladder/server/internal/reminder"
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

	if len(args) == 1 && args[0] == "vapid-key" {
		key, err := reminder.NewVAPIDKey()
		if err == nil {
			_, err = fmt.Print(key)
		}
		return err
	}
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
	reminders, err := reminderConfig(ctx)
	if err != nil {
		return fmt.Errorf("reminders: %w", err)
	}
	handler, err := httpapi.New(auth.New(cfg, db), db, httpapi.Config{
		PublicURL:    cfg.PublicURL,
		OAuthClients: list(cmp.Or(os.Getenv("OAUTH_CLIENTS"), "https://claude.ai")),
		Reminder:     reminders,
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

// reminderConfig leaves out what is not set: reminders are off without a key, and without the job
// they are not sent by themselves.
func reminderConfig(ctx context.Context) (reminder.Config, error) {
	cfg := reminder.Config{VAPIDKey: os.Getenv("VAPID_PRIVATE_KEY")}
	if os.Getenv("REMINDER_JOB") == "" {
		return cfg, nil
	}
	job, err1 := env("REMINDER_JOB")
	queue, err2 := env("REMINDER_QUEUE")
	caller, err3 := env("REMINDER_CALLER")
	client, err4 := google.DefaultClient(ctx, "https://www.googleapis.com/auth/cloud-platform")
	if err := errors.Join(err1, err2, err3, err4); err != nil {
		return cfg, err
	}
	client.Timeout = 10 * time.Second
	cfg.Google = &reminder.Google{Job: job, Queue: queue, Caller: caller, HTTP: client}
	return cfg, nil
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
