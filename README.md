# AI Ladder

A personal learning PWA: 15 minutes a day from senior Go backend engineer to AI Platform Engineer. Lessons are in Ukrainian.

**Status:** early development. See [progress](docs/progress.md), the [course outline](docs/COURSE_OUTLINE.md) and [decisions](docs/decisions/).

| Path | What |
|---|---|
| `app` | Offline-first PWA (React, Vite) |
| `server` | API, MCP server for Claude, push (Go) |
| `tools` | Content pipeline (TypeScript) |
| `content` | Lessons, quizzes, labs, glossary |
| `skills` | How Claude tutors and reviews labs. `make skill` packs it for claude.ai |

## Development

Needs Node.js 26, Go 1.27 and golangci-lint 2.

```sh
make setup
make -j4 check   # everything CI runs
make check-e2e   # browser tests, needs Chrome
make dev         # app, drafts included
make preview     # production build with drafts and offline mode
make server      # API on :8080
```
