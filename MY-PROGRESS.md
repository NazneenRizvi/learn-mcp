\# Learn-MCP - Mera Kaam (1 Dec se Ab Tak)



\## Hackathon

\- Name: Pakistan's First FDE Hackathon - Build and Sell MCP Apps

\- Repo: panaversity/learn-mcp

\- Last Date: 13 Dec, 11:59 PM (PKT)

\- Submit: Fork ka link form me dena hai

\- Rule: Main repo me PR nahi kholna, apne fork me kaam karna hai



\## Step-00: Readiness Check - DONE ✅

\- GitHub account hai, commit / push aata hai

\- Terminal / cmd aati hai - npm run dev chalana aata hai

\- TypeScript aati hai - function read kar sakti hun

\- HTTP / JSON / API samajh hai

\- SQL - Learning pe hai - SELECT, JOIN, GROUP BY

\- Secrets - .env file kabhi upload nahi karni

\- Claude ke sath kaam karna aata hai



\## Step-01: Hello World - DONE ✅

\- Cloudflare account banaya

\- Pehli baar npm run dev chalaya

\- Pehla MCP server live kiya



\## Step-02: Tools - DONE ✅

\- Server me Tools lagaye



\## Step-03: Resources and Prompts - DONE ✅

1\. Tools: Product added: CHAI - Price: $100 - ID: 2

2\. Prompts: summarize\_\_products chalaya, message aaya "Please summarize all the products..."

3\. Resources: product://{id} template dikha

&#x20;  Inspector me ID box nahi tha is liye Product not found aaya, server sahi tha.

Result: Step-03 SAB SAHI HAY ✅



\## Step-04: Auth - 80% DONE ✅

\- Local Auth Server CHAL RAHA HAI - DONE ✅

\- Server: http://127.0.0.1:8788 pe ON hai

\- Login test kiya: POST /login se token mila

\- Test User: test@test.com / 12345678

\- User ID: 63187269-5d0a-4abc-b74f-a2aed113149e

\- Token har baar naya banta hai (iat time change hota hai) - ye normal hai

\- PHYSICAL Check Samajh Aa Gaya ✅

\- curl se login karke 2 baar token liya, dono baar PASS hua

\- Browser me http://127.0.0.1:8788/ kholne pe {"error":"Not found"} aata hai

\- Ye GHALAT nahi hai, ye SAHI hai! Kyun ke Server WEBSITE nahi hai, API hai

\- Server me sirf 3 darwaze hain: POST /signup, POST /login, POST /mcp

\- Browser GET / mangta hai jo hai hi nahi, is liye NOT FOUND aata hai

\- NOT FOUND aana = Server ON hai, BAND hota to Site can't be reached aata

\- Step 0/3 vs Step 4 ka Farq Samajh Aa Gaya ✅

\- Step 0/3: Bina taale wala - koi login nahi, seedha connect, sab ke liye khula

\- Step 4: Taale wala - Pehle login, phir Token (chabi), phir tool chalega

\- Bina Token ke 401 Unauthorized aayega - yehi SECURITY hai

\- Contest me aisa hi hona chahiye, judge curl + token se check karenge, browser se nahi

\- Baaki Hai:

\- Better Auth + Cloudflare D1 banana

\- Har user Company (Tenant) ka hoga

\- Role: member ya admin

\- Notes per-user honge: org:<orgId>:user:<userId>:note:<noteId>

\- Naya tool: list\_company\_members - sirf admin ke liye

\- Test hoga Claude.ai, Claude Desktop aur ChatGPT me



\## Agla Kaam

1\. Step-04 ko D1 + Better Auth pe shift karna

2\. /mcp ko lock karna (Token check)

3\. list\_company\_members tool banana (admin only)

4\. Claude / ChatGPT se sign-in test karna

5\. Step-05 shuru karna

