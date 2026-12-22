# 0003. Авторизація MCP-сервера

- Статус: запропоновано; підтвердити перед M5
- Дата: 2026-12-22

## Контекст

Claude підключається до `/mcp` як custom connector. Специфікація MCP 2026-07-28 оголосила Dynamic Client Registration (DCR) deprecated на користь Client ID Metadata Documents (CIMD). Claude підтримує обидва способи й описує авторизацію за ревізіями специфікації до 2025-11-25.

## Рішення

- Go-сервер сам є OAuth 2.1 authorization server для MCP. Особу користувача підтверджує Google (OIDC), доступ обмежує allowlist.
- Реєстрація клієнтів — CIMD. DCR не реалізуємо, доки не з'явиться клієнт, якому він потрібен.
- Щоб Claude обрав CIMD, метадані сервера мають містити `"client_id_metadata_document_supported": true` і `"none"` у `token_endpoint_auth_methods_supported`.
- Вхід застосунку (cookie) і токени MCP — окремі механізми зі спільною таблицею користувачів.

## Перевірити перед M5

- Чи працює CIMD у Claude у вебі, на Android і в Claude Code.
- Яку ревізію протоколу використовують Claude і Go SDK.

## Джерела

- [MCP 2026-07-28, changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog)
- [Claude: Authentication for connectors](https://claude.com/docs/connectors/building/authentication)
