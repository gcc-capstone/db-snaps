import path from 'node:path'
import { createApp } from './app.ts'
import { log } from './logger.ts'

const backendDir = path.resolve(import.meta.dirname, '..')
const port = Number(process.env.PORT ?? 8080)

const app = createApp({
  dataDir: path.resolve(backendDir, process.env.DATA_DIR ?? 'data'),
  sourcesRoot: path.resolve(backendDir, process.env.SOURCES_ROOT ?? 'sample-data'),
  queryRowLimit: Number(process.env.QUERY_ROW_LIMIT ?? 10_000),
})

app.server.listen(port, () => log('info', 'server started', { port }))

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    log('info', 'server stopping', { signal })
    app.close()
  })
}
