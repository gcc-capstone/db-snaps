# Google Drive Connection

This document explains how the Motus backend connects to a user's Google Drive, how it was set up, how to run and test it, and what still has to change before it is production-ready.

## Current Status

Working locally and verified end to end against a real Google account:

- A user visits `/oauth2/google/start`, approves access on Google's consent page, and is returned to Motus.
- Motus exchanges the returned code for an access token and a refresh token.
- `/api/drive/status` reports whether Drive is connected.

Not built yet: reading or writing files in Drive, persistent token storage, per-user connections, and a frontend button. See [Known Limitations](#known-limitations) and [Path to Production](#path-to-production).

---

## How It Works

Motus uses the OAuth 2.0 **authorization code flow**. The user never gives Motus their Google password. Instead, Google asks the user to approve limited access and then gives the Motus backend tokens it can use on the user's behalf.

```text
Browser                      Motus backend                         Google
   |                               |                                  |
   |  GET /oauth2/google/start     |                                  |
   |------------------------------>|                                  |
   |                               | create random state,             |
   |                               | save it in the session           |
   |  302 redirect to Google       |                                  |
   |<------------------------------|                                  |
   |                                                                  |
   |  user signs in and approves the drive.file scope                 |
   |----------------------------------------------------------------->|
   |                                                                  |
   |  302 redirect to /oauth2/google/callback?code=...&state=...      |
   |<-----------------------------------------------------------------|
   |                               |                                  |
   |  GET /oauth2/google/callback  |                                  |
   |------------------------------>|                                  |
   |                               | check state matches the session  |
   |                               | exchange code for tokens         |
   |                               |--------------------------------->|
   |                               |   access token + refresh token   |
   |                               |<---------------------------------|
   |                               | store credential                 |
   |  "Google Drive connected."    |                                  |
   |<------------------------------|                                  |
```

- **Access token**: sent with each Drive API call. Expires after about an hour.
- **Refresh token**: long-lived. The Google client library uses it to get new access tokens automatically. This is what lets scheduled snapshots run while the user is not present.

### Key Decisions

**Scope: `drive.file`.** Motus can only see and change files it created (or files a user explicitly opens with it). It cannot read the rest of a user's Drive. Google classifies this scope as non-sensitive, which avoids the lengthy security assessment required for the full `drive` scope. Snapshots will be stored in a Motus-created folder the user can see in their own Drive.

**`access_type=offline`.** Required for Google to return a refresh token. Without it, Motus would lose access after an hour.

**CSRF protection with `state`.** `/start` generates a 32-byte random value, stores it in the user's server-side session, and sends it to Google. Google sends it back to the callback unchanged. If the value is missing or does not match, the callback rejects the request with `400`. This prevents an attacker from tricking a user's browser into completing an OAuth flow the user did not start.

**Secrets stay on the server.** The client secret is read from environment variables by the backend only. It is never sent to the browser and never committed.

---

## Code Walkthrough

```text
backend/
  build.gradle.kts          Gradle build: Java 21, Javalin, Google client libraries
  settings.gradle.kts       Gradle project name
  gradlew, gradle/          Gradle wrapper (no global Gradle install needed)
  .env.example              Required variables, committed with placeholder values
  .env                      Real local values, gitignored
  src/main/java/com/motus/
    App.java                Entry point: loads config, starts Javalin, registers routes
    drive/GoogleDriveAuth.java  OAuth flow and Drive connection endpoints
```

### `App.java`

- Loads configuration with `dotenv-java`. Values in `backend/.env` are used locally; real environment variables take precedence, which is how production will supply them.
- Fails at startup with a clear message if a required variable is missing or still set to a `PASTE_..._HERE` placeholder. This is deliberate: a misconfigured server should not start and fail later in a confusing way.
- Starts Javalin on `PORT` (default `7070`) and registers `/health` plus the Drive routes.

### `GoogleDriveAuth.java`

| Endpoint | Purpose |
|---|---|
| `GET /oauth2/google/start` | Creates and stores `state`, then redirects to Google's consent page. |
| `GET /oauth2/google/callback` | Validates `state`, handles a denied consent (`?error=...`), exchanges `code` for tokens, stores the credential. |
| `GET /api/drive/status` | Returns `{"connected": true}` or `{"connected": false}`. |

`GoogleAuthorizationCodeFlow` from Google's Java client library does the protocol work: building the consent URL, exchanging the code, storing the credential, and refreshing access tokens later.

Two temporary shortcuts are clearly marked in the code:

- `MemoryDataStoreFactory` keeps tokens in memory, so they are lost when the server restarts.
- `LOCAL_USER_ID = "local-dev-user"` stands in for a real Motus user, because Motus does not have user accounts yet.

---

## One-Time Google Cloud Setup

This was done once in the **Motus** Google Cloud project and does not need to be repeated by each developer.

1. **Enabled the Google Drive API** under APIs & Services → Library.
2. **Configured Google Auth Platform** (the OAuth consent screen):
   - App name: `Motus`
   - Audience: **External**, in **Testing** mode
3. **Added the `drive.file` scope** under Data Access. It appears in the non-sensitive scopes list.
4. **Created an OAuth client** under Clients:
   - Type: **Web application**
   - Name: `Motus local dev`
   - Authorized redirect URI: `http://localhost:7070/oauth2/google/callback`

The redirect URI must match `GOOGLE_REDIRECT_URI` in `.env` exactly, including the port and path.

---

## Adding a Teammate

These steps are manual. Nothing in the code or repository grants access.

### 1. Add them as a test user (required)

While the app is in Testing mode, **only accounts on the test user list can connect**. Anyone else is blocked at Google's consent page with an "access blocked" error.

Google Cloud → Google Auth Platform → **Audience** → Test users → **Add users** → enter their Google account email.

Testing mode allows up to 100 test users.

### 2. Give them the client credentials

Each developer needs `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in their own `backend/.env`. Never commit them and never paste them into chat, email, GitHub issues, or pull requests.

Options, from most to least isolated:

- **Their own OAuth client (recommended long term).** Grant them access to the Motus project under IAM & Admin → IAM, and they create their own Web application client with the same redirect URI. A leak then only requires deleting that one client.
- **Shared verbally or through a password manager.** Acceptable for this local development client because it is in Testing mode, limited to listed test users, and only grants `drive.file`. Type the secret directly into `.env`; a typo shows up as `invalid_client` on the consent page.

Google only shows a client secret in full when it is created. If it is lost, add a new secret to the client in the console and remove the old one.

If a secret may have been exposed, rotate it the same way and give the new one to each teammate.

---

## Running Locally

Prerequisites: JDK 21 (`sudo apt install -y openjdk-21-jdk`). Gradle does not need to be installed; the wrapper downloads it.

```bash
cd backend
cp .env.example .env     # first time only, then fill in the client ID and secret
./gradlew run
```

The server listens on `http://localhost:7070`.

---

## Testing

### Manual end-to-end test

This requires a real person to sign in, so it is not automated.

1. Start the backend with `./gradlew run`.
2. Open `http://localhost:7070/api/drive/status` and confirm `{"connected":false}`.
3. In a browser signed into a **test user** account, open `http://localhost:7070/oauth2/google/start`.
4. Google warns that the app has not been verified. This is expected in Testing mode. Choose **Continue**.
5. Approve access. The page should read `Google Drive connected. You can close this tab.`
6. Reload `/api/drive/status` and confirm `{"connected":true}`.
7. Restart the server and confirm the status returns to `false`. This is the expected result while tokens are stored in memory.

### Quick command-line checks

These do not require signing in:

```bash
curl localhost:7070/health
# ok

curl localhost:7070/api/drive/status
# {"connected":false}

curl -s -o /dev/null -D - localhost:7070/oauth2/google/start | grep -i location
# Location header points at accounts.google.com and includes
# scope=...drive.file, access_type=offline, and a state value

curl -i "localhost:7070/oauth2/google/callback?state=forged&code=x"
# 400 Invalid OAuth state
```

### Automated tests (next step)

Not written yet. The plan is to use Javalin's test tools with JUnit to start the app in-process and cover:

- `/start` redirects to Google with the correct scope, offline access, and a `state` value
- the callback rejects a missing or mismatched `state`
- the callback handles a denied consent (`?error=access_denied`)
- `/status` is `false` before connecting and `true` after

The last case requires moving the code-for-token exchange behind a small interface so a test can supply fake tokens instead of calling Google. That same seam is where database-backed token storage will plug in.

---

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Server exits with `Missing required environment variable` | `.env` is missing, or a value is still a `PASTE_..._HERE` placeholder. |
| Google shows `Error 401: invalid_client` | The client ID or secret in `.env` is wrong. Check for typos. |
| Google shows `Error 400: redirect_uri_mismatch` | `GOOGLE_REDIRECT_URI` does not exactly match the URI registered on the OAuth client. |
| Google shows `Error 403: access_denied` / access blocked | The signed-in account is not on the test user list. |
| Callback returns `Invalid OAuth state` | The server restarted between `/start` and the callback, or browser cookies are blocked. Start again from `/start`. |
| Connected, then `false` later | The server restarted (tokens are in memory), or a Testing-mode refresh token expired after about 7 days. |

---

## Known Limitations

- Tokens are stored in memory and lost on every restart.
- All connections belong to one hard-coded `local-dev-user`.
- The callback shows plain text instead of returning the user to the frontend.
- No Drive files are read or written yet.
- Refresh tokens expire after about 7 days while the app is in Testing mode.
- The OAuth `state` is stored in Javalin's in-memory session, which only works with a single backend instance.

---

## Path to Production

1. **Persist tokens.** Store each user's refresh token in a database table, encrypted at rest with a key supplied as a secret (for example `TOKEN_ENCRYPTION_KEY`). Replace `MemoryDataStoreFactory` with a database-backed `DataStoreFactory`.
2. **Tie connections to real users.** Once Motus has authentication, replace `LOCAL_USER_ID` with the signed-in user's id.
3. **Write snapshots to Drive.** Create a `Motus Snapshots` folder on first use, store its id, and upload snapshot files into it.
4. **Handle revoked access.** A scheduled snapshot that receives `invalid_grant` means the user revoked access. Mark the connection disconnected and prompt the user to reconnect.
5. **Frontend integration.** Add a Connect Google Drive button and status display. Have the callback redirect back to the frontend instead of returning text.
6. **Separate production OAuth client.** Create a second Web application client with the production HTTPS redirect URI, for example `https://<backend-domain>/oauth2/google/callback`. Google requires HTTPS for non-localhost redirect URIs.
7. **Production secrets.** Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, and `PORT` in the hosting platform's secret settings. No `.env` file is deployed. The code already prefers real environment variables.
8. **Publish the app.** Move the consent screen from Testing to In production. Because `drive.file` is non-sensitive, this requires brand verification rather than a security assessment: a homepage and privacy policy on a domain the team owns, and verification of that domain in Google Search Console.
9. **Multiple instances.** If the backend ever runs more than one instance, move OAuth `state` out of the in-memory session into shared storage or a signed cookie.

The hosting platform has not been chosen yet, so steps 6 through 8 will become more specific once it is.
