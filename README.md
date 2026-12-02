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

The backend is a Java 21 / Javalin app in `backend/`. It currently connects to a user's Google Drive and uploads a test file when Add Snapshot is clicked in the frontend.

```bash
cd backend
cp .env.example .env   # first time only, then fill in the Google OAuth credentials
./gradlew run          # serves http://localhost:7070
```

Setup, testing, and teammate access steps are in `docs/google-drive-connection.md`.

## Engineering Conventions

Project conventions are documented in:

`docs/style-guide.md`
