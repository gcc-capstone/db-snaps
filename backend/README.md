<!--
How to run the Node snapshot server: install, start on port 8080, reset with npm run demo, and where the SQLite files are written.
-->

# Motus backend

A Node + TypeScript HTTP API that reads raw tables from a data source, stores each snapshot in SQLite, and runs read-only SQL against the stored history.

The only source type so far is a local folder of CSV files, addressed as `gdrive://motus-demo/<folder>`. A real Google Drive connection is a separate Java app in this same folder (`./gradlew run`, port 7070); see `docs/google-drive-connection.md`. The two servers run side by side.

## Requirements

- Node 24 or later (uses the built-in `node:sqlite` module and runs TypeScript directly)

## Commands

Run these from `backend/`:

```bash
npm install
npm start           # API on http://localhost:8080, keeping saved databases and snapshots
npm run demo        # same, but first deletes every saved database and snapshot (a clean slate for a walkthrough)
npm test            # node:test suite
npm run typecheck   # tsc, no output files
```

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | HTTP port |
| `DATA_DIR` | `data` | Where Motus writes its SQLite files (git-ignored). `npm run demo` removes only `motus.db` (and its side files) and the `databases/` folder inside it |
| `SOURCES_ROOT` | `sample-data` | Folder that local-folder sources must live directly inside |
| `QUERY_ROW_LIMIT` | `10000` | Most rows a query returns |
| `SCHEDULE_INTERVAL_MS` | `60000` | How often the in-process scheduler checks for due snapshots |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

Relative paths are resolved from `backend/`.

## Source folders

A source is a folder inside `SOURCES_ROOT` with a `manifest.json` and one CSV per table. Two examples ship in `sample-data/`: `students/` (students, faculty, major_changes) and `employees/` (employees, departments).

```json
{
  "tables": [
    {
      "name": "orders",
      "file": "orders.csv",
      "primaryKey": ["order_id"],
      "columns": [
        { "name": "order_id", "type": "integer" },
        { "name": "status", "type": "text" }
      ]
    }
  ]
}
```

- Column types: `integer`, `real`, `numeric`, `text`, `boolean`, `date`, `datetime`.
- `primaryKey` is one or more columns that identify a record; it is how records are matched between snapshots.
- Each CSV needs a header row. Empty fields are stored as null. Extra CSV columns are ignored.
- Table and column names must be letters, digits and underscores. Table names cannot start with `motus_` or `sqlite_`, and `snapshot_id`, `snapshot_number`, `snapshot_taken_at` and `snapshot_year` are reserved column names.

## Demo connection strings

Until Google Drive is supported, a connection string of the form `gdrive://motus-demo/<folder>` stands in for a Drive folder and maps to `SOURCES_ROOT/<folder>`:

- `gdrive://motus-demo/students`
- `gdrive://motus-demo/employees`

## Storage

- `DATA_DIR/motus.db` holds the list of tracked databases and their settings (including snapshot frequency and retention).
- `DATA_DIR/databases/<databaseId>.db` holds one database's snapshots:
  - `motus_snapshots` and `motus_snapshot_tables` hold snapshot metadata.
  - `motus_history_<table>` holds a full copy of the tracked rows of every snapshot, keyed by snapshot and primary key.
  - `<table>` is a view over the history with `snapshot_id`, `snapshot_number`, `snapshot_taken_at` and `snapshot_year` added. Queries use these views.

A snapshot reads every tracked table from the source, then writes them in one transaction. If anything fails, the snapshot is recorded as `failed` with an error message and none of its rows are kept.

Creating a database takes the first snapshot immediately (trigger `scheduled`) so queries work right away. After that, the in-process scheduler polls every `SCHEDULE_INTERVAL_MS` and takes another snapshot when `last successful snapshot + frequency` has elapsed (`daily` / `weekly` / `monthly` / `yearly`). Snapshots older than the database's retention (`3-months` … `5-years`, or `forever`) are deleted automatically after each snapshot and on each scheduler pass.

Tracking `null` copies every column of every table. Otherwise only the listed columns, plus each table's primary key, are copied. Newly tracked columns are added to the history table; earlier snapshots have null there.

