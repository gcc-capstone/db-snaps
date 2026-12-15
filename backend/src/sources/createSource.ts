/*
Builds the reader for a local folder source and rejects folder names that could point outside the sample-data directory. Callers pass a folder name, never a full path.
*/

import path from 'node:path'
import { LocalFolderSource } from './localFolderSource.ts'
import type { DataSource, SourceConfig } from './types.ts'

// Local folder sources must be a single folder directly inside sourcesRoot, so API callers cannot read arbitrary paths.
const folderNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export function isValidFolderName(folder: string): boolean {
  return folderNamePattern.test(folder) && !folder.includes('..')
}

export function createSource(config: SourceConfig, sourcesRoot: string): DataSource {
  switch (config.type) {
    case 'local-folder':
      if (!isValidFolderName(config.folder)) throw new Error(`Invalid source folder "${config.folder}"`)
      return new LocalFolderSource(path.join(sourcesRoot, config.folder))
  }
}
