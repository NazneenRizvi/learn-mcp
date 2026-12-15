// Minimal self-contained OAuth 2.1 login & consent HTML pages for Better Auth MCP flows.
// Preserves the signed `oauth_query` parameter across sign-in/sign-up and consent approval.

function pageShell(title: string, body: string): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 420px; margin: 48px auto; padding: 0 16px; color: #111827; background: #f9fafb; }
    .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px; box-shadow: 0 1px 3px rgba(0,0,0,.06); }
    h1 { font-size: 1.25rem; margin: 0 0 8px; }
    p.sub { color: #4b5563; font-size: 0.9rem; margin: 0 0 20px; }
    label { display: block; font-size: 0.875rem; font-weight: 500; margin-bottom: 12px; }
    input, select { width: 100%; box-sizing: border-box; margin-top: 4px; padding: 9px 10px; border: 1px solid #d1d5db; border-radius: 8px; font-size: 0.95rem; }
    button { width: 100%; padding: 10px 14px; border: 0; border-radius: 8px; font-size: 0.95rem; font-weight: 600; cursor: pointer; }
    .primary { background: #111827; color: #fff; margin-top: 6px; }
    .secondary { background: #f3f4f6; color: #111827; margin-top: 8px; }
    .toggle { margin-top: 14px; text-align: center; font-size: 0.875rem; color: #4b5563; }
    .toggle a { color: #111827; font-weight: 600; cursor: pointer; text-decoration: underline; }
    .error { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; padding: 10px; border-radius: 8px; font-size: 0.875rem; margin-bottom: 14px; display: none; }
    .scopes { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 12px; font-size: 0.875rem; margin-bottom: 16px; }
  </style>
</head>
<body>
  <div class="card">${body}</div>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export function renderLoginPage(): Response {
  return pageShell(
    "Sign in — learn-mcp Step 04",
    `<h1>Sign in to Stockroom MCP</h1>
     <p class="sub">Authenticate with Better Auth to connect Claude or ChatGPT to your company workspace.</p>
     <div id="err" class="error"></div>
     <form id="auth-form">
       <label id="name-wrap" style="display:none;">Name
         <input id="name" type="text" autocomplete="name" placeholder="Your name">
       </label>
       <label>Email
         <input id="email" type="email" required autocomplete="email" placeholder="you@company.com">
       </label>
       <label>Password (min 8 characters)
         <input id="password" type="password" required minlength="8" autocomplete="current-password">
       </label>
       <button id="submit-btn" type="submit" class="primary">Sign in</button>
     </form>
     <div class="toggle">
       <span id="toggle-text">New user?</span>
       <a id="toggle-link">Create an account</a>
     </div>
     <script>
       let mode = "signin";
       const form = document.getElementById("auth-form");
       const nameWrap = document.getElementById("name-wrap");
       const submitBtn = document.getElementById("submit-btn");
       const toggleText = document.getElementById("toggle-text");
       const toggleLink = document.getElementById("toggle-link");
       const errBox = document.getElementById("err");

       toggleLink.addEventListener("click", () => {
         mode = mode === "signin" ? "signup" : "signin";
         nameWrap.style.display = mode === "signup" ? "block" : "none";
         submitBtn.textContent = mode === "signup" ? "Create account & continue" : "Sign in";
         toggleText.textContent = mode === "signup" ? "Already have an account?" : "New user?";
         toggleLink.textContent = mode === "signup" ? "Sign in" : "Create an account";
         errBox.style.display = "none";
       });

       form.addEventListener("submit", async (e) => {
         e.preventDefault();
         errBox.style.display = "none";
         const email = document.getElementById("email").value.trim();
         const password = document.getElementById("password").value;
         const name = document.getElementById("name").value.trim() || email.split("@")[0];
         const endpoint = mode === "signup" ? "/api/auth/sign-up/email" : "/api/auth/sign-in/email";
         const payload = mode === "signup" ? { name, email, password } : { email, password };

         try {
           const res = await fetch(endpoint + window.location.search, {
             method: "POST",
             headers: { "Content-Type": "application/json" },
             credentials: "include",
             body: JSON.stringify(payload),
           });
           const data = await res.json().catch(() => ({}));
           if (!res.ok) {
             errBox.textContent = data.message || data.error || "Authentication failed";
             errBox.style.display = "block";
             return;
           }
           if (data.url) {
             window.location.href = data.url;
             return;
           }
           window.location.href = "/api/auth/oauth2/authorize" + window.location.search;
         } catch (err) {
           errBox.textContent = "Network error while signing in.";
           errBox.style.display = "block";
         }
       });
     </script>`
  );
}

export function renderConsentPage(): Response {
  return pageShell(
    "Authorize MCP Access — learn-mcp Step 04",
    `<h1>Authorize MCP Connector</h1>
     <p class="sub">An AI client is requesting access to your Stockroom MCP tools and private notes.</p>
     <div id="err" class="error"></div>
     <div id="org-wrap" style="display:none;">
       <label>Company workspace
         <select id="org-select"></select>
       </label>
     </div>
     <div class="scopes">
       <strong>Requested permissions:</strong>
       <div id="scope-list">mcp, openid, profile, email, offline_access</div>
     </div>
     <button id="allow-btn" class="primary" type="button">Allow access</button>
     <button id="deny-btn" class="secondary" type="button">Deny</button>
     <script>
       const params = new URLSearchParams(window.location.search);
       const oauthQuery = params.get("oauth_query") || window.location.search.replace(/^\\?/, "");
       const scopeParam = params.get("scope");
       if (scopeParam) {
         document.getElementById("scope-list").textContent = scopeParam;
       }
       const errBox = document.getElementById("err");
       const orgWrap = document.getElementById("org-wrap");
       const orgSelect = document.getElementById("org-select");

       async function loadOrgs() {
         try {
           const res = await fetch("/api/auth/organization/list", { credentials: "include" });
           if (!res.ok) return;
           const orgs = await res.json();
           if (Array.isArray(orgs) && orgs.length > 0) {
             orgWrap.style.display = "block";
             for (const org of orgs) {
               const opt = document.createElement("option");
               opt.value = org.id;
               opt.textContent = org.name;
               orgSelect.appendChild(opt);
             }
           }
         } catch {
           // Ignore if organization list isn't needed
         }
       }
       loadOrgs();

       async function submitConsent(accept) {
         errBox.style.display = "none";
         try {
           if (accept && orgSelect.value) {
             await fetch("/api/auth/organization/set-active", {
               method: "POST",
               headers: { "Content-Type": "application/json" },
               credentials: "include",
               body: JSON.stringify({ organizationId: orgSelect.value }),
             });
           }
           const res = await fetch("/api/auth/oauth2/consent", {
             method: "POST",
             headers: { "Content-Type": "application/json" },
             credentials: "include",
             body: JSON.stringify({ accept, oauth_query: oauthQuery }),
           });
           const data = await res.json().catch(() => ({}));
           if (!res.ok) {
             errBox.textContent = data.message || data.error || "Consent request failed";
             errBox.style.display = "block";
             return;
           }
           if (data.url || data.redirectURI) {
             window.location.href = data.url || data.redirectURI;
             return;
           }
           errBox.textContent = "Authorization completed, but no redirect URL was returned.";
           errBox.style.display = "block";
         } catch {
           errBox.textContent = "Network error while submitting consent.";
           errBox.style.display = "block";
         }
       }

       document.getElementById("allow-btn").addEventListener("click", () => submitConsent(true));
       document.getElementById("deny-btn").addEventListener("click", () => submitConsent(false));
     </script>`
  );
}
