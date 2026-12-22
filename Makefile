# `make check` runs the same checks as CI. The parts are independent: use `make -j4 check`.
.PHONY: check content check-web check-server check-app check-tools setup dev server

check: check-web check-app check-tools check-server

setup:
	npm ci

check-web:
	npm run lint
	npm run format:check

# The app build needs the content bundle. Drafts are left out unless DRAFTS=1.
content:
	npm run -s -w tools cli -- build $(if $(DRAFTS),--drafts)

check-app: content
	npm run -w app typecheck
	npm run -w app test
	npm run -w app build

check-tools:
	npm run -w tools typecheck
	npm run -w tools test
	npm run -s -w tools cli -- validate

check-server:
	cd server && golangci-lint run ./...
	cd server && go test -race ./...
	cd server && go build -o bin/server ./cmd/server

dev:
	$(MAKE) content DRAFTS=1
	npm run -w app dev

server:
	cd server && go run ./cmd/server
