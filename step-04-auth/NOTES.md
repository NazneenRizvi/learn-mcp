# Step 04 - Auth

Live MCP server: https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev/mcp

## Kya kaam karta hai
- OAuth 2.1 (authorization code + PKCE) Better Auth ke zariye: discovery, /register (DCR), /authorize (login page), /token.
- /mcp: Bearer token zaroori hai, warna 401 aur resource_metadata ka pata.
- Refresh token: login par milta hai, har refresh par purana ban ho jata hai (rotation).
- Audience check: token sirf is server ke /mcp ke liye valid hai.
- Companies: pehli login par personal company banti hai, aur user uska admin hota hai.
- Per-user notes: save-note, list-notes, get-note. Notes Workers KV (NOTES) mein hain, key org:<orgId>:user:<userId>:note:<noteId>.
- Admin-only tools: list_company_members, invite_member. Member ko 403 milta hai.
- Tools: add-product, calculate-total, save-note, list-notes, get-note, list_company_members, invite_member.

## Security
- Password Better Auth se hash hota hai (scrypt/PBKDF2 Better Auth ka default).
- BETTER_AUTH_SECRET Cloudflare secret mein hai, code mein nahi.
- Auth code ek dafa chalta hai, aur PKCE S256 check hota hai.

## Test (local aur live)
- npm test: 5 tests PASS, fail 0.
- test-refresh.mjs (live): 5 checks PASS.
- test-oauth.mjs (live): pichle run mein login, DCR, authorize, token, code replay 400 aur /mcp 200 PASS. Ek run mein Cloudflare CPU limit (503/1102) aaya.
- test-notes.mjs (live): notes isolation aur member 403 ka result CPU limit ki wajah se kabhi kabhi fail hota hai. Fresh run chahiye.

## Client Integration & Evidence
- Claude: OAuth login se save-note aur list-notes chal chuke hain. Note "claude test" (ID mxn4o0tr-99108bb1). Screenshot claude.png hai.
- ChatGPT: OAuth se list-notes aur get-note chal chuke hain. Note content "hello from claude". Screenshot chatgpt-notes.png hai.

## Abhi baaqi hai (sach)
- Cloudflare Free plan par CPU limit (1102/503) login par aa sakta hai. Workers Paid plan par ye hal hoga, jo abhi active nahi hai.
- Security review poori nahi hui.
- JWT_SECRET aur Neon password chat mein aa chuke hain, inhein rotate karna baaqi hai.
- Defence video abhi nahi bani.