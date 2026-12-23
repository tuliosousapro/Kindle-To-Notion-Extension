# Notion OAuth Proxy Server

This is a secure proxy server for handling OAuth token exchange for the Kindle to Notion Extension. The client secret must be kept secure on the server side and cannot be stored in the browser extension.

## Why is this needed?

Browser extensions are public code that anyone can inspect. If we included the Notion Client Secret in the extension, anyone could extract it and use it maliciously. This proxy server keeps the secret secure while still allowing the extension to use OAuth.

## Setup Instructions

### 1. Prerequisites

- Node.js 14 or higher
- A Notion integration (create at <https://www.notion.so/my-integrations>)
- A hosting service (Vercel, Heroku, AWS, etc.) or your own server

### 2. Configure Notion Integration

1. Go to <https://www.notion.so/my-integrations>
2. Click "New integration"
3. Fill in the integration details:
   - **Name**: Kindle to Notion Extension
   - **Type**: Public
   - **OAuth Domain & URIs**:
     - **Redirect URI**: Add `https://YOUR_EXTENSION_ID.chromiumapp.org/oauth`.
     - Do not register the retired proxy `/oauth/callback` route; remove it from existing integrations.
4. Copy your **Client ID** and **Client Secret**

### 3. Install Dependencies

```bash
cd oauth-proxy-server
npm install
```

### 4. Configure Environment Variables

Create a `.env` file based on `.env.example`:

```bash
cp .env.example .env
```

Edit `.env` and add your credentials:

```env
NOTION_CLIENT_ID=your_actual_client_id
NOTION_CLIENT_SECRET=your_actual_client_secret
PORT=3000
```

### 5. Run Locally (Development)

```bash
npm run dev
```

The server will start on `http://localhost:3000`

### 6. Deploy to Production

#### Option A: Vercel (Recommended - Free)

1. Connect the repository under **Vercel → Project Settings → Git** and set the production branch to `main`.
2. Set the root directory to `oauth-proxy-server`, the framework to Express and the Node.js version to 24.x.
3. Store `NOTION_CLIENT_ID` and `NOTION_CLIENT_SECRET` in Vercel's production environment. Keep them out of GitHub.
4. Configure and verify the cache protection and rate limit below.

Vercel builds the proxy directly from Git. The project's Ignored Build Step skips
unrelated changes on `main`. The proxy's `vercel.json` limits automatic deployments
to `main` and runs the proxy tests before the build can proceed.

GitHub Actions runs **Test OAuth proxy** on relevant pull requests and pushes.
Running it manually only runs tests. To retry a deployment, open **Deployments**
in Vercel, check the commit and choose **Redeploy**. Verify that the production
alias serves the expected commit and that `GET /health` returns HTTP 200.

##### OAuth cache protection on Vercel

Published and verified on 2026-12-04. Under **CDN → Routing Rules**, the
`OAuth cache protection` rule matches regex `^/[oO][aA][uU][tT][hH](/.*)?$`
for all methods and sets response headers `Cache-Control: no-store` and
`Pragma: no-cache`. It changes no destinations or response statuses.
This project setting complements the source middleware and does not deploy it.

Live checks verified both headers on token validation/parser errors, callback
errors and preflight responses, including case/slash variants. Health remained
unchanged. Real successful token exchanges were not exercised. Preserve this
rule when deploying source changes and verify the resulting response headers.

##### OAuth rate limit on Vercel

**Published and verified against production on 2026-12-04.** Use
Vercel's native Firewall rate limiting so counters survive function restarts
and are shared across function instances within a Vercel region. This does
not require a separate counter database.

The token route also uses `express-rate-limit` before JSON parsing: at most
100 requests per minute per client IP and server process. It returns JSON
HTTP 429 with `Retry-After` when exceeded. This bounds traffic to a running
process, but its in-memory counters are not shared between serverless
instances. Keep the Vercel Firewall rule below for production-wide coverage;
other hosts still need an equivalent shared ingress limit. If a deployment
uses a reverse proxy, configure trusted client IP handling at that ingress
instead of trusting caller-supplied forwarding headers in this app.

In the Vercel project serving this proxy, open **Firewall → Rules → Project
rules → Add Rule** and configure the following settings:

| Setting | Value |
| --- | --- |
| Name | OAuth token exchanges |
| First condition | **Method → Equals → POST** |
| AND condition | **Request Path → Is any of → `/oauth/token`, `/oauth/token/`** |
| Action | **Rate Limit** |
| Algorithm | **Fixed Window** |
| Time window | **60 seconds** |
| Request limit | **20** |
| Counting key | **IP** only, using Vercel's built-in key |
| Action after limit | **Too Many Requests (429)** |

Vercel's condition operators are case insensitive, matching Express's current
route behavior. Include both paths because Express also accepts a trailing
slash. Use one rule and one IP counter across both paths; do not add path,
query, Origin or caller-supplied IP headers as counting keys. Count every
matching request, including validation failures. Do not add response filters,
browser challenges or persistent IP blocks. `OPTIONS` preflights,
`GET /health` and the callback do not match this rule.

Manual linking remains available: the popup saves the user's integration
token and database ID, and database discovery/exports call Notion directly.
Neither that setup nor ongoing exports use this OAuth exchange route.

The limit of 20 attempts per minute accommodates retries, but users sharing
a public IP share the allowance. Review normal traffic and the existing
Firewall configuration before approval. Preserve existing rules and check
for earlier **Bypass** rules or deployment rewrites/aliases that could evade
the match. Apply the rule to the project and all hostnames serving the proxy.
Vercel currently allows one rate-limit rule on Hobby; if that slot is already
used, review the existing rule rather than replacing it or upgrading the plan.
Review any pricing prompt before accepting it.

Use **Add Rule → Review Change → Publish** to activate a new rule.
This is a separate production configuration change: saving this README or
redeploying the application does not activate the rule.

Verify the published rule using a test source IP and an agreed time window:

1. Send `POST` requests with `Content-Type: application/json` and the empty
   JSON object `{}`. These should return the proxy's HTTP 400 before the
   allowance is exhausted and cannot initiate an upstream token exchange.
2. Within one fixed window and region, exceed 20 attempts, alternating the
   two paths, mixed case and query strings. Confirm HTTP 429 and the matching
   rule in Vercel Firewall events. Changing `Origin`, `X-Forwarded-For` or
   `X-Real-IP` must not grant a fresh allowance. Stop after confirming denial.
3. While limited, confirm `GET /health` and a normal extension CORS preflight
   still work. Confirm the window reset restores the expected HTTP 400 for
   an empty token request. A different source IP should have its own allowance.
4. Check a normal extension OAuth login after the reset and a manual-token
   database discovery/export. Keep real tokens and authorization codes out of
   logs, screenshots and test fixtures.

The production check on 2026-12-04 observed HTTP 400 for the first 20 empty
requests and HTTP 429 for request 21. Case, trailing-slash and query variants
shared the allowance. Changing Origin and forwarded-IP headers did not bypass
it. Health returned 200 and extension preflight returned 204 while limited;
the empty token request returned 400 again after the window reset.

The observed Firewall 429 responses had `Content-Type: application/json` and
`Cache-Control: private, no-store, max-age=0`, with no `Retry-After` or
`Access-Control-Allow-Origin` header. They are generated before Express;
application response headers must not be assumed. Retry login after the window
resets; do not automatically replay an authorization code. The check used one
source IP and one edge region. Real Notion OAuth login and a manual-token
browser export were not exercised; existing simulated extension tests passed.
Vercel's traffic chart returned an error, so the published settings and actual
HTTP responses provide the verification evidence. Record deployment-specific
results privately. Roll back by disabling only this rule and publishing that change.

Counters are per region, not globally shared; fixed windows can also permit
bursts across a window boundary. This controls attempts per IP and does not
authenticate clients or prevent distributed abuse. Other hosting options
need their own shared ingress rate limit.

References: [Vercel WAF rate limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting)
and [rule configuration](https://vercel.com/docs/vercel-firewall/vercel-waf/rule-configuration).

#### Option B: Heroku

1. Create a Heroku app: `heroku create`
2. Set environment variables:

   ```bash
   heroku config:set NOTION_CLIENT_ID=your_client_id
   heroku config:set NOTION_CLIENT_SECRET=your_client_secret
   ```

3. Deploy: `git push heroku main`

#### Option C: Your Own Server

1. Copy files to your server
2. Install dependencies: `npm install`
3. Set environment variables
4. Run with PM2 or similar: `pm2 start server.js`

### 7. Update Extension Configuration

After deploying, update the extension's OAuth configuration:

1. Open `/source/chrome/oauth-config.js`
2. Set `proxyServerUrl` to your deployed server URL (e.g., `https://your-server.com`)
3. Set `clientId` to your Notion Client ID

## API Endpoints

### `GET /health`

Health check endpoint

**Response:**

```json
{
  "status": "ok",
  "message": "Notion OAuth Proxy Server is running",
  "timestamp": "2025-11-25T12:00:00.000Z"
}
```

### `POST /oauth/token`

Exchange authorization code for access token

Send a JSON object with nonempty string fields `code` and `redirect_uri`.
Each value may contain up to 4,096 JavaScript string characters.
The redirect must be an absolute HTTP or HTTPS URL with no whitespace,
backslashes, embedded credentials, or fragment. Use HTTPS in production
and a redirect registered with Notion. The proxy additionally requires an exact
match in `ALLOWED_REDIRECT_URIS` in `server.js`:

- `https://camgnmkmolfidaefoidblkkloimnmalo.chromiumapp.org`
- `https://camgnmkmolfidaefoidblkkloimnmalo.chromiumapp.org/oauth`

Published to Vercel production and verified with rejection probes on 2026-12-05.
No host, path, port, trailing-slash or query normalization is performed.
Unlisted redirects return HTTP 400 before contacting Notion. If hosting your
own integration, update this list to its explicitly registered redirects and
test the matching clients. Store IDs or localhost URLs are not automatically
trusted. Manual token/database linking is unaffected. This restriction does
not replace login transaction binding. The former callback is retired.
Validation preserves accepted values for the provider exchange.

Invalid fields and malformed JSON receive HTTP 400. JSON bodies exceeding
Express's default 100 KB limit receive HTTP 413. Error responses use the
`invalid_request` code and omit parser details.

The request to Notion has an eight-second deadline, covering both response
headers and reading the token response body. On expiry, the proxy aborts
the request and returns HTTP 504 with `error: "token_exchange_timeout"`
and a generic description. This leaves time for a response before the
extension's ten-second request timeout. Successful exchanges retain their
existing response fields. OAuth responses, including timeouts, use
`Cache-Control: no-store` and `Pragma: no-cache`.

**Request:**

```json
{
  "code": "authorization_code_from_notion",
  "redirect_uri": "https://camgnmkmolfidaefoidblkkloimnmalo.chromiumapp.org/oauth"
}
```

**Response:**

```json
{
  "access_token": "secret_...",
  "workspace_id": "...",
  "workspace_name": "My Workspace",
  "workspace_icon": "🚀",
  "bot_id": "...",
  "owner": {...}
}
```

## Security Considerations

1. **Never commit `.env` file** - It contains your client secret
2. **Use HTTPS in production** - Required for OAuth security
3. **Keep dependencies updated** - Run `npm audit` regularly
4. **Monitor server logs** - Check for suspicious activity
5. **Rate limiting** - Apply and verify the Vercel Firewall rule above for Vercel deployments; other hosts need an equivalent shared ingress control
6. **Browser origins** - By default the proxy allows the published Chrome
   origin `chrome-extension://camgnmkmolfidaefoidblkkloimnmalo`. Set
   `ALLOWED_ORIGINS` to a comma-separated list of additional exact trusted
   origins only when needed. Do not include paths or trailing slashes.
   This does not register new OAuth redirect URIs. Requests without an
   Origin header still require a valid authorization code and registered
   redirect. CORS alone cannot authenticate a caller.

## Testing

Run the automated checks with Node.js 24 and `npm test` from this
directory. They start a local proxy on an available port, simulate Notion
responses, and exercise health, token validation, and callback handling.
The provider stub also simulates stalled headers and partial token bodies.
During these automated tests, the eight-second deadline is shortened to 30 milliseconds.
Timer cleanup is checked after success, provider rejection, invalid JSON,
and network failure. These tests do not contact Notion or use real grants.

The retired `/oauth/callback` returns HTTP 410 with a fixed plain-text message
and no-store headers. It never reflects or forwards codes, state or errors.
Its URL is no longer accepted by `/oauth/token`. Remove that redirect from
the Notion integration settings. Current extension login uses
`launchWebAuthFlow` with the extension redirect; manual linking is unchanged.
Callback tests cover query contents, markup, repeated parameters, case/slash
variants and HEAD. A separate exchange test rejects the retired redirect.

Test the health endpoint:

```bash
curl http://localhost:3000/health
```

Test token exchange (requires valid code from Notion OAuth flow):

```bash
curl -X POST http://localhost:3000/oauth/token \
  -H "Content-Type: application/json" \
  -d '{
    "code": "test_code",
    "redirect_uri": "https://camgnmkmolfidaefoidblkkloimnmalo.chromiumapp.org/oauth"
  }'
```

## Troubleshooting

### Error: "NOTION_CLIENT_ID and NOTION_CLIENT_SECRET must be set"

- Make sure your `.env` file exists and contains valid values
- Check that you're running the server from the correct directory

### HTTP 403 during browser sign-in or preflight

- Check the browser's Origin against the published extension ID and any configured origins.
- For local testing, explicitly add the development origin to the local `ALLOWED_ORIGINS` only.

### Error: "token_exchange_failed"

- Check that your Client ID and Secret are correct
- Verify the redirect_uri matches what's configured in Notion
- Ensure the authorization code hasn't expired (they're single-use and short-lived)

## Support

For issues or questions:

- Check the main extension README
- Open an issue on GitHub
- Review Notion's OAuth documentation: <https://developers.notion.com/docs/authorization>
