package com.motus.drive;

import com.google.api.client.auth.oauth2.Credential;
import com.google.api.client.auth.oauth2.TokenResponse;
import com.google.api.client.googleapis.auth.oauth2.GoogleAuthorizationCodeFlow;
import com.google.api.client.http.javanet.NetHttpTransport;
import com.google.api.client.json.gson.GsonFactory;
import com.google.api.client.util.store.MemoryDataStoreFactory;
import com.google.api.services.drive.Drive;
import com.google.api.services.drive.DriveScopes;
import io.javalin.http.Context;
import java.io.IOException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.List;

/**
 * Connects a user's Google Drive to Motus with the OAuth 2.0 authorization code flow.
 *
 * Only the drive.file scope is requested, so Motus can see and change only files it creates.
 */
public class GoogleDriveAuth {

    private static final String STATE_SESSION_KEY = "googleOAuthState";

    // There are no Motus user accounts yet, so every connection belongs to one local user.
    // Replace this with the signed-in user's id once authentication exists.
    private static final String LOCAL_USER_ID = "local-dev-user";

    private final GoogleAuthorizationCodeFlow flow;
    private final String redirectUri;
    private final SecureRandom random = new SecureRandom();

    public GoogleDriveAuth(String clientId, String clientSecret, String redirectUri) throws Exception {
        this.redirectUri = redirectUri;
        this.flow = new GoogleAuthorizationCodeFlow.Builder(
                new NetHttpTransport(),
                GsonFactory.getDefaultInstance(),
                clientId,
                clientSecret,
                List.of(DriveScopes.DRIVE_FILE))
                .setAccessType("offline")
                // In-memory only: tokens are lost on restart. A database-backed store comes later.
                .setDataStoreFactory(MemoryDataStoreFactory.getDefaultInstance())
                .build();
    }

    public void registerRoutes(io.javalin.config.RoutesConfig routes) {
        routes.get("/oauth2/google/start", this::start);
        routes.get("/oauth2/google/callback", this::callback);
        routes.get("/api/drive/status", this::status);
    }

    /** Sends the browser to Google's consent page. */
    private void start(Context ctx) {
        String state = newState();
        ctx.sessionAttribute(STATE_SESSION_KEY, state);

        String url = flow.newAuthorizationUrl()
                .setRedirectUri(redirectUri)
                .setState(state)
                .build();
        ctx.redirect(url);
    }

    /** Google redirects here after the user approves or denies access. */
    private void callback(Context ctx) throws Exception {
        String expectedState = ctx.sessionAttribute(STATE_SESSION_KEY);
        ctx.sessionAttribute(STATE_SESSION_KEY, null);

        String state = ctx.queryParam("state");
        if (expectedState == null || !expectedState.equals(state)) {
            ctx.status(400).result("Invalid OAuth state. Start the connection again.");
            return;
        }

        String error = ctx.queryParam("error");
        if (error != null) {
            ctx.status(400).result("Google Drive was not connected: " + error);
            return;
        }

        String code = ctx.queryParam("code");
        if (code == null) {
            ctx.status(400).result("Missing authorization code.");
            return;
        }

        TokenResponse tokens = flow.newTokenRequest(code).setRedirectUri(redirectUri).execute();
        flow.createAndStoreCredential(tokens, LOCAL_USER_ID);

        ctx.result("Google Drive connected. You can close this tab.");
    }

    private void status(Context ctx) throws Exception {
        Credential credential = flow.loadCredential(LOCAL_USER_ID);
        ctx.contentType("application/json").result("{\"connected\":" + (credential != null) + "}");
    }

    /** Returns a Drive API client for the connected user, or null if Drive is not connected. */
    public Drive driveClient() throws IOException {
        Credential credential = flow.loadCredential(LOCAL_USER_ID);
        if (credential == null) {
            return null;
        }
        return new Drive.Builder(flow.getTransport(), flow.getJsonFactory(), credential)
                .setApplicationName("Motus")
                .build();
    }

    private String newState() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
}
