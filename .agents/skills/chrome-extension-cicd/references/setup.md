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
2. From the backend directory, run `vercel link` and select the existing project. The workflow runs from this folder, so avoid adding the same subdirectory twice in Root Directory.
3. Add three more GitHub Actions secrets. Use `orgId` and `projectId` from the local `.vercel/project.json` for `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID`. Create `VERCEL_TOKEN` under [Vercel Account Settings → Tokens](https://vercel.com/account/tokens) with the team scope.
4. After deploying, check `https://APP_NAME.vercel.app/health`. Replace `APP_NAME` with your actual deployment hostname prefix and use your backend’s health route.

---
