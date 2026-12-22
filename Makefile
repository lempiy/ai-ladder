# `make check` runs the same checks as CI. The parts are independent: use `make -j4 check`.
.PHONY: check content check-web check-server check-app check-e2e check-tools setup dev preview server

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

# Drives the production build in Chrome, drafts included.
check-e2e:
	$(MAKE) content DRAFTS=1
	npm run -w app build
	npm run -w app e2e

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

# The production build with drafts, as it will run on a phone: http://localhost:4173
preview:
	$(MAKE) content DRAFTS=1
	npm run -w app build
	npm run -w app preview

server:
	cd server && go run ./cmd/server
