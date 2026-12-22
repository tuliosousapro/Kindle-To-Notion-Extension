---
name: chrome-extension-cicd
description: Set up, validate or troubleshoot GitHub Actions releases for Manifest V3 Chrome extensions using Google OAuth, with optional Vercel CI and backend deployment. Use for Chrome Web Store publishing automation, draft uploads or manual releases.
---

# Chrome extension CI/CD

Read [setup.md](references/setup.md) for account setup and Vercel settings. Substitute the target app for APP_NAME in examples. Keep actual environment variable names consistent with the backend.

## Inspect

- Read repository instructions, git status, remotes, manifest files, build scripts, lockfiles and existing workflows. Identify the Chrome build output and intended publisher/item. Resolve ambiguity before targeting a listing.
- For a status request, report evidence without edits. For setup, implement missing pieces locally and preserve existing triggers and user changes. Avoid duplicate workflows. Commit, push, dispatch, deploy or publish only within the user's authorized scope. Setup alone authorizes no live release.

## Implement

1. Use the reference to guide the publisher through Google Cloud, Web Store and GitHub configuration. Check secret names only. Treat a 403 listing secrets as unknown. Keep OAuth as the default. Never request secret values in chat.
2. Create or adapt `.github/workflows/deploy-chrome-web-store.yml`. Use read-only contents permission, per-item concurrency, checkout without persisted credentials and the repo's frozen install, lint, test and build commands where applicable. Keep credentials out of build steps.
3. For new workflows use release tags matching `vX.Y.Z` and manual dispatch with boolean `publish` default false. Restrict manual releases to the default branch. Validate MV3 and exact tag/version equality before upload. Package only the clean browser output with manifest.json at ZIP root. Exclude secrets, symlinks and development files.
4. Exchange CHROME_WEB_STORE_CLIENT_ID, CHROME_WEB_STORE_CLIENT_SECRET and CHROME_WEB_STORE_REFRESH_TOKEN at https://oauth2.googleapis.com/token with grant_type=refresh_token. Scope secrets to the release step. Mask the returned access token with GitHub add-mask immediately. Keep it in that shell, disable tracing and avoid raw response logs.
5. Follow [Google's API guide](https://developer.chrome.com/docs/webstore/using-api) for new workflows. For v2 obtain the publisher ID from Account as CHROME_WEB_STORE_PUBLISHER_ID in addition to the four reference secrets. Use CHROME_WEB_STORE_EXTENSION_ID for the item. Check HTTP and API states, poll pending processing with a timeout and stop on errors or a version mismatch. Submit only a confirmed upload for a release tag or explicit publish=true. Preserve working legacy integrations unless migration is requested or required.
6. Configure Vercel only when requested or already in scope. Keep CI checks separate from hosting and Chrome submission. Verify project, team and root before linking. Avoid duplicate Git and Actions production deployments.

## Verify and hand off

- Parse workflow YAML, check shell syntax, run relevant project checks and inspect a local ZIP. Test tag mismatch, draft and publish conditions with mock responses. Never dispatch a draft as a dry run. It replaces store state.
- Explain manual release via Actions → Run workflow or Developer Dashboard → Package → Upload new package → Submit for review. For tag releases verify the intended commit passed CI and the new version exceeds the published version before pushing the matching tag.
- Diagnose invalid_grant via consent status and client pairing, 403 via publisher access/API enablement, 404 via resource path and IDs. Sanitize diagnostics.
- Report changed files, checks, remaining account steps and verified release state. Distinguish draft, submitted, under review and live.
