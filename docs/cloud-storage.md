# Set up cloud storage for TinyCAD Web

TinyCAD Web connects to Google Drive, Microsoft OneDrive, Dropbox, and GitHub through the ASP.NET service in the TinyCAD.net repository. The editor opens the provider’s consent page on first use. The service exchanges the authorization code with PKCE, proxies file requests, and keeps OAuth tokens in an encrypted, host-only HttpOnly cookie. The cloud integration requires no new database tables.

## Register the OAuth applications

Use separate registrations for development and production so their credentials, consent settings, and test users are independent. Register the callback for the environment served by each registration.

| Provider | Local callback | Production callback |
| --- | --- | --- |
| Google Drive | `https://localhost:5001/api/cloud-storage/google/callback` | `https://www.tinycad.net/api/cloud-storage/google/callback` |
| Microsoft OneDrive | `https://localhost:5001/api/cloud-storage/onedrive/callback` | `https://www.tinycad.net/api/cloud-storage/onedrive/callback` |
| Dropbox | `https://localhost:5001/api/cloud-storage/dropbox/callback` | `https://www.tinycad.net/api/cloud-storage/dropbox/callback` |
| GitHub App | `https://localhost:5001/api/cloud-storage/github/callback` | `https://www.tinycad.net/api/cloud-storage/github/callback` |

### Google Drive

