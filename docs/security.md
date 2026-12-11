# Security

v0.1.0 uses a shared household password, configured with GROCYFLOW_PASSWORD in the runtime .env alongside GROCY_API_KEY and GROCYFLOW_SESSION_SECRET. No user database. Future Grocy user integration is out of scope. Fail closed if secrets are missing. Use constant-time password verification, rate-limit login attempts, signed expiring session cookies (30 days proposed default), Secure, HttpOnly, SameSite=Lax, logout, and origin/CSRF checks for mutations. Authenticate all private pages, endpoints and image routes. Never expose API key or session secret to client bundles or logs. Restrict external image downloads against SSRF. No arbitrary proxy paths or blind write retries. HTTPS required; test direct port bypass, unauthorized requests, session expiry and logout. Do not cache private data in service worker. Production release requires security acceptance.

## v0.2.0-rc.1 extension

See [RC implementation, verification, deployment and acceptance](v0.2.0-rc.1.md) for issues #8, #9 and #10. Existing v0.1.0 booking and security requirements continue to apply. This is a draft test candidate; household acceptance remains pending.
