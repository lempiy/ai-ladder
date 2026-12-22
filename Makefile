# `make check` runs the same checks as CI. The parts are independent: use `make -j4 check`.
.PHONY: check check-web check-server check-app check-tools setup dev server

check: check-web check-app check-tools check-server

setup:
	npm ci

check-web:
	npm run lint
	npm run format:check

check-app:
	npm run -w app typecheck
	npm run -w app test
	npm run -w app build

check-tools:
	npm run -w tools typecheck
	npm run -w tools test

check-server:
	cd server && golangci-lint run ./...
	cd server && go test -race ./...
	cd server && go build -o bin/server ./cmd/server

dev:
	npm run -w app dev

server:
	cd server && go run ./cmd/server
