# CI/CD for Chrome Extensions (Manifest V3) Using OAuth 2.0

**GitHub Actions + Google OAuth**

Push a version tag to package your extension and submit it to the Chrome Web Store. Use a manual run to upload a draft.

---

## 1) Enable the API

1. Create or select a [Google Cloud project](https://console.cloud.google.com/).
2. Open **APIs & Services → Library** and enable **Chrome Web Store API**.

---

## 2) Create an OAuth client

1. Open **Google Auth Platform → Clients → Create client**.
2. Choose **Web application** and add this authorized redirect URI.

```text
https://developers.google.com/oauthplayground
```

3. Save the client ID and secret.

---

## 3) Get the refresh token

1. Open [OAuth Playground](https://developers.google.com/oauthplayground/) → ⚙️.
2. Select **Offline**, **Consent Screen** and **Use your own OAuth credentials**.
3. Enter your client ID and secret. In Step 1, paste this scope.

```text
https://www.googleapis.com/auth/chromewebstore
```

4. Click **Authorize APIs** with your publisher account.
5. Click **Exchange authorization code for tokens** and copy the **refresh token**.

---

## 4) Configure the Chrome Web Store publisher

1. Open the [Developer Dashboard](https://chrome.google.com/webstore/devconsole).
2. Select your extension or click **New item** and upload your first ZIP.
3. Copy the **Item ID** for GitHub. Each extension has its own ID.
4. Under the publisher’s **Users & permissions**, confirm the Google account from Step 3 can manage and submit this item. The owner can use their existing access.
5. Complete **Store listing**, **Privacy practices** and **Distribution**. Check visibility, regions and whether publication after review is automatic or deferred.

### Optional service account for API v2

Skip this section for the OAuth workflow below. It uses the publisher’s refresh token.

1. In Google Cloud, open **IAM & Admin → Service Accounts → Create service account**.
2. Name it `chrome-webstore-ci`, leave project roles empty and copy its email.
3. In **Developer Dashboard → Account**, select the correct publisher and add the service account email. Google allows one per publisher, with access across that publisher’s items.
4. For a separate [service-account integration](https://developer.chrome.com/docs/webstore/service-accounts), use a supported token flow. If using a JSON key, choose **Keys → Add key → Create new key → JSON** and store it as `CWS_SERVICE_ACCOUNT_JSON` in GitHub Secrets. The included workflow cannot use this key.

---

## 5) Add GitHub secrets

Go to **Settings → Secrets and variables → Actions → New repository secret**.

- `CHROME_WEB_STORE_EXTENSION_ID` — item ID from the [Developer Dashboard](https://chrome.google.com/webstore/devconsole)
- `CHROME_WEB_STORE_CLIENT_ID`
- `CHROME_WEB_STORE_CLIENT_SECRET`
- `CHROME_WEB_STORE_REFRESH_TOKEN`

---

## 5a) Configure Vercel CI

1. Give the [Vercel GitHub App](https://github.com/apps/vercel) access to the repository.
2. For a new npm repo, install `turbo` as a dev dependency and set `packageManager` in `package.json` to match `npm --version`. Define the existing lint and test scripts in the root `turbo.json`.

```json
{
  "tasks": {
    "lint": { "tags": ["ci"], "outputs": [] },
    "test": { "tags": ["ci"], "outputs": [] }
  }
}
```

3. Run from the repository root with your Vercel team slug.

```bash
vercel login
vercel ci enable --remote origin --scope YOUR_TEAM
npx turbo run lint test
```

4. Push the configuration and check **Vercel → CI** for both tasks. The Chrome workflow runs independently. Check CI before tagging.

## 5b) Configure Vercel hosting for the APP_NAME proxy

Skip this section for extensions without a backend.

1. Open **Vercel → APP_NAME → Settings → Environment Variables → Production**. Use the variable names your backend expects, such as `APP_NAME_CLIENT_ID` and `APP_NAME_CLIENT_SECRET`.
2. From `oauth-proxy-server/`, run `vercel link` and select the existing project. The workflow runs from this folder, so avoid adding the same subdirectory twice in Root Directory.
3. Add three more GitHub Actions secrets. Use `orgId` and `projectId` from the local `.vercel/project.json` for `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID`. Create `VERCEL_TOKEN` under [Vercel Account Settings → Tokens](https://vercel.com/account/tokens) with the team scope.
4. After deploying, check `https://APP_NAME.vercel.app/health`. Replace `APP_NAME` with your actual deployment hostname prefix and use your backend’s health route.

---

## 6) Add the GitHub Actions workflow

Create `.github/workflows/deploy-chrome-web-store.yml`.

For another extension, change both `source/chrome` paths to the folder containing the release-ready `manifest.json`. If your extension needs a build, add it after checkout.

```yaml
name: Deploy Chrome extension

on:
  push:
    tags: ["v*.*.*"]
  workflow_dispatch:
    inputs:
      publish:
        description: Publish the uploaded item to the Chrome Web Store
        required: true
        default: true
        type: boolean

permissions:
  contents: read

concurrency:
  group: chrome-web-store-${{ github.ref }}
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    env:
      EXTENSION_ID: ${{ secrets.CHROME_WEB_STORE_EXTENSION_ID }}
      CLIENT_ID: ${{ secrets.CHROME_WEB_STORE_CLIENT_ID }}
      CLIENT_SECRET: ${{ secrets.CHROME_WEB_STORE_CLIENT_SECRET }}
      REFRESH_TOKEN: ${{ secrets.CHROME_WEB_STORE_REFRESH_TOKEN }}
      PUBLISH: ${{ github.event_name == 'push' || inputs.publish == true }}
    steps:
      - name: Check out source
        uses: actions/checkout@v4

      - name: Validate extension version
        shell: bash
        run: |
          set -euo pipefail
          version=$(node -p "require('./source/chrome/manifest.json').version")
          [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || {
            echo "Chrome manifest version is not valid semver: $version" >&2
            exit 1
          }
          if [[ "$GITHUB_REF_TYPE" == "tag" && "${GITHUB_REF_NAME#v}" != "$version" ]]; then
            echo "Tag $GITHUB_REF_NAME does not match Chrome manifest version $version" >&2
            exit 1
          fi
          echo "Deploying Chrome extension version $version"

      - name: Validate Web Store credentials
        shell: bash
        run: |
          set -euo pipefail
          for name in EXTENSION_ID CLIENT_ID CLIENT_SECRET REFRESH_TOKEN; do
            if [[ -z "${!name:-}" ]]; then
              echo "Missing required repository secret for $name" >&2
              exit 1
            fi
          done

      - name: Package Chrome extension
        shell: bash
        run: |
          set -euo pipefail
          mkdir -p dist
          (cd source/chrome && zip -qr "../../dist/chrome-extension.zip" . -x '*.DS_Store')
          unzip -tq dist/chrome-extension.zip

      - name: Get Google access token
        id: token
        shell: bash
        run: |
          set -euo pipefail
          response=$(curl --fail-with-body --silent --show-error \
            -X POST https://oauth2.googleapis.com/token \
            -H 'Content-Type: application/x-www-form-urlencoded' \
            --data-urlencode "client_id=$CLIENT_ID" \
            --data-urlencode "client_secret=$CLIENT_SECRET" \
            --data-urlencode "refresh_token=$REFRESH_TOKEN" \
            --data-urlencode 'grant_type=refresh_token')
          access_token=$(jq -r '.access_token // empty' <<<"$response")
          [[ -n "$access_token" ]] || { echo 'Google did not return an access token' >&2; exit 1; }
          echo "::add-mask::$access_token"
          echo "access_token=$access_token" >> "$GITHUB_OUTPUT"

      - name: Upload extension
        shell: bash
        run: |
          set -euo pipefail
          curl --fail-with-body --silent --show-error \
            -X PUT "https://www.googleapis.com/upload/chromewebstore/v1.1/items/$EXTENSION_ID" \
            -H "Authorization: Bearer ${{ steps.token.outputs.access_token }}" \
            -H 'Content-Type: application/zip' \
            --data-binary @dist/chrome-extension.zip

      - name: Publish extension
        if: env.PUBLISH == 'true'
        shell: bash
        run: |
          set -euo pipefail
          curl --fail-with-body --silent --show-error \
            -X POST "https://www.googleapis.com/chromewebstore/v1.1/items/$EXTENSION_ID/publish" \
            -H "Authorization: Bearer ${{ steps.token.outputs.access_token }}" \
            -H 'Content-Type: application/json' \
            -d '{}'
```

---

## 7) Release automatically

Increase the manifest version, merge to `main` and wait for CI to pass. Push a matching tag to submit for review. For example, for version `1.10.2` run

```bash
git switch main
git pull --ff-only origin main
git tag v1.10.2 && git push origin v1.10.2
```

---

## 8) Release manually

- **GitHub** → Actions → Deploy Chrome extension → Run workflow → main. Uncheck **publish** for a real draft upload. Leave it checked to submit.
- **Web Store** → ZIP the extension folder’s contents with `manifest.json` at the root. Open the item → Package → Upload new package → Submit for review. Skip the upload if the correct draft is already there.

---

## 9) Quick troubleshooting

- **403** — Check publisher access and add your account under **Audience → Test users** if testing.
- **invalid_grant** — Reauthorize. External apps in Testing usually get seven-day refresh tokens for this scope.
- **404** — Check the extension ID and [API endpoint](https://developer.chrome.com/docs/webstore/api).
- **Green run, no update** — Check the dashboard for a draft, pending review or rejection.

---

## 10) Quick checklist

- [ ] Publisher access, listing and distribution confirmed
- [ ] Vercel lint and tests passed if enabled
- [ ] Proxy environment and health verified if applicable

- [ ] Chrome Web Store API enabled
- [ ] OAuth client and refresh token created
- [ ] Publisher access and item ID confirmed
- [ ] Four GitHub secrets saved
- [ ] Workflow paths checked
- [ ] Draft upload verified in the dashboard
- [ ] Release submitted and review status checked
