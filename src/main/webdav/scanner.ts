import { scanCloudLibrary, type CloudScanProgress } from '../cloud/scanner'
import { webdavList, webdavCacheDir } from './client'
export function scanWebDavLibrary(
  libraryId: number,
  onProgress?: (progress: CloudScanProgress) => void,
  options: import('../rescan').ScanRequest = {}
) {
  return scanCloudLibrary(
    {
      libraryId,
      options,
      cloudFolderId: 'root',
      listAll: (id) => webdavList(libraryId, id, true),
      cacheDir: () => webdavCacheDir(libraryId),
      scheme: `webdav-${libraryId}`
    },
    onProgress
  )
}
