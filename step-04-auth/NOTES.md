Step 04 — Authentication & Authorization

1. Live MCP Server

Server URL:
https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev/mcp

2. Authentication & Token Management

OAuth 2.1 with PKCE: Authorization Code Flow, discovery, dynamic client registration, login and token endpoints.

Refresh Tokens: 30-day validity with automatic token rotation. Previous refresh tokens become invalid after use.

Audience Validation: Tokens are valid only for this MCP server's /mcp endpoint.

Login Protection: /authorize blocks login after 10 incorrect password attempts within 15 minutes.

MCP Authorization: /mcp requires a valid Bearer token. Unauthorized requests receive 401 with resource metadata information.

Legacy Authentication: /signup and /login Bearer-token routes are still supported. These routes do not currently have login rate limiting.

3. Organization & User Management

Company Creation: A personal company is created on the user's first login, and the user becomes its admin.

Role-Based Access: User roles are fetched from the database on every request.

Private Notes: save-note, list-notes, and get-note are available. Notes are filtered by org_id and user_id.

Admin Permissions: list_company_members and invite_member are admin-only tools. Regular members receive 403 Forbidden.

4. Available MCP Tools

add-product

calculate-total

save-note

list-notes

get-note

list_company_members

invite_member

5. Security Implementation

Passwords are hashed using PBKDF2 with SHA-256 and 100,000 iterations.

JWT_SECRET is stored as a Cloudflare secret, not in the source code.

Authorization codes are single-use and expire after 5 minutes.

PKCE S256 verification is implemented.

Refresh token rotation helps prevent replay of previously used refresh tokens.

6. Automated Test Results

Test File

Checks

Result

test-oauth.mjs

9

PASS

test-notes.mjs

10

PASS

test-refresh.mjs

7

PASS

Total: 26 checks passed.

Tests cover OAuth authentication, notes isolation, admin permissions, member access restrictions, refresh token rotation, replay protection and audience validation.

7. Client Integration & Evidence

Claude

OAuth login completed.

add-product successfully created product ID 2.

calculate-total returned 99 for 2 × 49.5.

Evidence: claude.png

ChatGPT

OAuth 2.1 with PKCE successfully connected.

calculate-total returned 99 for 2 × 49.5.

save-note successfully created note ID 2.

list-notes successfully retrieved the saved note.

Evidence: chatgpt.png and chatgpt-notes.png

8. Known Limitations & Remaining Work

Authentication Library: A custom OAuth server is implemented instead of Better Auth. The README previously mentioned Better Auth.

Notes Storage: Notes are stored in the D1 database instead of Cloudflare KV. User and organization isolation is implemented.

Security Review: A complete security review is still pending. Only the issues documented above have been addressed.

Defence Video: The project defence video has not yet been recorded.
