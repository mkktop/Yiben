import { waitForReader } from './activity'
import { join } from 'path'
import {
  deleteChaptersNotIn,
  getChapterMetaIfUnchanged,
  getLibrary,
  loadSnapshot,
  saveSnapshot,
  openDb,
  rebuildFts,
  replaceChapterPages,
  retireSeriesNotIn,
  seriesPathExists,
  ownsSeries,
  upsertChapter,
  upsertSeries
} from '../db'
import { archiveKindOf, isImageFile, stripArchiveExt } from '../util/paths'
import { parseChapterName } from '../scanner/parse'
import { removeSeriesArtifacts } from '../thumbnail'
import { removePageThumbs } from '../pageThumb'
import type { CloudEntry } from '../cloud115/parsing'

export interface CloudScanProgress {
  libraryId: number
  current: number
  total: number
  title: string
  phase: 'reading' | 'done'
}

/**
 * 云盘扫描的 provider 描述符：不同网盘只提供目录列举、缓存根目录与 URI scheme，
 * 目录布局识别与入库逻辑完全共用（天翼云盘与 115 的目录语义一致）。
 */
export interface CloudScanDeps {
  options?: import('../rescan').ScanRequest
  libraryId: number
  cloudFolderId: string
  /** 家庭云等第二编号空间（仅天翼）：参与缓存文件名，避免不同空间的同 id 串缓存 */
  familyId?: string
  listAll(folderId: string): Promise<CloudEntry[]>
  cacheDir(): string
  /** folder_path 的 scheme 前缀，如 cloud189 / cloud115 */
  scheme: string
}

interface ChildSnapshot {
  fingerprint: string
  scannedAt: number
  kind: 'volume' | 'wrapper' | 'series'
  chapters: CloudEntry[]
  mixed?: string[]
}

function fingerprint(e: CloudEntry): string {
  return JSON.stringify([e.id, e.name, e.size, e.mtime])
}

function readSnapshot(id: number, scope: string): Map<string, ChildSnapshot> {
  const raw = loadSnapshot(id, scope)
  try {
    return raw ? new Map(JSON.parse(raw)) : new Map()
  } catch {
    return new Map()
  }
}

const isImage = (e: CloudEntry): boolean => !e.isDir && isImageFile(e.name)
const isArchive = (e: CloudEntry): boolean => !e.isDir && !!archiveKindOf(e.name)

