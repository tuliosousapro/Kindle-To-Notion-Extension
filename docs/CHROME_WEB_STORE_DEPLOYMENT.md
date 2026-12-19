# Chrome Web Store deployment

The `Deploy Chrome extension` workflow packages `source/chrome` and deploys it when a semver tag such as `v1.10.0` is pushed. A manual run can upload without publishing by setting `publish` to `false`.

Add these repository secrets before using the workflow:

- `CHROME_WEB_STORE_EXTENSION_ID` — the extension ID from the Chrome Web Store Developer Dashboard.
- `CHROME_WEB_STORE_CLIENT_ID` — the OAuth client ID created for Chrome Web Store API access.
- `CHROME_WEB_STORE_CLIENT_SECRET` — the matching OAuth client secret.
- `CHROME_WEB_STORE_REFRESH_TOKEN` — a refresh token authorized for the Chrome Web Store API scope.

The workflow checks that the tag version matches `source/chrome/manifest.json`, validates the ZIP, uploads it through the Chrome Web Store API, and publishes it for tag pushes. It never stores or prints secret values.

Google must have the Chrome Web Store API enabled for the OAuth project, and the account behind the refresh token must have publisher access to the item. Chrome Web Store review still applies after publishing.
