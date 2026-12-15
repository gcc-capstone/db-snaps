/*
Writes one JSON log line per event. LOG_LEVEL sets the least serious message that is still printed, and the default is info.
*/

type Level = 'debug' | 'info' | 'warn' | 'error'

const order: Level[] = ['debug', 'info', 'warn', 'error']

// One JSON object per line. LOG_LEVEL sets the lowest level written (default info).
export function log(level: Level, message: string, fields: Record<string, unknown> = {}): void {
  const minimum = (process.env.LOG_LEVEL as Level | undefined) ?? 'info'
  if (order.indexOf(level) < order.indexOf(minimum)) return
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, message, ...fields })
  if (level === 'error' || level === 'warn') console.error(line)
  else console.log(line)
}
