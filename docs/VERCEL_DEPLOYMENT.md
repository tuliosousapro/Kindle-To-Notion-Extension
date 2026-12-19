# OAuth proxy deployment

The OAuth proxy is deployed from `oauth-proxy-server/` by
`.github/workflows/deploy-vercel.yml` whenever that directory changes on `main`.

Set the Vercel project root directory to `oauth-proxy-server`, then add these
encrypted GitHub Actions secrets: `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and
`VERCEL_PROJECT_ID`.

Add these variables in Vercel for the Production environment:

- `NOTION_CLIENT_ID`
- `NOTION_CLIENT_SECRET`
- `ALLOWED_ORIGINS` (optional; comma-separated development origins)

The Notion client secret must only exist in Vercel's environment settings. It
is never committed to GitHub or shipped in the extension. The workflow runs the
proxy tests before deploying and fails without publishing if they fail.
