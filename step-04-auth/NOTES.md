\# Step 04 - Auth



Live MCP server: https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev/mcp



\## Kya kaam karta hai

\- OAuth 2.1 (authorization code + PKCE): /.well-known discovery, /register, /authorize (login page), /token.

\- Refresh token: login par milta hai (30 din), har refresh par purana ban ho jata hai (rotation).

\- Audience check: token sirf is server ke /mcp ke liye valid hai.

\- Login limit: 15 minute mein 10 galat password ke baad /authorize par login band (Claude aur ChatGPT ka login).

\- /mcp: Bearer token zaroori hai, warna 401 aur resource\_metadata ka pata.

\- Purana /signup aur /login (Bearer token) bhi chalta hai. Is par login limit nahi hai.

\- Companies: pehli login par personal company banti hai, aur user uska admin hota hai. Role har request par database se padha jata hai.

\- Per-user notes: save-note, list-notes, get-note. Har note org\_id aur user\_id se filter hota hai.

\- Admin-only tools: list\_company\_members, invite\_member. Member ko 403 milta hai.

\- Tools: add-product, calculate-total, save-note, list-notes, get-note, list\_company\_members, invite\_member.



\## Security

\- Password PBKDF2 (SHA-256, 100,000 iterations) se hash hota hai.

\- JWT\_SECRET Cloudflare secret mein hai, code mein nahi.

\- Auth code ek dafa chalta hai, 5 minute mein expire hota hai, aur PKCE S256 check hota hai.



\## Test

\- test-oauth.mjs: 9 checks. Sab PASS.

\- test-notes.mjs: 10 checks (notes isolation, admin tools, member 403). Sab PASS.

\- test-refresh.mjs: 7 checks (refresh, rotation, replay 400, audience, galat token 401). Sab PASS.

\- Claude: OAuth login se add-product (ID 2) aur calculate-total (2 x 49.5 = 99) chal chuke hain. Saboot claude.png hai.

\- ChatGPT: OAuth (PKCE) se calculate-total (2 x 49.5 = 99) aur save-note (ID 2) chal chuke hain, list-notes se note wapas mila. Saboot chatgpt.png aur chatgpt-notes.png hai.



\## Abhi baaqi hai (sach)

\- Better Auth ki jagah khud likha OAuth server hai. README mein Better Auth likha tha.

\- Notes D1 database mein hain, KV mein nahi. Isolation same hai.

\- JWT\_SECRET aur Neon password chat mein aa chuke hain, inhein rotate karna baaqi hai.

\- Security review poori nahi hui. Sirf wo masle theek kiye gaye hain jo upar likhe hain.

\- Defence video abhi nahi bani.

