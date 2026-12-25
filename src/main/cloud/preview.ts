import { join, extname } from 'path'
import { randomUUID } from 'crypto'
import {
  addLibrary,
  openDb,
  removeLibrary,
  setLibraryCloudMeta,
  setLibrarySource,
  setSeriesHidden,
  upsertChapter,
  upsertSeries,
  replaceChapterPages
} from '../db'
import { cloudSession, cloudCacheDir } from '../cloud189/client'
import { session115, cloud115CacheDir } from '../cloud115/client'
import { panSession, panCacheDir } from '../cloud123/client'
import { dropWebDavZip } from '../webdav/reader'
import { davConnection } from '../webdav/accounts'
import { webdavBrowseByCreds, webdavCacheDir, previewConnections } from '../webdav/client'
import { archiveKindOf, isImageFile, naturalCompare, stripArchiveExt } from '../util/paths'
import type { CloudEntry } from '../cloud115/parsing'
import type { PreviewRequest } from '../../shared/types'
import { dropRemoteZip } from '../cloud189/remoteZipManager'
import { removePageThumbs } from '../pageThumb'
import { getSetting, setSetting } from '../settings'

const previewChapters = new Set<number>()
export const isPreview = (id: number): boolean => previewChapters.has(id)

export async function openPreview(
  request: PreviewRequest
): Promise<{ chapterId: number; page: number }> {
  const { kind, sourceId, folder, familyId } = request
  let entries: CloudEntry[]
  if (kind === 'cloud189') entries = await cloudSession(sourceId).cloudListAll(folder, familyId)
  else if (kind === '115') entries = await session115(sourceId).cloud115ListAll(folder)
  else if (kind === '123') entries = await panSession(sourceId).list(folder)
  else if (kind === 'webdav') entries = await webdavBrowseByCreds(davConnection(sourceId), folder)
  else throw new Error('未知网盘')
  const chapterId = preparePreview(request, entries)
  const page = entries
    .filter((e) => !e.isDir && isImageFile(e.name))
    .sort((a, b) => naturalCompare(a.name, b.name))
    .findIndex((e) => e.id === request.file)
  return { chapterId, page: Math.max(1, page + 1) }
}

// 临时记录只用于复用现有的阅读器、邻话查询和文件协议。目录内容始终由主进程获取。
export function preparePreview(request: PreviewRequest, entries: CloudEntry[]): number {
  const { kind, sourceId, familyId, folder, file, name } = request
  const files = entries.filter((e) => !e.isDir).sort((a, b) => naturalCompare(a.name, b.name))
  const pictures = files.filter((e) => isImageFile(e.name))
  const archives = files.filter((e) => archiveKindOf(e.name))
  const selected = file ? files.find((e) => e.id === file) : undefined
  if (file && (!selected || (!isImageFile(selected.name) && !archiveKindOf(selected.name))))
    throw new Error('所选文件不可试读，请刷新目录')
  if (!archives.length && !pictures.length)
    throw new Error('当前目录没有可试读的漫画，请进入子目录')
  const root = 'preview://' + randomUUID()
  const chapters = openDb().transaction(() => {
    const lib = addLibrary(name, root, kind)
    setLibraryCloudMeta(lib.id, folder, familyId ?? null)
    setLibrarySource(lib.id, sourceId)
    const cache =
      kind === 'webdav'
        ? webdavCacheDir(lib.id)
        : kind === '115'
          ? cloud115CacheDir()
          : kind === '123'
            ? panCacheDir()
            : cloudCacheDir()
    const series = upsertSeries({
      library_id: lib.id,
      title: '试读 · ' + name,
      author: null,
      description: null,
      tags: null,
      status: null,
      folder_path: root,
      is_single_file: 0
    })
    setSeriesHidden(series, true)
    const ids: number[] = []
    const add = (entry?: CloudEntry): number => {
      const index = ids.length
      const id = upsertChapter({
        series_id: series,
        title: entry ? stripArchiveExt(entry.name) : name,
        volume: null,
        number: null,
        sort_index: index,
        path: join(cache, `preview-${lib.id}-${index}${entry ? extname(entry.name) : ''}`),
        kind: entry ? archiveKindOf(entry.name)! : 'cfolder',
        page_count: entry ? 0 : pictures.length,
        size: entry?.size ?? 0,
        mtime: entry?.mtime ?? 0,
        cloud_file_id: entry?.id ?? null
      })
      ids.push(id)
      return id
    }
    if (pictures.length)
      replaceChapterPages(
        add(),
        pictures.map((p) => ({ file_id: p.id, name: p.name, size: p.size }))
      )
    for (const item of archives) add(item)
    if (kind === 'webdav') previewConnections.set(lib.id, davConnection(sourceId))
    return ids
  })()
  for (const id of chapters) previewChapters.add(id)
  return selected && archiveKindOf(selected.name)
    ? chapters[archives.indexOf(selected) + Number(!!pictures.length)]
    : chapters[0]
}

export function discardPreviews(): void {
  const db = openDb()
  const rows = db.prepare('SELECT id FROM libraries WHERE path LIKE ?').all('preview://%') as {
    id: number
  }[]
  if (!rows.length) return
  const ids: number[] = []
  db.transaction(() => {
    const prefs = getSetting<Record<string, unknown>>('readerPrefs', {})
    for (const row of rows) {
      const chapters = db
        .prepare(
          'SELECT c.id, c.series_id FROM chapters c JOIN series s ON c.series_id=s.id WHERE s.library_id=?'
        )
        .all(row.id) as { id: number; series_id: number }[]
      for (const ch of chapters) {
        ids.push(ch.id)
        delete prefs[ch.series_id]
        dropRemoteZip(ch.id)
        dropWebDavZip(ch.id)
      }
      previewConnections.delete(row.id)
      removeLibrary(row.id)
    }
    setSetting('readerPrefs', prefs)
  })()
  previewChapters.clear()
  void removePageThumbs(ids).catch(() => {})
}
