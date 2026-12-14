import { isValidFolderName } from './createSource.ts'
import type { SourceConfig } from './types.ts'

// Stand-in for Google Drive until the real integration exists: gdrive://motus-demo/<folder>
// reads the local folder <folder> inside the sources directory, as if it were a Drive folder.
export const mockDriveAccount = 'motus-demo'

export class ConnectionStringError extends Error {}

export function parseConnectionString(connectionString: string): SourceConfig {
  const match = /^gdrive:\/\/([^/]+)\/([^/]+)\/?$/i.exec(connectionString.trim())
  if (!match) {
    throw new ConnectionStringError(`Connection strings must look like gdrive://${mockDriveAccount}/<folder>`)
  }
  const [, account, folder] = match
  if (account.toLowerCase() !== mockDriveAccount) {
    throw new ConnectionStringError(`Unknown Google Drive account "${account}". Only the demo account "${mockDriveAccount}" is available.`)
  }
  if (!isValidFolderName(folder)) throw new ConnectionStringError(`Invalid folder name "${folder}"`)
  return { type: 'local-folder', folder }
}
