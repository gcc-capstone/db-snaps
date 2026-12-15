/*
Deletes the catalog database and the folder of per-database snapshot files, so the next start has no saved databases. It leaves any other files in the data directory alone.
*/

import { existsSync, rmSync } from 'node:fs'
import path from 'node:path'

// Everything Motus itself writes inside its data directory: the catalog (with SQLite's side files)
// and the folder of per-database snapshot files.
const motusFiles = ['motus.db', 'motus.db-wal', 'motus.db-shm', 'motus.db-journal', 'databases']

// Deletes the catalog and every snapshot file so the next start has no databases and no snapshots.
// Only those known names are removed, so pointing DATA_DIR at a folder that holds other files cannot destroy them.
// Run it before the app opens the files. Returns the names that were removed.
export function resetData(dataDir: string): string[] {
  const removed: string[] = []
  for (const name of motusFiles) {
    const target = path.join(dataDir, name)
    if (!existsSync(target)) continue
    // A failure such as a locked file is thrown rather than hidden, so a "fresh" start never silently keeps old data.
    rmSync(target, { recursive: true })
    removed.push(name)
  }
  return removed
}
