/*
Accepts a connection string shaped like gdrive://motus-demo/<folder> and turns it into a local folder name. This is the stand-in for Google Drive: that folder is read from sample-data as if it were a Drive folder.
*/

import { isValidFolderName } from './createSource.ts'
import type { SourceConfig } from './types.ts'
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
