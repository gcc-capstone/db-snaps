/*
Starts the Node snapshot server on port 8080 and turns on the scheduler. Passing --fresh, which npm run demo does, deletes saved databases and snapshots before startup.
*/

import path from 'node:path'
import { createApp } from './app.ts'
import { log } from './logger.ts'
import { resetData } from './store/resetData.ts'

const backendDir = path.resolve(import.meta.dirname, '..')
const port = Number(process.env.PORT ?? 8080)

const scheduleIntervalMs = Number(process.env.SCHEDULE_INTERVAL_MS ?? 60_000)

const dataDir = path.resolve(backendDir, process.env.DATA_DIR ?? 'data')

// "npm run demo" starts from nothing: no databases and no snapshots, ready for a walkthrough from the first step.
if (process.argv.includes('--fresh')) {
  log('info', 'starting fresh: removing saved databases and snapshots', { data_dir: dataDir, removed: resetData(dataDir) })
}

const app = createApp({
  dataDir,
  sourcesRoot: path.resolve(backendDir, process.env.SOURCES_ROOT ?? 'sample-data'),
  queryRowLimit: Number(process.env.QUERY_ROW_LIMIT ?? 10_000),
  scheduleIntervalMs: Number.isFinite(scheduleIntervalMs) && scheduleIntervalMs > 0 ? scheduleIntervalMs : 60_000,
})

app.server.listen(port, () => log('info', 'server started', { port, schedule_interval_ms: scheduleIntervalMs }))

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    log('info', 'server stopping', { signal })
    app.close()
  })
}
