// Command fakeidp replaces Google for local development and browser tests.
package main

import (
	"cmp"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/lempiy/ai-ladder/server/internal/fakeidp"
)

func main() {
	port := cmp.Or(os.Getenv("FAKEIDP_PORT"), "9099")
	idp, err := fakeidp.New("http://localhost:"+port, fakeidp.Person{Subject: "dev", Email: "dev@example.com"})
	if err != nil {
		log.Fatal(err)
	}
	// Localhost only: it lets anybody in.
	srv := &http.Server{Addr: "localhost:" + port, Handler: idp, ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
