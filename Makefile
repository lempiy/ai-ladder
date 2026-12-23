# `make check` runs the same checks as CI. The parts are independent: use `make -j4 check`.
.PHONY: check check-videos skill db content check-web check-server check-app check-e2e check-tools setup dev preview server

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

# The tutor skill as a ZIP for claude.ai. Claude Code finds it in .claude/skills by itself.
skill:
	mkdir -p dist
	rm -f dist/tutor.zip
	cd skills && zip -qr ../dist/tutor.zip tutor
	@echo dist/tutor.zip

# Local Postgres in Docker for the server, its tests and browser tests.
db:
	docker compose up -d --wait

# Drives the production build in Chrome with the real server, drafts included.
check-e2e: db
	$(MAKE) content DRAFTS=1
	npm run -w app build
	npm run -w app e2e

check-tools:
	npm run -w tools typecheck
	npm run -w tools test
	npm run -s -w tools cli -- validate

# Asks YouTube, so it is not a part of `check`.
check-videos:
	npm run -s -w tools cli -- check-videos

check-server: db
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

# The API with a fake Google that lets you in at once. Run next to `make dev` or `make preview`.
DEV_ORIGIN ?= http://localhost:5173
server: export DATABASE_URL = postgres://ladder:ladder@localhost:55432/ladder
server: export OIDC_ISSUER = http://localhost:9099
server: export GOOGLE_CLIENT_ID = dev
server: export GOOGLE_CLIENT_SECRET = dev
server: export ALLOWED_EMAILS = dev@example.com
server: export OAUTH_CLIENTS = http://localhost:9099,https://claude.ai
server: export PUBLIC_URL = $(DEV_ORIGIN)
server: db
	cd server && go build -o bin/ ./cmd/...
	server/bin/server migrate
	server/bin/fakeidp & trap "kill $$!" EXIT; server/bin/server
