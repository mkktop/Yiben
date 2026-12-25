import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { readFile } from 'fs/promises'
import {
  addLibrary,
  countByLibrary,
  saveScanLayout,
  openDb,
  setLibrarySource,
  bookmarksForSeries,
  chaptersBySeries,
  continueReading,
  createShelf,
  getChapter,
  getLibrary,
  getProgress,
  getSeries,
  libraryArtifacts,
  listLibraries,
  listSeries,
  listShelves,
  listTags,
  neighborChapters,
  readingStats,
  recentlyAdded,
  removeLibrary,
  removeShelf,
  renameLibrary,
  renameShelf,
  resetSeriesProgress,
  saveProgress,
  seriesShelfIds,
  seriesTagNames,
  setChapterCompleted,
  setLibraryCloudMeta,
  setSeriesHidden,
  setSeriesHiddenMany,
  setSeriesProgress,
  setSeriesShelves,
  setSeriesTags,
  toggleBookmark,
  updateChapterPageCount,
  updateSeriesMeta,
  rebuildFts,
  type LibraryRow,
  type SeriesListOptions,
  type SeriesMetaPatch
} from './db'
import { scanOneLocalSeries } from './scanner'
import { runDiagnose } from './diagnose'
import {
  cancelScan,
  rescanLibrary,
  runExclusiveScan,
  isScanning,
  queueRescan,
  queueProviderRescan
} from './rescan'
import { cloudSession } from './cloud189/client'
import {
  davAccounts,
  davConnection,
  forgetDavAccount,
  saveDavAccount,
  syncDavMount
} from './webdav/accounts'
import { session115 } from './cloud115/client'
import { panIds, panSession } from './cloud123/client'
import { authHeaders, verifyWebDavCollection } from './webdav/client'
import { openPreview, isPreview } from './cloud/preview'
import { checkConnection } from './cloud/connection'
import type { DriveKind, PreviewRequest, SourceKind } from '../shared/types'
import { cacheStats, clearTemporaryCache, cacheMaintenanceActive } from './cloud189/cache'
import {
  clearAllCache,
  clearLibraryCache,
  clearSeriesCache,
  seriesCacheSizes
} from './cloud189/cacheManage'
import { cancelPrefetch, prefetchRunning, startPrefetch } from './cloud189/prefetch'
import { ensureLocalChapterPath } from './cloud189/ensure'
import { ensurePageDims } from './pageDims'
import { exportData, importData } from './dataTransfer'
import { checkUpdate, downloadUpdate, installUpdate, updateState } from './updater'
import { startWatchers, stopWatchers } from './watcher'
import type { ReaderPrefs } from '../shared/types'
import { getSetting, setSetting } from './settings'
import { broadcast } from './events'
import { removeSeriesArtifacts } from './thumbnail'
import { takePendingOpenFile } from './openFile'
import { getBossKey, reapplyBossKey } from './bossKey'
import { isValidAccelerator } from './util/accelerator'
import { archiveKindOf, isImageFile, longPath, naturalCompare } from './util/paths'
import { createBackup, listBackups, scheduleRestore } from './backup'
import { offlineStatus, setOfflinePinned } from './cloud189/offline'
import {
  addWebDav,
  updateWebDav,
  webdavBrowseByCreds,
  webdavList,
  webdavMountIdentity,
  webdavProbe,
  normalizeWebDavUrl,
  resourceUrl
} from './webdav/client'
import type { ScanLayout, CloudBrowseResult, WebDavConfig } from '../shared/types'
import type { CloudEntry } from './cloud115/parsing'
import { logReadingTime } from './db'
import { searchMetadata, applyMetadata, writeComicInfo } from './metadata'
import { mergeSeries, mergeSources, unmergeSeries } from './seriesMerge'
import { normalizeReaderPrefs } from '../shared/readerPrefs'