## Queries

Queries must be a single `SELECT` or `WITH` statement. They run on a read-only connection to the database's snapshot file. For example, to count records per snapshot:

```sql
SELECT snapshot_number AS label, COUNT(*) AS value
FROM orders
GROUP BY snapshot_number
ORDER BY snapshot_number;
```

## API

| Method and path | Body | Result |
|---|---|---|
| `GET /api/health` | | `{ "status": "ok" }` |
| `POST /api/connection-tests` | `{ "connectionString" }` | `{ "source", "tables" }`, each table with its schema, `totalRows` and up to 10 preview `rows` |
| `GET /api/databases` | | Tracked databases |
| `POST /api/databases` | `{ "name", "connectionString" \| "source": { "type": "local-folder", "folder" }, "trackedTables"?, "frequency"?, "retention"? }` | The new database (201); also takes the first snapshot |
| `GET /api/databases/{databaseId}` | | One database |
| `PUT /api/databases/{databaseId}/settings` | `{ "frequency"?, "retention"?, "trackedTables"? }` (at least one) | The updated database |
| `PUT /api/databases/{databaseId}/tracked-tables` | `{ "trackedTables": null \| { "table": ["column", ...] } }` | The updated database |
| `GET /api/databases/{databaseId}/tables` | | Table schemas from the source, with row previews |
| `GET /api/databases/{databaseId}/snapshots` | | Snapshots, newest first, with per-table row counts and `sizeBytes` |
| `POST /api/databases/{databaseId}/snapshots` | | Takes a manual snapshot (201); check its `status` |
| `GET /api/databases/{databaseId}/snapshots/{number}/tables/{table}?limit=&offset=` | | One page of that table's rows as they were in the snapshot: `{ "table", "columns", "rows", "total", "limit", "offset" }`. `limit` is 1 to 500 (default 50) |
| `DELETE /api/databases/{databaseId}/snapshots/{number}` | | Deletes that snapshot and its rows (`{ "number", "deleted": true }`). 409 while a snapshot of the database is running. Analyses lose that point in time |
| `POST /api/databases/{databaseId}/simulate` | `{ "amount", "unit": "days" \| "weeks" \| "months" \| "years" }` | Demo only. Moves the demo clock forward and takes the scheduled snapshots that fall in between. Needs one successful snapshot first (409 otherwise). Returns `{ "amount", "unit", "created", "limited", "failure", "simulatedNow" }` |
| `DELETE /api/databases/{databaseId}/simulate` | | Demo only. Deletes the snapshots taken on the demo clock and returns to real time. Returns `{ "removed", "baselineTaken" }` |
| `POST /api/databases/{databaseId}/queries` | `{ "sql", "limit"? }` | `{ "columns", "rows", "truncated" }` |

### Demo clock

`simulate` lets a presentation see months or years of snapshots without waiting:

- Snapshots are due one frequency apart, starting from the last successful snapshot, as the real scheduler does. Each one is taken at its simulated time and marked `simulated`.
- A single jump takes at most 1,000 snapshots. If it stops there, `limited` is `true` and the clock stays at the last snapshot taken; jump again to continue. If a snapshot fails, the jump stops and `failure` holds the error.
- The source data drifts a little with each simulated snapshot (`src/sources/evolvingSource.ts`), so the history shows changes. This drift is demo-only and never touches the source folder.
- Once the clock has moved, the database's `simulatedNow` is set. The scheduler skips such databases, manual snapshots are taken at the simulated time, and retention is applied against the simulated time.
- `DELETE` removes every simulated snapshot, clears `simulatedNow`, and takes a new snapshot from the real source only if no successful one is left.

Errors return `{ "error": "message" }` with status 400 (bad input or query), 404, 409 (snapshot already running, or no snapshots yet), 413 or 422 (the source folder or its files are invalid).

## Not yet implemented

- Google Drive sources (demo `gdrive://motus-demo/<folder>` strings map to local folders today)
- Query timeouts; a slow query blocks the server until it finishes
- Authentication (the frontend reaches the API through the Vite dev proxy, so CORS is not needed in development)
