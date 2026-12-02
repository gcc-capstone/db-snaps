package com.motus;

import com.motus.drive.DriveSnapshotStorage;
import com.motus.drive.GoogleDriveAuth;
import io.github.cdimascio.dotenv.Dotenv;
import io.javalin.Javalin;

public class App {

    public static void main(String[] args) throws Exception {
        // Reads backend/.env when present; real environment variables take precedence.
        Dotenv env = Dotenv.configure().ignoreIfMissing().load();

        GoogleDriveAuth driveAuth = new GoogleDriveAuth(
                required(env, "GOOGLE_CLIENT_ID"),
                required(env, "GOOGLE_CLIENT_SECRET"),
                required(env, "GOOGLE_REDIRECT_URI"));

        DriveSnapshotStorage snapshotStorage = new DriveSnapshotStorage(driveAuth);

        int port = Integer.parseInt(env.get("PORT", "7070"));

        Javalin.create(config -> {
            config.routes.get("/health", ctx -> ctx.result("ok"));
            driveAuth.registerRoutes(config.routes);
            snapshotStorage.registerRoutes(config.routes);
        }).start(port);
    }

    private static String required(Dotenv env, String name) {
        String value = env.get(name);
        if (value == null || value.isBlank() || value.startsWith("PASTE_")) {
            throw new IllegalStateException("Missing required environment variable: " + name);
        }
        return value;
    }
}
