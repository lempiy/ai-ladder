package httpapi

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHealthz(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		method, path string
		want         int
	}{
		"ok":            {http.MethodGet, "/healthz", http.StatusOK},
		"wrong method":  {http.MethodPost, "/healthz", http.StatusMethodNotAllowed},
		"unknown route": {http.MethodGet, "/nope", http.StatusNotFound},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			rec := httptest.NewRecorder()
			New().ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), tt.method, tt.path, nil))
			if rec.Code != tt.want {
				t.Fatalf("status = %d, want %d", rec.Code, tt.want)
			}
		})
	}
}
