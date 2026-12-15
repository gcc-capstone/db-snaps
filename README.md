<!--
The project overview. It points to the React app, the Java Drive server, and the Node server that stores snapshot history in SQLite.
-->

# db-snaps

This repository contains the shared team capstone project for db-snaps, a full-stack application that will be developed and operated throughout the senior capstone.

## Current Status

The initial repository structure and Git/GitHub development workflow have been established.

The frontend, backend, database, deployment environments, and other production capabilities will be added incrementally during the course.

## Repository Structure

- `frontend/` — React frontend
- `backend/` — application backend
- `docs/` — engineering and project documentation
- `requirements/` — course/project requirements and progress-tracking documents

## Development Workflow

Development is performed from WSL/Linux.

Changes are developed on focused branches and merged into protected `main` through pull requests.

## Backend

`backend/` holds two servers. Run both during development. The frontend sends Google Drive calls to the Java server and snapshot storage to the Node server.

The Java 21 / Javalin app connects a user's Google Drive and uploads a test file when Add Snapshot is clicked on the sample Partner College database.

```bash
cd backend
cp .env.example .env   # first time only, then fill in the Google OAuth credentials
./gradlew run          # serves http://localhost:7070
```

Setup, testing, and teammate access steps are in `docs/google-drive-connection.md`.

The Node + TypeScript API stores snapshots of a connected source in SQLite and runs the analysis queries against that history. See `backend/README.md`.

```bash
cd backend
npm install
npm start              # serves http://localhost:8080
```

A database added with `gdrive://motus-demo/students` or `gdrive://motus-demo/employees` is stored there. The sample Partner College database stays in the browser.

## Engineering Conventions

Project conventions are documented in:

`docs/style-guide.md`
