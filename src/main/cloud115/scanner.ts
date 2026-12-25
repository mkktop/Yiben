import { waitForReader } from '../cloud/activity'
import { cloud115CacheDir, session115 } from './client'
import { panCacheDir, panSession } from '../cloud123/client'
import { scanCloudLibrary } from '../cloud/scanner'

export type { CloudScanProgress } from '../cloud/scanner'

/** 扫描 115 和 123 网盘库：目录布局识别与入库走 cloud/scanner 共用实现 */
export async function scan115Library(
  libraryId: number,
  cloudFolderId: string,
  onProgress?: (p: import('../cloud/scanner').CloudScanProgress) => void,
  options: import('../rescan').ScanRequest = {},
  sourceId = '',
  kind: '115' | '123' = '115'
): Promise<{ series: number; chapters: number; missing?: number }> {
  const beforePage = () => waitForReader(options.signal)
  return scanCloudLibrary(
    {
      libraryId,
      options,
      cloudFolderId,
      listAll: (folder) =>
        kind === '123'
          ? panSession(sourceId).list(folder, beforePage)
          : session115(sourceId).cloud115ListAll(folder, beforePage),
      cacheDir: kind === '123' ? panCacheDir : cloud115CacheDir,
      scheme: kind === '123' ? 'cloud123' : 'cloud115'
    },
    onProgress
  )
}
