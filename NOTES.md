# Step 04 - Auth

Live MCP server: https://learn-mcp-step-04.nazneen-learn-mcp-123.workers.dev/mcp

## Kya kaam karta hai
- POST /signup: email aur password se user banata hai (D1 database), JWT token deta hai.
- POST /login: email aur password check karke JWT token deta hai.
- POST /mcp: sirf valid Bearer token ke saath chalta hai. Tools: add-product, calculate-total.

## Security
- Password PBKDF2 (SHA-256, 100,000 iterations) se hash hota hai, plain text kabhi store nahi hota.
- JWT_SECRET Cloudflare secret mein hai, code mein nahi.
- Bina token ke /mcp par 401 Unauthorized aata hai.

## Screenshots
- claude.png: Claude mein connector se add-product tool call.
- chatgpt.png: ChatGPT mein connector se add-product tool call.