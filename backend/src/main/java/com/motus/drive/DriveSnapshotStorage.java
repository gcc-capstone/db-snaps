package com.motus.drive;

import com.google.api.client.http.ByteArrayContent;
import com.google.api.services.drive.Drive;
import com.google.api.services.drive.model.File;
import com.google.api.services.drive.model.FileList;
import io.javalin.config.RoutesConfig;
import io.javalin.http.Context;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Stores snapshot files in a "Motus Snapshots" folder in the connected user's Google Drive.
 */
public class DriveSnapshotStorage {

    static final String FOLDER_NAME = "Motus Snapshots";
    static final String FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

    // A hidden label Motus puts on its folder so it can find the folder again,
    // even if the user renames it. Users never see appProperties.
    static final String ROLE_KEY = "motusRole";
    static final String ROLE_SNAPSHOTS = "snapshots";

    private final GoogleDriveAuth driveAuth;

    public DriveSnapshotStorage(GoogleDriveAuth driveAuth) {
        this.driveAuth = driveAuth;
    }

    public void registerRoutes(RoutesConfig routes) {
        routes.post("/api/drive/test-upload", this::testUpload);
    }

    /** Uploads a small JSON file to prove Motus can write to the user's Drive. */
    private void testUpload(Context ctx) throws IOException {
        Drive drive = driveAuth.driveClient();
        if (drive == null) {
            ctx.status(409).result("Google Drive is not connected. Visit /oauth2/google/start first.");
            return;
        }

        String folderId = findOrCreateSnapshotFolder(drive);

        Instant now = Instant.now();
        String content = "{\"message\":\"Motus test upload\",\"createdAt\":\"" + now + "\"}";
        File metadata = new File()
                .setName("motus-test-" + now.toString().replace(':', '-') + ".json")
                .setParents(List.of(folderId));
        File uploaded = drive.files()
                .create(metadata, new ByteArrayContent("application/json", content.getBytes(StandardCharsets.UTF_8)))
                .setFields("id, name, webViewLink")
                .execute();

        ctx.contentType("application/json").result(
                "{\"folderId\":\"" + folderId + "\","
                        + "\"fileId\":\"" + uploaded.getId() + "\","
                        + "\"name\":\"" + uploaded.getName() + "\","
                        + "\"webViewLink\":\"" + uploaded.getWebViewLink() + "\"}");
    }

    /**
     * Returns the id of the user's Motus Snapshots folder, creating it if it does not exist.
     *
     * The drive.file scope only lets Motus see files Motus created, so the search can never
     * match a folder the user made themselves. Trashed folders are skipped, so if the user
     * deletes the folder, Motus creates a new one on the next upload.
     */
    String findOrCreateSnapshotFolder(Drive drive) throws IOException {
        String query = "mimeType = '" + FOLDER_MIME_TYPE + "'"
                + " and trashed = false"
                + " and appProperties has { key='" + ROLE_KEY + "' and value='" + ROLE_SNAPSHOTS + "' }";

        FileList existing = drive.files().list()
                .setQ(query)
                .setSpaces("drive")
                .setFields("files(id)")
                .setPageSize(1)
                .execute();

        if (!existing.getFiles().isEmpty()) {
            return existing.getFiles().get(0).getId();
        }

        File folder = new File()
                .setName(FOLDER_NAME)
                .setMimeType(FOLDER_MIME_TYPE)
                .setAppProperties(Map.of(ROLE_KEY, ROLE_SNAPSHOTS));
        return drive.files().create(folder).setFields("id").execute().getId();
    }
}