/** 始终重新列根目录。快照只存章节描述，散图页清单仍由数据库维护。 */
export async function scanCloudLibrary(
  deps: CloudScanDeps,
  onProgress?: (p: CloudScanProgress) => void
) {
  const { libraryId, cloudFolderId, familyId, listAll, scheme, options } = deps
  const lib = getLibrary(libraryId)
  const layout = options?.layout ?? lib?.scan_layout ?? 'auto'
  const full = options?.mode === 'full'
  const scope = JSON.stringify([1, lib?.path, scheme, cloudFolderId, familyId])
  const previous = full ? new Map<string, ChildSnapshot>() : readSnapshot(libraryId, scope)
  const next = new Map<string, ChildSnapshot>()
  const unchanged = new Set<string>()
  const progress = (current: number, total: number, title: string): void =>
    onProgress?.({ libraryId, current, total, title, phase: 'reading' })
  progress(0, 0, '正在读取云端目录')
  options?.signal?.throwIfAborted()
  await waitForReader(options?.signal)
  const root = await listAll(cloudFolderId)
  options?.signal?.throwIfAborted()
  const dirs = root.filter((e) => e.isDir)
  const archives = root.filter(isArchive)
  // 新账号与家庭空间隔离，旧挂载沿用原路径，避免重建时丢失进度。
  const prefix = lib?.source_id != null && ['cloud189', 'cloud115', 'cloud123'].includes(scheme) ? `lib${libraryId}-` : ''
  const rootPath = `${scheme}://${prefix}${cloudFolderId}`
  const cacheDir = deps.cacheDir()
  const folderPath = (e: CloudEntry): string => join(cacheDir, `f-${prefix}${e.id}`)
  const pageCount = (e: CloudEntry): number =>
    getChapterMetaIfUnchanged(folderPath(e), 0, e.mtime ?? 0) ?? 0
  const pages = new Map<string, CloudEntry[]>()
  let reused = 0

  // 所有远端请求都在写库前完成。任意目录读取失败，保留上轮快照、章节和进度。
  for (const [i, dir] of dirs.entries()) {
    progress(i, dirs.length, `分析目录：${dir.name}`)
    const old = previous.get(dir.id)
    const now = Date.now()
    if (
      old &&
      old.fingerprint === fingerprint(dir) &&
      (dir.mtime || (now >= old.scannedAt && now - old.scannedAt < 600_000)) &&
      old.chapters.every((ch) => !ch.isDir || pageCount(ch) > 0)
    ) {
      next.set(dir.id, old)
      unchanged.add(`${scheme}://${prefix}${dir.id}`)
      reused++
      continue
    }
    await waitForReader(options?.signal)
    const children = await listAll(dir.id)
    options?.signal?.throwIfAborted()
    const images = children.filter(isImage)
    const files = children.filter(isArchive)
    const subs = children.filter((e) => e.isDir)
    const chapters = [...files]
    const mixed: string[] = []
    if (images.length) {
      pages.set(dir.id, images)
      chapters.push(dir)
    }
    const direct = images.length > 0 || files.length > 0
    let wrapper = !direct && subs.length > 0 && subs.length === children.length
    // 旧版没有快照，只有已验证的整组章节能直接沿用包装层判定。
    const legacy =
      !full &&
      !old &&
      wrapper &&
      seriesPathExists(rootPath) &&
      subs.every((e) => e.mtime && pageCount(e) > 0)
    const known = new Set(
      old?.chapters.filter((ch) => ch.isDir && !old.mixed?.includes(ch.id)).map(fingerprint)
    )
    for (const [index, sub] of subs.entries()) {
      if (legacy || (sub.mtime && known.has(fingerprint(sub)) && pageCount(sub) > 0)) {
        chapters.push(sub)
        continue
      }
      if (subs.length > 2)
        progress(i, dirs.length, `${dir.name} · 检查章节 ${index + 1}/${subs.length}`)
      await waitForReader(options?.signal)
      const entries = await listAll(sub.id)
      options?.signal?.throwIfAborted()
      const pictures = entries.filter(isImage)
      if (pictures.length) {
        pages.set(sub.id, pictures)
        chapters.push(sub)
      }
      const nested = entries.filter(isArchive)
      if (pictures.length && nested.length) mixed.push(sub.id)
      chapters.push(...nested)
      if (!pictures.length && !nested.length) wrapper = false
    }
    next.set(dir.id, {
      fingerprint: fingerprint(dir),
      scannedAt: now,
      chapters,
      mixed,
      kind: direct ? 'volume' : wrapper ? 'wrapper' : 'series'
    })
  }

  const single =
    layout === 'single' ||
    (layout === 'auto' && dirs.length > 0 && dirs.every((d) => next.get(d.id)?.kind !== 'series'))
  const inputs = single
    ? [
        {
          title: lib?.name ?? '云端系列',
          path: rootPath,
          singleFile: false,
          chapters: [...archives, ...dirs.flatMap((d) => next.get(d.id)!.chapters)]
        }
      ]
    : [
        ...dirs.map((d) => ({
          title: d.name,
          path: `${scheme}://${prefix}${d.id}`,
          singleFile: false,
          chapters: next.get(d.id)!.chapters
        })),
        ...archives.map((f) => ({
          title: stripArchiveExt(f.name),
          path: `${scheme}://${prefix}${f.id}`,
          singleFile: true,
          chapters: [f]
        }))
      ]
  if (single && root.some(isImage)) {
    pages.set(cloudFolderId, root.filter(isImage))
    inputs[0].chapters.push({ id: cloudFolderId, name: inputs[0].title, isDir: true, size: 0 })
  }

  const keep: string[] = []
  const removed: number[] = []
  let chapterTotal = 0
  const retired = openDb().transaction(() => {
    for (const [index, input] of inputs.entries()) {
      progress(index, inputs.length, single ? '云端目录' : input.title)
      const { chapters } = input
      if (!chapters.length) continue
      if (
        !single &&
        unchanged.has(input.path) &&
        ownsSeries(libraryId, input.path, chapters.length)
      ) {
        keep.push(input.path)
        chapterTotal += chapters.length
        continue
      }
      chapters.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      const seriesId = upsertSeries({
        library_id: libraryId,
        title: input.title,
        author: null,
        description: null,
        status: null,
        tags: null,
        folder_path: input.path,
        is_single_file: input.singleFile ? 1 : 0
      })
      keep.push(input.path)
      const paths: string[] = []
      for (const [i, ch] of chapters.entries()) {
        if (chapters.length > 1 && (chapters.length < 100 || i % 50 === 0)) {
          progress(
            single ? i : index,
            single ? chapters.length : inputs.length,
            `${input.title}（${i + 1}/${chapters.length}）`
          )
        }
        const parsed = parseChapterName(stripArchiveExt(ch.name))
        const ext = ch.name.slice(ch.name.lastIndexOf('.'))
        const path = ch.isDir
          ? folderPath(ch)
          : join(cacheDir, `a-${prefix}${familyId ? `f${familyId}-` : ''}${ch.id}${ext}`)
        const pictures = pages.get(ch.id)
        const count = ch.isDir
          ? (pictures?.length ?? pageCount(ch))
          : (getChapterMetaIfUnchanged(path, ch.size, ch.mtime ?? 0) ?? 0)
        const chapterId = upsertChapter({
          series_id: seriesId,
          title: parsed.title,
          volume: null,
          number: parsed.number ?? parsed.volume ?? null,
          sort_index: i,
          path,
          kind: ch.isDir ? 'cfolder' : archiveKindOf(ch.name)!,
          page_count: count,
          size: ch.isDir ? 0 : ch.size,
          mtime: ch.mtime ?? 0,
          cloud_file_id: ch.isDir ? null : ch.id
        })
        if (ch.isDir && pictures) {
          replaceChapterPages(
            chapterId,
            pictures.map((p) => ({
              file_id: p.id,
              name: p.name,
              size: p.size
            }))
          )
        }
        paths.push(path)
        chapterTotal++
      }
      removed.push(...deleteChaptersNotIn(seriesId, paths))
    }
    // 空列表也可能是网盘接口异常，沿用桌面端的空库保护。
    if (!keep.length) return
    const result = retireSeriesNotIn(libraryId, keep)
    saveSnapshot(libraryId, scope, JSON.stringify([...next]))
    rebuildFts()
    return result
  })()
  if (removed.length) await removePageThumbs(removed)
  if (retired?.deletedSeries.length) {
    await removeSeriesArtifacts(retired.deletedSeries, retired.deletedChapters)
  }
  return { series: keep.length, chapters: chapterTotal, missing: retired?.missing ?? 0, reused }
}