function firstScan(lib: LibraryRow, layout?: ScanLayout): void {
  if (layout && ['auto', 'multi', 'single'].includes(layout)) saveScanLayout(lib.id, layout)
  queueRescan(lib.id)
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * 目录浏览统一出口：目录/文件分类，并对照 libraries 给目录行打「已挂载」标记，
 * 渲染层据此在浏览列表里提示，防止用户以为重复挂载能建出第二个库。
 */
function toBrowseResult(
  entries: CloudEntry[],
  isMounted: (e: CloudEntry) => boolean
): CloudBrowseResult {
  return {
    folders: entries
      .filter((e) => e.isDir)
      .sort((a, b) => naturalCompare(a.name, b.name))
      .map((e) => ({ id: e.id, name: e.name, mounted: isMounted(e) || undefined })),
    files: entries
      .filter((e) => !e.isDir)
      .sort((a, b) => naturalCompare(a.name, b.name))
      .map((e) => ({
        id: e.id,
        name: e.name,
        size: e.size,
        readable: !!archiveKindOf(e.name) || isImageFile(e.name)
      }))
  }
}

/** WebDAV 的「已挂载」判定：按连接身份（挂载地址 + 用户名的哈希）对 libraries.path */
function webdavMountedMatcher(c: { url: string; username: string }): (e: CloudEntry) => boolean {
  const base = normalizeWebDavUrl(c.url)
  return (e) =>
    listLibraries().some(
      (l) =>
        l.kind === 'webdav' &&
        l.path === `webdav://${webdavMountIdentity(resourceUrl(base, e.id), c.username)}`
    )
}

/** 显式登录成功：清除全局的会话失效横幅，并自动补扫该网盘的全部挂载 */
function afterRelogin(provider: 'cloud189' | DriveKind, id = ''): void {
  broadcast('cloud:session', { provider, loggedIn: true })
  queueProviderRescan(provider, id)
}

/** 渲染层可读写的应用配置键（白名单：settings 表里还有加密凭据等敏感键，不能开放） */
const CONFIG_KEYS = new Set([
  'readerDefaults',
  'resumeOnLaunch',
  'autoRescan',
  'autoCheckUpdate',
  'updateChannel',
  'bossKey',
  'backupEnabled',
  'backupRetention'
])

export function registerIpc(): void {
  ipcMain.handle('series:merge', async (_event, payload: { source: number; target: number }) => {
    const result = await mergeSeries(payload.source, payload.target)
    broadcast('library:changed', {})
    return result
  })
  ipcMain.handle('series:mergeSources', (_event, id: number) => mergeSources(id))
  ipcMain.handle('series:unmerge', async (_event, id: number) => {
    await unmergeSeries(id)
    broadcast('library:changed', {})
  })
  ipcMain.handle('metadata:search', (_event, title: string) => searchMetadata(title))
  ipcMain.handle('metadata:apply', (_event, payload: { id: number; candidate: string }) => {
    applyMetadata(payload.id, payload.candidate)
    broadcast('library:changed', {})
  })
  ipcMain.handle('metadata:write', (_event, id: number) => writeComicInfo(id))
  ipcMain.handle(
    'stats:time',
    (_event, payload: { chapterId: number; ms: number }) =>
      !isPreview(payload.chapterId) && logReadingTime(payload.chapterId, payload.ms)
  )
  // ---------- WebDAV / NAS ----------
  // 与天翼/115 同一交互形态：连接（验证 + 列根目录）→ 按凭据浏览 → 选定目录再挂载
  ipcMain.handle('webdav:add', async (_event, config: WebDavConfig) => {
    const lib = await addWebDav(config)
    setLibrarySource(lib.id, saveDavAccount(config))
    firstScan(lib, config.layout)
    return lib
  })
  ipcMain.handle('webdav:list', (_event, payload: { id: number; folder: string }) =>
    webdavList(payload.id, payload.folder)
  )
  ipcMain.handle('webdav:accounts', () => davAccounts())
  ipcMain.handle('webdav:connect', async (_e, data: Omit<WebDavConfig, 'name'>) => {
    const entries = await webdavProbe(data)
    const id = saveDavAccount(data)
    return { id, browse: toBrowseResult(entries, webdavMountedMatcher(data)) }
  })
  ipcMain.handle('webdav:open', async (_e, id: string, folder: string) => {
    const c = davConnection(id)
    return toBrowseResult(await webdavBrowseByCreds(c, folder), webdavMountedMatcher(c))
  })
  ipcMain.handle(
    'webdav:mount',
    async (_e, id: string, folder: string, name: string, layout: ScanLayout) => {
      const c = davConnection(id)
      const target = webdavMountIdentity(resourceUrl(c.url, folder), c.username)
      if (listLibraries().some((l) => l.path === `webdav://${target}`))
        throw new Error('该目录已导入，请在已导入资源中管理')
      const lib = await addWebDav({ ...c, rootId: folder, name })
      setLibrarySource(lib.id, id)
      setLibraryCloudMeta(lib.id, folder, null)
      firstScan(lib, layout)
      return lib
    }
  )
  ipcMain.handle(
    'webdav:probe',
    async (_event, c: { url: string; username: string; password: string }) =>
      toBrowseResult(await webdavProbe(c), webdavMountedMatcher(c))
  )
  ipcMain.handle(
    'webdav:browse',
    async (
      _event,
      payload: { config: { url: string; username: string; password: string }; folder: string }
    ) =>
      toBrowseResult(
        await webdavBrowseByCreds(payload.config, payload.folder),
        webdavMountedMatcher(payload.config)
      )
  )
  // 改连接信息不删库重建：阅读进度保留，地址/用户名变化后重扫对账
  ipcMain.handle(
    'webdav:update',
    async (
      _event,
      payload: { id: number; name?: string; url?: string; username?: string; password?: string }
    ) => {
      if (isScanning()) throw new Error('请等待扫描完成后再编辑连接')
      const oldPath = getLibrary(payload.id)?.path
      const lib = await updateWebDav(payload.id, payload)
      syncDavMount(lib.id, oldPath)
      if (oldPath !== lib.path) setLibraryCloudMeta(lib.id, 'root', null)
      broadcast('library:changed', {})
      return lib
    }
  )
  ipcMain.handle('cloud:offlineStatus', (_event, id: number) => offlineStatus(id))
  ipcMain.handle('cloud:offlinePin', (_event, payload: { id: number; pinned: boolean }) => {
    if (cacheMaintenanceActive()) throw new Error('缓存正在清理，请稍后再试')
    setOfflinePinned(payload.id, payload.pinned)
    return offlineStatus(payload.id)
  })
  ipcMain.handle('backup:list', () => listBackups())
  ipcMain.handle('backup:create', () => createBackup())
  ipcMain.handle('backup:restore', async (_event, id: string) => {
    await scheduleRestore(id)
    app.relaunch()
    app.quit()
  })
  // 无边框窗口的控制按钮（渲染层自绘，见 WindowControls）
  ipcMain.handle('appWindow:minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize())
  ipcMain.handle('appWindow:toggleMaximize', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return false
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return win.isMaximized()
  })
  ipcMain.handle('appWindow:close', (e) => BrowserWindow.fromWebContents(e.sender)?.close())
  ipcMain.handle(
    'appWindow:isMaximized',
    (e) => BrowserWindow.fromWebContents(e.sender)?.isMaximized() ?? false
  )

  // 应用内更新（electron-updater，仅打包版生效，见 updater.ts）
  ipcMain.handle('app:check-update', () => checkUpdate())
  ipcMain.handle('app:download-update', () => downloadUpdate())
  ipcMain.handle('app:install-update', () => installUpdate())
  ipcMain.handle('app:update-state', () => updateState())
  ipcMain.handle('app:version', () => app.getVersion())

  // 双击文件打开：渲染层挂载后主动领取冷启动暂存的章节（推送可能早于监听注册）
  ipcMain.handle('app:takeOpenFile', () => takePendingOpenFile())

  // 老板键：查询实际生效的热键（'' = 注册失败）；设置改动后重注册并返回新生效键。
  // 录制的组合键经结构校验（必须含 Ctrl/Alt 或 F 键），非法值直接拒绝
  ipcMain.handle('app:bossKey', () => getBossKey())
  ipcMain.handle('app:bossKey:set', (_e, value: string) => {
    if (!isValidAccelerator(value)) throw new Error(`非法的老板键：${String(value)}`)
    setSetting('bossKey', value)
    return reapplyBossKey()
  })

  ipcMain.handle('libraries:list', () =>
    listLibraries().map((lib) => ({ ...lib, series_count: countByLibrary(lib.id).series }))
  )

  ipcMain.handle('libraries:rename', (_e, payload: { id: number; name: string }) => {
    const name = payload.name.trim()
    if (!name) throw new Error('书库名称不能为空')
    renameLibrary(payload.id, name)
    return getLibrary(payload.id)
  })

  ipcMain.handle('libraries:add', async (): Promise<LibraryRow | null> => {
    const result = await dialog.showOpenDialog({
      title: '选择漫画库文件夹',
      properties: ['openDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const path = result.filePaths[0]
    const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path
    const lib = addLibrary(name, path)
    // 排队首扫：恰有扫描在跑时不静默放弃（否则新书库永远不扫，用户面对空库无提示）
    queueRescan(lib.id)
    // 新库立即纳入文件监听（此前要重启才生效）
    if (getSetting('autoRescan', true)) startWatchers()
    return lib
  })

  const removeMount = async (lib: LibraryRow): Promise<void> => {
    const artifacts = libraryArtifacts(lib.id)
    if (lib.kind !== 'local') await clearLibraryCache(lib.id)
    removeLibrary(lib.id)
    await removeSeriesArtifacts(artifacts.seriesIds, artifacts.chapterIds)
  }
  ipcMain.handle('libraries:remove', (_e, id: number) =>
    runExclusiveScan(async () => {
      const lib = getLibrary(id)
      if (!lib) return
      if (lib.kind === 'webdav') davAccounts()
      await removeMount(lib)
      if (lib.kind === 'local' && getSetting('autoRescan', true)) startWatchers()
    })
  )
  ipcMain.handle('cloud:removeSource', (_e, kind: string, id: string) =>
    runExclusiveScan(async () => {
      if (!['webdav', 'cloud189', '115', '123'].includes(kind) || typeof id !== 'string')
        throw new Error('未知账号')
      if (kind === 'webdav' && !davAccounts().some((account) => account.id === id))
        throw new Error('未知账号')
      if (kind === 'cloud189') cloudSession(id)
      if (kind === '115') session115(id)
      if (kind === '123') panSession(id)
      for (const lib of listLibraries()) {
        if (lib.kind === kind && (lib.source_id ?? '') === id) await removeMount(lib)
      }
      if (kind === 'webdav') forgetDavAccount(id)
      else if (kind === 'cloud189') await cloudSession(id).cloudLogout()
      else if (kind === '115') session115(id).cloud115Logout()
      else panSession(id).logout()
      broadcast('library:changed', {})
    })
  )

  ipcMain.handle('libraries:cancelScan', () => cancelScan())
  ipcMain.handle(
    'libraries:rescan',
    (_e, id: number, options?: import('../shared/types').ScanOptions) => rescanLibrary(id, options)
  )

  // 库体检（只读诊断）：与扫描共用互斥锁与进度浮标
  ipcMain.handle('diagnose:run', (_e, libraryId?: number) => runDiagnose(libraryId || undefined))

  // 移出书架：不删行，打 hidden 标记（扫描不复活；重扫中拒绝操作防状态错乱）
  ipcMain.handle('series:remove', (_e, id: number) => {
    if (isScanning()) throw new Error('已有扫描任务在进行中，请等扫描结束后再移出')
    if (!getSeries(id)) throw new Error(`系列不存在：${id}`)
    setSeriesHidden(id, true)
  })

  // 批量移出书架
  ipcMain.handle('series:removeMany', (_e, ids: number[]) => {
    if (isScanning()) throw new Error('已有扫描任务在进行中，请等扫描结束后再移出')
    setSeriesHiddenMany(Array.isArray(ids) ? ids.filter((n) => Number.isFinite(n)) : [])
    return true
  })

  // ---------- 虚拟书架（分组） ----------

  ipcMain.handle('shelves:list', () => listShelves())
  ipcMain.handle('shelves:create', (_e, name: string) => createShelf(name))
  ipcMain.handle('shelves:rename', (_e, payload: { id: number; name: string }) =>
    renameShelf(payload.id, payload.name)
  )
  ipcMain.handle('shelves:remove', (_e, id: number) => removeShelf(id))
  ipcMain.handle('shelves:forSeries', (_e, seriesId: number) => seriesShelfIds(seriesId))
  ipcMain.handle('shelves:setForSeries', (_e, payload: { seriesId: number; shelfIds: number[] }) =>
    setSeriesShelves(payload.seriesId, Array.isArray(payload.shelfIds) ? payload.shelfIds : [])
  )

  // ---------- 自定义标签 ----------

  ipcMain.handle('tags:list', () => listTags())
  ipcMain.handle('tags:forSeries', (_e, seriesId: number) => seriesTagNames(seriesId))
  ipcMain.handle('tags:setForSeries', (_e, payload: { seriesId: number; names: string[] }) =>
    setSeriesTags(payload.seriesId, Array.isArray(payload.names) ? payload.names : [])
  )

  ipcMain.handle('series:list', (_e, opts: SeriesListOptions) => listSeries(opts))

  ipcMain.handle('series:get', (_e, id: number) => {
    const series = getSeries(id)
    if (!series) return null
    const lib = getLibrary(series.library_id)
    return { series, chapters: chaptersBySeries(id), libraryKind: lib?.kind ?? 'local' }
  })

  // 手动编辑元数据（meta_edited=1，重扫不覆盖）
  ipcMain.handle('series:updateMeta', (_e, payload: { id: number; patch: SeriesMetaPatch }) => {
    if (!getSeries(payload.id)) throw new Error(`系列不存在：${payload.id}`)
    updateSeriesMeta(payload.id, payload.patch)
    rebuildFts()
    return getSeries(payload.id)
  })

  // 单系列重扫（仅本地库：云端没有按系列拉取的目录句柄）
  ipcMain.handle('series:rescan', async (_e, id: number) => {
    const series = getSeries(id)
    if (!series) throw new Error(`系列不存在：${id}`)
    const lib = getLibrary(series.library_id)
    if (!lib) throw new Error('所属书库不存在')
    if (lib.kind !== 'local') throw new Error('云端书库请使用书架页的「重新扫描」整库刷新')
    return runExclusiveScan(async () => {
      broadcast('scan:progress', {
        libraryId: lib.id,
        phase: 'reading',
        title: series.title,
        current: 0,
        total: 1
      })
      try {
        for (const entry of [series, ...mergeSources(id)]) {
          await scanOneLocalSeries(lib.id, {
            folder: entry.folder_path,
            isSingleFile: entry.is_single_file === 1
          })
        }
        rebuildFts()
        return { ok: true }
      } catch (err) {
        broadcast('scan:notice', { libraryId: lib.id, level: 'error', message: errText(err) })
        throw err
      } finally {
        broadcast('scan:progress', { libraryId: lib.id, phase: 'done' })
      }
    })
  })

  // 标记整系列已读/未读、重置进度、单话勾选
  ipcMain.handle('series:markRead', (_e, payload: { id: number; read: boolean }) => {
    setSeriesProgress(payload.id, payload.read)
    return true
  })
  ipcMain.handle('series:resetProgress', (_e, id: number) => {
    resetSeriesProgress(id)
    return true
  })
  ipcMain.handle(
    'progress:setCompleted',
    (_e, payload: { chapterId: number; completed: boolean }) => {
      if (!isPreview(payload.chapterId)) setChapterCompleted(payload.chapterId, payload.completed)
      return true
    }
  )

  ipcMain.handle('home:continue', () => continueReading(12))
  ipcMain.handle('home:recent', () => recentlyAdded(12))

  // 阅读统计（热力图/指标卡）；不传天数按一年算
  ipcMain.handle('stats:overview', (_e, days: number) => readingStats(days ?? 365))

  ipcMain.handle('reader:chapter', (_e, chapterId: number) => {
    const chapter = getChapter(chapterId)
    if (!chapter) return null
    const [progress] = getProgress([chapterId])
    return { chapter, preview: isPreview(chapterId), progress: progress ?? null }
  })

  // 同系列前后话（阅读器跨话导航）
  ipcMain.handle('reader:neighbors', (_e, chapterId: number) => neighborChapters(chapterId))

  // 页尺寸：现有记录立即返回；缺的页在主进程后台探测，完成后经 chapter:pageDims 广播
  ipcMain.handle('reader:pageDims', (_e, chapterId: number) => ensurePageDims(chapterId))

  // 应用配置（白名单键）：阅读默认偏好、启动恢复、自动重扫
  ipcMain.handle('config:get', (_e, key: string) => {
    if (!CONFIG_KEYS.has(key)) throw new Error(`未知配置项：${key}`)
    return getSetting(key, undefined)
  })
  ipcMain.handle('config:set', (_e, payload: { key: string; value: unknown }) => {
    if (!CONFIG_KEYS.has(payload.key)) throw new Error(`未知配置项：${payload.key}`)
    setSetting(payload.key, payload.value)
    // 自动重扫开关即时生效
    if (payload.key === 'autoRescan') {
      if (payload.value === false) stopWatchers()
      else startWatchers()
    }
    return true
  })

  ipcMain.handle(
    'reader:defaults:get',
    (): ReaderPrefs => normalizeReaderPrefs(getSetting('readerDefaults', {}))
  )
  ipcMain.handle('reader:defaults:set', (_e, prefs: ReaderPrefs): ReaderPrefs => {
    const merged = normalizeReaderPrefs({
      ...getSetting<ReaderPrefs>('readerDefaults', {}),
      ...prefs
    })
    setSetting('readerDefaults', merged)
    return merged
  })

  ipcMain.handle('bookmarks:toggle', (_e, payload: { chapterId: number; page: number }) => {
    const page = Math.floor(Number(payload?.page))
    if (!Number.isFinite(page) || page < 0) throw new Error('页码无效')
    return toggleBookmark(payload.chapterId, page)
  })
  ipcMain.handle('bookmarks:list', (_e, seriesId: number) => bookmarksForSeries(seriesId))

  // 保留整包字节 IPC 供兼容调用；PDF 阅读器使用支持取消与 Range 的文件协议。
  ipcMain.handle('reader:file', async (_e, chapterId: number) => {
    const chapter = getChapter(chapterId)
    if (!chapter) return null
    // 云端压缩包/PDF：未缓存时先整包下载
    const path = await ensureLocalChapterPath(chapterId)
    return readFile(longPath(path))
  })

  // PDF 页数由渲染进程 pdfjs 统计后回填（主进程驱动层不支持 PDF）
  ipcMain.handle(
    'reader:setPageCount',
    (_e, payload: { chapterId: number; pageCount: number }): boolean => {
      const chapter = getChapter(payload.chapterId)
      const count = Math.floor(Number(payload.pageCount))
      if (!chapter || chapter.kind !== 'pdf' || !Number.isFinite(count) || count <= 0) return false
      if (chapter.page_count === count) return false
      updateChapterPageCount(payload.chapterId, count)
      return true
    }
  )

  ipcMain.handle(
    'progress:save',
    (_e, payload: { chapterId: number; page: number; completed?: boolean }) => {
      const page = Math.floor(Number(payload?.page))
      if (!Number.isFinite(payload?.chapterId) || !Number.isFinite(page) || page < 0) {
        throw new Error('进度参数无效')
      }
      if (!isPreview(payload.chapterId))
        saveProgress(payload.chapterId, page, payload.completed ?? false)
      return true
    }
  )

  ipcMain.handle('reader:prefs:get', (_e, seriesId: number): ReaderPrefs => {
    return normalizeReaderPrefs(
      getSetting<Record<string, ReaderPrefs>>('readerPrefs', {})[String(seriesId)] ?? {}
    )
  })

  ipcMain.handle(
    'reader:prefs:set',
    (_e, payload: { seriesId: number; prefs: ReaderPrefs }): ReaderPrefs => {
      const all = getSetting<Record<string, ReaderPrefs>>('readerPrefs', {})
      const merged = normalizeReaderPrefs({ ...all[String(payload.seriesId)], ...payload.prefs })
      all[String(payload.seriesId)] = merged
      setSetting('readerPrefs', all)
      return merged
    }
  )

  // ---------- 数据导出/导入 ----------

  ipcMain.handle('data:export', () => exportData())
  ipcMain.handle('data:import', () => importData())

  // ---------- 天翼云盘 ----------

  const accountIds = (): string[] => {
    const keys = openDb()
      .prepare('SELECT key FROM settings WHERE key LIKE ? AND value <> ?')
      .all('cloud189-cred:%', 'null') as { key: string }[]
    const mounted = listLibraries()
      .filter((lib) => lib.kind === 'cloud189')
      .map((lib) => lib.source_id ?? '')
    return [
      ...new Set(['', ...mounted, ...keys.map(({ key }) => key.slice('cloud189-cred:'.length))])
    ]
  }
  ipcMain.handle('cloud:accounts', () =>
    accountIds().map((id) => ({ id, ...cloudSession(id).cloudStatus() }))
  )
  ipcMain.handle('cloud:status', (_e, id?: string) => cloudSession(id).cloudStatus())
  ipcMain.handle(
    'cloud:login',
    async (_e, payload: { username: string; password: string; id?: string }) => {
      const session = cloudSession(payload.id)
      await session.cloudLogin(payload.username, payload.password)
      afterRelogin('cloud189', payload.id)
      return session.cloudStatus()
    }
  )
  ipcMain.handle('cloud:qrStart', (_e, id?: string) => cloudSession(id).cloudQrStart())
  ipcMain.handle('cloud:qrPoll', async (_e, id?: string) => {
    const result = await cloudSession(id).cloudQrPoll()
    if (result.state === 'done') afterRelogin('cloud189', id)
    return result
  })
  ipcMain.handle('cloud:logout', async (_e, id?: string) => {
    const session = cloudSession(id)
    await session.cloudLogout()
    broadcast('cloud:session', { provider: 'cloud189', loggedIn: false })
    return session.cloudStatus()
  })
  ipcMain.handle('cloud:capacity', (_e, familyId?: string, id?: string) =>
    cloudSession(id).cloudCapacity(familyId || undefined)
  )
  ipcMain.handle('cloud:families', (_e, id?: string) => cloudSession(id).cloudFamilies())

  ipcMain.handle('cloud:cacheStats', () => cacheStats())

  ipcMain.handle('cloud:cacheConfig:get', () => getSetting<number>('cloudCacheCapMb', 20 * 1024))
  ipcMain.handle('cloud:cacheConfig:set', (_e, capMb: number) => {
    const v = Math.max(1, Math.min(200 * 1024, Math.round(Number(capMb) || 20 * 1024)))
    setSetting('cloudCacheCapMb', v)
    return v
  })
  ipcMain.handle('cloud:cacheBySeries', () => seriesCacheSizes())
  ipcMain.handle('cloud:cacheClearTemporary', async () => {
    if (prefetchRunning().length) throw new Error('请等待离线下载完成后再清理')
    return { bytes: await clearTemporaryCache() }
  })
  ipcMain.handle('cloud:cacheClearAll', async () => ({ bytes: await clearAllCache() }))
  ipcMain.handle('cloud:cacheClearSeries', async (_e, seriesId: number) => ({
    bytes: await clearSeriesCache(seriesId)
  }))

  // 整系列离线预取
  ipcMain.handle('cloud:prefetch', (_e, seriesId: number) => startPrefetch(seriesId))
  ipcMain.handle('cloud:prefetchCancel', (_e, seriesId: number) => cancelPrefetch(seriesId))
  ipcMain.handle('cloud:prefetchRunning', () => prefetchRunning())

  ipcMain.handle(
    'cloud:browse',
    async (_e, payload: { folderId?: string; familyId?: string; id?: string }) => {
      const entries = await cloudSession(payload.id).cloudListAll(
        payload.folderId ?? '-11',
        payload.familyId || undefined
      )
      // 个人云/家庭云是两套目录树，挂载判定必须带上空间归属
      const famKey = payload.familyId || null
      return toBrowseResult(entries, (e) =>
        listLibraries().some(
          (l) =>
            l.kind === 'cloud189' &&
            (l.source_id ?? '') === (payload.id ?? '') &&
            l.cloud_folder_id === e.id &&
            (l.family_id ?? null) === famKey
        )
      )
    }
  )

  ipcMain.handle(
    'cloud:addLibrary',
    async (
      _e,
      payload: {
        folderId: string
        id?: string
        familyId?: string
        name: string
        layout?: ScanLayout
      }
    ) => {
      const source = payload.id ?? ''
      if (!cloudSession(source).cloudStatus().loggedIn) throw new Error('请先登录天翼云盘')
      const existing = listLibraries().find(
        (l) =>
          l.kind === 'cloud189' &&
          (l.source_id ?? '') === source &&
          l.cloud_folder_id === payload.folderId &&
          (l.family_id ?? '') === (payload.familyId ?? '')
      )
      if (existing) throw new Error('该目录已导入，请在已导入资源中管理')
      const path = `cloud189://${source || 'default'}/${payload.familyId || 'personal'}/${payload.folderId}`
      const lib = addLibrary(payload.name, path, 'cloud189')
      setLibrarySource(lib.id, source)
      setLibraryCloudMeta(lib.id, payload.folderId, payload.familyId ?? null)
      firstScan(lib, payload.layout)
      return lib
    }
  )

  // 启动时尝试恢复云盘会话（凭据均为本机加密存储）
  for (const id of accountIds()) {
    void cloudSession(id)
      .cloudRestore()
      .then(() => {
        if (cloudSession(id).cloudStatus().loggedIn)
          broadcast('cloud:session', { provider: 'cloud189', loggedIn: true })
      })
      .catch(() => {})
  }

  ipcMain.handle('cloud:preview', (_e, request: PreviewRequest) => openPreview(request))
  ipcMain.handle('cloud:check', (_e, kind: SourceKind, id: string) =>
    checkConnection(async () => {
      if (kind === 'webdav') {
        const c = davConnection(id)
        return verifyWebDavCollection(c.url, authHeaders(c.username, c.password))
      }
      if (kind === 'cloud189') return cloudSession(id).cloudCapacity()
      if (kind === '115') return session115(id).cloud115Capacity()
      if (kind === '123') return panSession(id).capacity()
      throw new Error('未知网盘')
    })
  )

  // 旧版 115 使用空标识，沿用原有加密凭据和挂载路径。
  ipcMain.handle('drive:accounts', (_e, kind: DriveKind) => {
    if (kind !== '115' && kind !== '123') throw new Error('未知网盘')
    const prefix = 'cloud' + kind + '-cred:'
    const keys = openDb()
      .prepare('SELECT key FROM settings WHERE key LIKE ? AND value <> ?')
      .all(prefix + '%', 'null') as { key: string }[]
    const ids = new Set(kind === '115' ? [''] : panIds())
    for (const { key } of keys) {
      const id = key.slice(prefix.length)
      if (/^[a-f0-9-]{36}$/.test(id)) ids.add(id)
    }
    for (const lib of listLibraries()) if (lib.kind === kind) ids.add(lib.source_id ?? '')
    return [...ids].map((id) =>
      kind === '115' ? { id, ...session115(id).cloud115Status() } : panSession(id).status()
    )
  })
  ipcMain.handle('drive:login123', async (_e, id: string, username: string, password: string) => {
    await panSession(id).login(username.trim(), password)
    afterRelogin('123', id)
  })
  ipcMain.handle('cloud115:qrStart', (_e, id: string) => session115(id).cloud115QrStart())
  ipcMain.handle('cloud115:qrPoll', async (_e, id: string) => {
    const result = await session115(id).cloud115QrPoll()
    if (result.state === 'done') afterRelogin('115', id)
    return result
  })
  ipcMain.handle('drive:logout', (_e, kind: DriveKind, id: string) => {
    const keepOwner = listLibraries().some((l) => l.kind === kind && (l.source_id ?? '') === id)
    if (kind === '115') session115(id).cloud115Logout(keepOwner)
    else if (kind === '123') panSession(id).logout(keepOwner)
    else throw new Error('未知网盘')
    broadcast('cloud:session', { provider: kind, loggedIn: false })
  })
  ipcMain.handle('drive:capacity', (_e, kind: DriveKind, id: string) =>
    kind === '115' ? session115(id).cloud115Capacity() : panSession(id).capacity()
  )
  const mountedFolders = (kind: DriveKind, id: string) =>
    new Set(
      listLibraries()
        .filter((l) => l.kind === kind && (l.source_id ?? '') === id)
        .map((l) => l.cloud_folder_id)
    )
  ipcMain.handle('drive:browse', async (_e, kind: DriveKind, id: string, folder = '0') => {
    const entries =
      kind === '115'
        ? await session115(id).cloud115ListAll(folder)
        : await panSession(id).list(folder)
    const mounted = mountedFolders(kind, id)
    return toBrowseResult(entries, (e) => mounted.has(e.id))
  })
  ipcMain.handle(
    'drive:addLibrary',
    (_e, kind: DriveKind, id: string, folder: string, name: string, layout?: ScanLayout) => {
      if ((kind !== '115' && kind !== '123') || !/^\d+$/.test(folder))
        throw new Error('无效的网盘目录')
      const status = kind === '115' ? session115(id).cloud115Status() : panSession(id).status()
      if (!status.loggedIn) throw new Error('请先登录网盘')
      if (mountedFolders(kind, id).has(folder))
        throw new Error('该目录已导入，请在已导入资源中管理')
      const lib = addLibrary(name, 'cloud' + kind + '://' + (id || 'default') + '/' + folder, kind)
      setLibrarySource(lib.id, id)
      setLibraryCloudMeta(lib.id, folder, null)
      firstScan(lib, layout)
      return lib
    }
  )
}