1. Create or select a project in [Google Cloud Console](https://console.cloud.google.com/). Under **APIs & Services → Library**, find and enable **Google Drive API**.
2. In **Google Auth Platform → Branding**, set the app name, support email, and developer contact information. Under **Audience**, choose **External** for personal Google accounts. For a development project in **Testing**, add the accounts you’ll use under **Test users**. A public production registration needs the appropriate publishing status and any verification required by Google. [Google OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server)
3. Under **Data Access**, configure the Drive scopes `https://www.googleapis.com/auth/drive.file` and `https://www.googleapis.com/auth/drive.appdata`. The sign-in request also includes `openid`, `email`, and `profile` for the account identity. [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
4. Under **Clients**, create a **Web application** OAuth client. Enter the Google callback from the table under **Authorized redirect URIs**. Record the **Client ID** and **Client secret** for the API service.

The `drive.file` scope gives TinyCAD access to files it creates or that the user opens with or grants to it. For the local test, create the project folder through TinyCAD. To add a file from your computer, drop it into TinyCAD’s project explorer so TinyCAD uploads it. Uploading a file directly in Google Drive does not grant TinyCAD access to that file. Refresh tokens issued by an External project in Testing mode with these scopes expire after seven days. [Drive file access](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) · [Google refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)

#### Optional Google Drive “Open with” and “New” integration

In the Google Cloud project that serves production, open the **Google Drive API → Drive UI integration** settings. Set the **Open URL** to `https://online.tinycad.net/` and configure the supported extensions, such as `dsn` and `tclib`. To offer **New** from Drive, enable file creation and use the same editor URL as the **New URL**. Include `https://www.googleapis.com/auth/drive.install` in the registration’s scopes. TinyCAD requests it separately when a user chooses **File → Cloud connections → Enable Open with in Google Drive**. Drive’s Open and New URLs require a publicly named host, so test these menu entries on the deployed editor. The OAuth callback for the local editor still uses localhost. [Configure a Drive UI integration](https://developers.google.com/workspace/drive/api/guides/enable-sdk)

### Microsoft OneDrive

1. In the [Microsoft Entra admin center](https://entra.microsoft.com/), go to **App registrations → New registration**. Choose **Accounts in any organizational directory and personal Microsoft accounts** to support work, school, and personal OneDrive accounts. Use a test account with an active OneDrive.
2. Under **Authentication**, add a **Web** platform with the OneDrive callback from the table. Copy the **Application (client) ID** from **Overview**. [Register a Microsoft identity application](https://learn.microsoft.com/en-us/graph/auth-register-app-v2)
3. Under **API permissions → Add a permission → Microsoft Graph → Delegated permissions**, make sure `User.Read` and `Files.ReadWrite` are listed. TinyCAD also requests `offline_access` during sign-in to obtain a refresh token. For work or school accounts, tenant policy may require administrator consent. [Microsoft Graph permissions setup](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-configure-app-access-web-apis) · [Microsoft identity scopes](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc)
4. Under **Certificates & secrets → Client secrets**, create a secret. Copy the **Value** when it appears and record its expiry date. Use that value as the service’s client secret. [Microsoft client credentials](https://learn.microsoft.com/en-us/graph/auth-register-app-v2#add-credentials)

### Dropbox

1. In the [Dropbox App Console](https://www.dropbox.com/developers/apps), choose **Create app** and **Scoped access**. Choose **Full Dropbox** to let users browse existing drawings and projects throughout their Dropbox. **App folder** limits the picker to the app’s own folder. [Dropbox content access](https://docs.dropboxapi.com/dropbox-api/docs/oauth#content-access)
2. On the **Permissions** tab, select and save `account_info.read`, `files.metadata.read`, `files.metadata.write`, `files.content.read`, and `files.content.write`.
3. On the **Settings** tab, add the Dropbox callback from the table to **OAuth 2 → Redirect URIs**. Copy the **App key** as the client ID and the **App secret** as the client secret. Use the owner account for your first test. Review the app’s development user access and production status before inviting other users. [Dropbox OAuth setup](https://docs.dropboxapi.com/dropbox-api/docs/oauth)

## Configure the API service

Put the credentials in the TinyCAD.net ASP.NET service configuration. In production, set these environment variables in the service’s secret store.

| Provider | Client ID variable | Client secret variable |
| --- | --- | --- |
| Google Drive | `CloudStorage__Google__ClientId` | `CloudStorage__Google__ClientSecret` |
| Microsoft OneDrive | `CloudStorage__OneDrive__ClientId` | `CloudStorage__OneDrive__ClientSecret` |
| Dropbox | `CloudStorage__Dropbox__ClientId` | `CloudStorage__Dropbox__ClientSecret` |
| GitHub App | `CloudStorage__GitHub__ClientId` | `CloudStorage__GitHub__ClientSecret` |

For development, you can add this `CloudStorage` section to the service’s Git-ignored `appsettings.Local.json`. Keep the file local. The editor’s `.env.local` is for settings such as the API URL.

```json
{
  "CloudStorage": {
    "Google": {
      "ClientId": "development Google client ID",
      "ClientSecret": "development Google client secret"
    },
    "OneDrive": {
      "ClientId": "development Microsoft application ID",
      "ClientSecret": "development Microsoft client secret value"
    },
    "Dropbox": {
      "ClientId": "development Dropbox app key",
      "ClientSecret": "development Dropbox app secret"
    }
  }
}
```

The production editor at `https://online.tinycad.net/` calls `https://www.tinycad.net/api/cloud-storage`. Deploy the TinyCAD.net service with its OAuth settings before deploying the web editor. Set `CloudStorage__KeyRingPath` to a persistent, private ASP.NET Data Protection key directory outside the published site. Share the key directory across service instances and keep it across deployments so they can read existing sessions. The session has a 30-day maximum and can end earlier if the provider revokes access or its refresh token expires.

The service defaults to the callback origins in the table. Parcel proxies the editor’s `/api/cloud-storage/` requests to `https://localhost:5001`. OAuth providers send their callbacks directly to the service on port 5001, and both ports share the browser’s `localhost` cookies. If the local API uses a different HTTPS port, set `CloudStorage__PublicOrigin`, update the callback registrations, and set `TINYCAD_CLOUD_API_DEV` in the editor’s `.env.local` to call that API origin directly. The built-in development allowlist expects the editor at `https://localhost:1234`.

## Test locally with real accounts

### Start both servers

1. Use a checkout of TinyCADv4 and a checkout of TinyCAD.net that includes the cloud OAuth controller. Install the .NET 10 SDK and Node.js 24. Start the local MySQL server used by TinyCAD.net.
2. In `TinyCAD.net/tinycad-net-service/tinycad-net-service`, copy `appsettings.Local.example.json` to `appsettings.Local.json` if the latter does not exist. Set `ConnectionStrings.DefaultConnection` for your local TinyCAD.net database and add the development credentials as shown above. Ensure the service’s `dist` folder exists. An empty folder is enough when running only its API for this test.
3. Run these commands from that service directory. The launch profile sets the environment to Development and serves HTTPS on port 5001. [Trust the .NET development certificate](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-dev-certs)

   ```sh
   dotnet dev-certs https --trust
   dotnet run --launch-profile TinyCAD.Service
   ```

4. In another terminal, run these commands from the TinyCADv4 root. Open `https://localhost:1234` and trust Parcel’s development certificate in the test browser if prompted. Use `localhost` over HTTPS for both services so the browser can send the secure OAuth session cookies. [Parcel HTTPS setup](https://parceljs.org/features/development/#https)

   ```sh
   npm ci
   npm run start:web -- --https --port 1234
   ```

### Exercise each provider

1. Start with a fresh browser session in desktop Chrome or Edge. Open **File → Open** and choose the provider. Choose **Sign in**, grant access with the test account, and check that TinyCAD returns you to the file picker.
2. Open a writable test drawing, edit it, and save it. Reopen the drawing and confirm the change is still present. If the picker is empty, cancel it and use **Save As** on a new drawing to create the first cloud file. For Google Drive, use a drawing created under the same development registration.
3. Choose **Open project…** from **File** and select the same provider. Select or create a test project folder, create or open a drawing in it, edit it, and use **Save All**. Reopen the project and confirm the edit.
4. Reload the editor. Repeat an open action and check that it reuses the session. To test API restarts, configure a local `CloudStorage__KeyRingPath`, sign in, restart the API with the same directory, and confirm that the editor can still open the file.
5. Choose **File → Cloud connections → Disconnect** for that provider and verify the next open asks you to connect again. The TinyCAD session is cleared for all three providers. Google and Dropbox also receive a token revocation request. For OneDrive, remove the app grant separately in the Microsoft account if you need to repeat first-time consent.

### Diagnose common failures

| Symptom | What to check |
| --- | --- |
| Provider reports a redirect mismatch | Compare the callback in the table with the registered URI and the `redirect_uri` in the consent request. Use the API URL on port 5001 for local callbacks. |
| The browser reports a certificate or CORS error | Open both HTTPS URLs directly in the test browser and confirm it trusts both certificates. Check the editor URL is exactly `https://localhost:1234` and the API is running with the Development launch profile and Debug build. |
| The provider’s `session` endpoint returns `404` | Confirm the editor points at the updated API and the provider’s client ID and secret are configured in the service. A `401` before signing in is expected. |
| Consent succeeds but the picker can’t list or save files | Check that the expected scopes were saved in the provider console. Check Google’s per-file access, OneDrive’s delegated consent, and Dropbox’s content access setting. Disconnect and reconnect after changing permissions. |

## Run automated tests without provider credentials

From the TinyCAD.net service solution directory (`TinyCAD.net/tinycad-net-service`), run the OAuth service tests. They use a test server and mocked provider responses, so you can run them without a local MySQL server.

```sh
dotnet test TinyCAD.File.Service.Tests/TinyCAD.File.Service.Tests.csproj --filter FullyQualifiedName~CloudStorageTests
```

From the TinyCADv4 root, run the browser cases for the Google sign-in popup, opening a OneDrive project, and opening and saving a Dropbox drawing. They mock OAuth and file responses.

```sh
npx playwright install chromium
npm run test:layout:browser -- auto-layout.spec.mjs --grep "Google authorizes|OneDrive opens|Dropbox opens"
```

## GitHub App

Register a **GitHub App**, not an OAuth App. Grant repository **Contents: Read and write** and **Metadata: Read-only**; leave other permissions off. Webhooks and app private keys are unnecessary. Keep expiring user access tokens enabled and install the app on **Only select repositories**. The token can access only repositories shared by the app and the signed-in user. [GitHub App user-token documentation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)

Configure `CloudStorage__GitHub__ClientId` (the app client ID, not its numeric app ID), `CloudStorage__GitHub__ClientSecret` and `CloudStorage__GitHub__AppSlug` on the API service. Register the callback from the table above. The slug supplies the **Manage GitHub repository access** installation link. Never put these credentials in the editor bundle. The backend uses the existing PKCE/state flow and encrypted session cookie, refreshes expiring tokens, and rejects broad OAuth App grants.

Initialize repositories on GitHub with a README. Repository creation and deletion stay on GitHub. Folder browsing reads non-recursive Git trees; opening a file downloads its blob. No clone, archive, local Git process or background full-file checkout is used. Saves and staged snapshots are retained in browser IndexedDB, partitioned by account and project, until committed or discarded. Clearing browser storage removes unpublished work.

The existing Source Control UI stages files, reviews commits, publishes staged versions and manages branches via GitHub REST. A commit uses `base_tree` plus changed blobs and a non-forced branch update. Moved or protected branches and failed publication leave drafts intact; create a branch from the pinned revision, commit there and merge on GitHub. Resolve merge conflicts on GitHub. Generic clone/fetch/pull/push, stashes and worktrees remain local-edition features. New folders use `.gitkeep`; files are limited to 32 MiB. Symlinks, submodules and workflow editing are unsupported. See the backend `CloudStorage/README.txt` for operational details.
