import { contextBridge, ipcRenderer } from 'electron'
import type {
  PreviewRequest,
  SourceKind,
  DriveKind,
  ConnectionState,
  CloudBrowseResult,
  CloudAccount,
  DavAccount,
  CloudStatus,
  ScanOptions,
  ScanResult,
  ScanLayout,
  CloudNotice,
  CloudSessionEvent,
  DiagnoseReport,
  PrefetchDone,
  PrefetchProgress,
  ShelfInfo,
  TagInfo,
  DatabaseBackup,
  OfflineStatus,
  WebDavConfig,
  Library,
  ReaderPrefs,
  MetadataCandidate,
  Series,
  SeriesFilter,
  ContinueItem
} from '../shared/types'

const api = {
  metadata: {
    search: (title: string): Promise<MetadataCandidate[]> =>
      ipcRenderer.invoke('metadata:search', title),
    apply: (id: number, candidate: string): Promise<void> =>
      ipcRenderer.invoke('metadata:apply', { id, candidate }),
    write: (id: number): Promise<string[]> => ipcRenderer.invoke('metadata:write', id)
  },
  webdav: {
    accounts: (): Promise<DavAccount[]> => ipcRenderer.invoke('webdav:accounts'),
    connect: (
      config: Omit<WebDavConfig, 'name'>
    ): Promise<{ id: string; browse: CloudBrowseResult }> =>
      ipcRenderer.invoke('webdav:connect', config),
    open: (id: string, folder = 'root'): Promise<CloudBrowseResult> =>
      ipcRenderer.invoke('webdav:open', id, folder),
    mount: (id: string, folder: string, name: string, layout: ScanLayout): Promise<Library> =>
      ipcRenderer.invoke('webdav:mount', id, folder, name, layout),
    add: (config: WebDavConfig): Promise<Library> => ipcRenderer.invoke('webdav:add', config),
    list: (
      id: number,
      folder = 'root'
    ): Promise<Array<{ id: string; name: string; isDir: boolean; size: number }>> =>
      ipcRenderer.invoke('webdav:list', { id, folder }),
    /** 连接（验证地址 + 列根目录），返回内容供「浏览选目录」用；配置未落库 */
    probe: (config: {
      url: string
      username: string
      password: string
    }): Promise<CloudBrowseResult> => ipcRenderer.invoke('webdav:probe', config),
    /** 挂载前按连接表单凭据逐层浏览 */
    browse: (
      config: { url: string; username: string; password: string },
      folder: string
    ): Promise<CloudBrowseResult> => ipcRenderer.invoke('webdav:browse', { config, folder }),
    /** 修改已挂载书库的连接信息（密码留空 = 保持不变） */
    update: (payload: {
      id: number
      name?: string
      url?: string
      username?: string
      password?: string
    }): Promise<Library> => ipcRenderer.invoke('webdav:update', payload)
  },
  offline: {
    status: (id: number): Promise<OfflineStatus> => ipcRenderer.invoke('cloud:offlineStatus', id),
    pin: (id: number, pinned: boolean): Promise<OfflineStatus> =>
      ipcRenderer.invoke('cloud:offlinePin', { id, pinned })
  },
  backup: {
    list: (): Promise<DatabaseBackup[]> => ipcRenderer.invoke('backup:list'),
    create: (): Promise<DatabaseBackup> => ipcRenderer.invoke('backup:create'),
    restore: (id: string): Promise<void> => ipcRenderer.invoke('backup:restore', id)
  },
  appWindow: {
    minimize: (): Promise<void> => ipcRenderer.invoke('appWindow:minimize'),
    toggleMaximize: (): Promise<boolean> => ipcRenderer.invoke('appWindow:toggleMaximize'),
    close: (): Promise<void> => ipcRenderer.invoke('appWindow:close'),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('appWindow:isMaximized'),
    /** 无边框窗口的最大化状态（WindowControls 切图标用） */
    onMaximizeChange: (cb: (maximized: boolean) => void) => {
      const listener = (_e: unknown, maximized: boolean): void => cb(maximized)
      ipcRenderer.on('window:maximized', listener)
      return (): void => {
        ipcRenderer.removeListener('window:maximized', listener)
      }
    }
  },
  libraries: {
    list: () => ipcRenderer.invoke('libraries:list'),
    add: (): Promise<Library | null> => ipcRenderer.invoke('libraries:add'),
    remove: (id: number) => ipcRenderer.invoke('libraries:remove', id),
    cancelScan: (): Promise<void> => ipcRenderer.invoke('libraries:cancelScan'),
    rescan: (id: number, options?: ScanOptions): Promise<ScanResult> =>
      ipcRenderer.invoke('libraries:rescan', id, options),
    rename: (id: number, name: string) => ipcRenderer.invoke('libraries:rename', { id, name })
  },
  series: {
    merge: (source: number, target: number): Promise<{ chapters: number }> =>
      ipcRenderer.invoke('series:merge', { source, target }),
    mergeSources: (id: number): Promise<Series[]> => ipcRenderer.invoke('series:mergeSources', id),
    unmerge: (id: number): Promise<void> => ipcRenderer.invoke('series:unmerge', id),
    list: (opts?: {
      libraryId?: number
      query?: string
      filter?: SeriesFilter
      sort?: import('../shared/types').SeriesSort
      /** 归入某虚拟书架 */
      shelfId?: number
      /** 自定义标签（关联表），多个 AND 语义 */
      tags?: string[]
      limit?: number
      offset?: number
    }) => ipcRenderer.invoke('series:list', opts ?? {}),
    get: (id: number) => ipcRenderer.invoke('series:get', id),
    remove: (id: number) => ipcRenderer.invoke('series:remove', id),
    removeMany: (ids: number[]) => ipcRenderer.invoke('series:removeMany', ids),
    updateMeta: (id: number, patch: Record<string, unknown>) =>
      ipcRenderer.invoke('series:updateMeta', { id, patch }),
    rescan: (id: number) => ipcRenderer.invoke('series:rescan', id),
    markRead: (id: number, read: boolean) => ipcRenderer.invoke('series:markRead', { id, read }),
    resetProgress: (id: number) => ipcRenderer.invoke('series:resetProgress', id)
  },
  config: {
    get: (key: string) => ipcRenderer.invoke('config:get', key),
    set: (key: string, value: unknown) => ipcRenderer.invoke('config:set', { key, value })
  },
  bookmarks: {
    toggle: (chapterId: number, page: number) =>
      ipcRenderer.invoke('bookmarks:toggle', { chapterId, page }) as Promise<boolean>,
    list: (seriesId: number) => ipcRenderer.invoke('bookmarks:list', seriesId)
  },
  shelves: {
    list: (): Promise<ShelfInfo[]> => ipcRenderer.invoke('shelves:list') as Promise<ShelfInfo[]>,
    /** 同名创建幂等：返回已有书架 */
    create: (name: string): Promise<ShelfInfo> =>
      ipcRenderer.invoke('shelves:create', name) as Promise<ShelfInfo>,
    rename: (id: number, name: string): Promise<void> =>
      ipcRenderer.invoke('shelves:rename', { id, name }) as Promise<void>,
    remove: (id: number): Promise<void> =>
      ipcRenderer.invoke('shelves:remove', id) as Promise<void>,
    /** 系列当前归入的书架 id（弹层回显） */
    forSeries: (seriesId: number): Promise<number[]> =>
      ipcRenderer.invoke('shelves:forSeries', seriesId) as Promise<number[]>,
    /** 全量替换系列的书架归属（空数组 = 全部移出） */
    setForSeries: (seriesId: number, shelfIds: number[]): Promise<void> =>
      ipcRenderer.invoke('shelves:setForSeries', { seriesId, shelfIds }) as Promise<void>
  },
  tags: {
    list: (): Promise<TagInfo[]> => ipcRenderer.invoke('tags:list') as Promise<TagInfo[]>,
    /** 系列当前的自定义标签名（弹层回显） */
    forSeries: (seriesId: number): Promise<string[]> =>
      ipcRenderer.invoke('tags:forSeries', seriesId) as Promise<string[]>,
    /** 全量替换系列的自定义标签；不存在的 name 自动创建 */
    setForSeries: (seriesId: number, names: string[]): Promise<void> =>
      ipcRenderer.invoke('tags:setForSeries', { seriesId, names }) as Promise<void>
  },
  data: {
    export: () => ipcRenderer.invoke('data:export'),
    import: () => ipcRenderer.invoke('data:import')
  },
  diagnose: {
    /** 库体检（只读诊断）：损坏章节/空章节/重复系列/孤儿缩略图；可选限定某个书库 */
    run: (libraryId?: number): Promise<DiagnoseReport> =>
      ipcRenderer.invoke('diagnose:run', libraryId) as Promise<DiagnoseReport>
  },
  home: {
    continue: (): Promise<ContinueItem[]> => ipcRenderer.invoke('home:continue'),
    recent: () => ipcRenderer.invoke('home:recent')
  },
  stats: {
    time: (chapterId: number, ms: number): Promise<void> =>
      ipcRenderer.invoke('stats:time', { chapterId, ms }),
    /** 阅读统计（热力图/指标卡）：最近 days 天的每日页数与连续天数等 */
    overview: (days?: number) =>
      ipcRenderer.invoke('stats:overview', days) as Promise<{
        totalMinutes: number
        days: Array<{ day: string; pages: number; minutes: number }>
        streak: number
        totalPages: number
        totalDays: number
        bestDay: { day: string; pages: number } | null
      }>
  },
  updater: {
    appVersion: (): Promise<string> => ipcRenderer.invoke('app:version'),
    check: (): Promise<{
      status: 'dev' | 'busy' | 'available' | 'latest' | 'error'
      current: string
      version?: string
      notes?: string
      error?: string
      channel?: 'r2' | 'github'
    }> => ipcRenderer.invoke('app:check-update'),
    download: (): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('app:download-update'),
    install: (): Promise<void> => ipcRenderer.invoke('app:install-update'),
    /** renderer 重载后恢复：是否有已下载待安装的版本 */
    state: (): Promise<{ ready: string; downloading: boolean; channel: 'r2' | 'github' | '' }> =>
      ipcRenderer.invoke('app:update-state'),
    onProgress: (cb: (percent: number) => void) => {
      const listener = (_e: unknown, percent: number): void => cb(percent)
      ipcRenderer.on('app:update-progress', listener)
      return (): void => {
        ipcRenderer.removeListener('app:update-progress', listener)
      }
    },
    onReady: (cb: (version: string) => void) => {
      const listener = (_e: unknown, version: string): void => cb(version)
      ipcRenderer.on('app:update-ready', listener)
      return (): void => {
        ipcRenderer.removeListener('app:update-ready', listener)
      }
    }
  },
  reader: {
    chapter: (chapterId: number) => ipcRenderer.invoke('reader:chapter', chapterId),
    /** 同系列前后话（末页自动进下一话 / 手动切换） */
    neighbors: (chapterId: number) =>
      ipcRenderer.invoke('reader:neighbors', chapterId) as Promise<{
        index: number
        total: number
        prev: { id: number; title: string; page_count: number; kind: string } | null
        next: { id: number; title: string; page_count: number; kind: string } | null
      } | null>,
    /** 页尺寸（双页跨页识别）：立即返回已知记录，缺的页主进程后台探测后经事件推送 */
    pageDims: (chapterId: number) =>
      ipcRenderer.invoke('reader:pageDims', chapterId) as Promise<{
        dims: Array<{ idx: number; w: number; h: number }>
        probing: boolean
      }>,
    file: (chapterId: number) => ipcRenderer.invoke('reader:file', chapterId),
    /** PDF 页数回填（渲染进程用 pdfjs 统计后写回主进程） */
    setPageCount: (chapterId: number, pageCount: number) =>
      ipcRenderer.invoke('reader:setPageCount', { chapterId, pageCount }) as Promise<boolean>,
    getPrefs: (seriesId: number) => ipcRenderer.invoke('reader:prefs:get', seriesId),
    setPrefs: (
      seriesId: number,
      prefs: ReaderPrefs & {
        mode?: 'single' | 'double' | 'webtoon'
        fit?: 'width' | 'height' | 'original'
        rtl?: boolean
        rotate?: number
        spreadOffset?: 0 | 1
        zoom?: number
      }
    ) => ipcRenderer.invoke('reader:prefs:set', { seriesId, prefs }),
    getDefaults: () => ipcRenderer.invoke('reader:defaults:get'),
    setDefaults: (prefs: ReaderPrefs): Promise<ReaderPrefs> =>
      ipcRenderer.invoke('reader:defaults:set', prefs)
  },
  progress: {
    save: (chapterId: number, page: number, completed?: boolean) =>
      ipcRenderer.invoke('progress:save', { chapterId, page, completed }),
    setCompleted: (chapterId: number, completed: boolean) =>
      ipcRenderer.invoke('progress:setCompleted', { chapterId, completed })
  },
  openFile: {
    /** 领取冷启动暂存的待打开章节 id（没有则 null）；与 events.onOpenFile 的推送互补 */
    take: (): Promise<number | null> =>
      ipcRenderer.invoke('app:takeOpenFile') as Promise<number | null>
  },
  bossKey: {
    /** 当前实际生效的老板键加速键（'' = 候选全部被占用/注册失败） */
    get: (): Promise<string> => ipcRenderer.invoke('app:bossKey') as Promise<string>,
    /** 设置主键（'' = 自动按候选顺序挑选）；返回重注册后的实际生效键 */
    set: (acc: string): Promise<string> =>
      ipcRenderer.invoke('app:bossKey:set', acc) as Promise<string>
  },
  events: {
    onLibraryChanged: (cb: () => void): (() => void) => {
      const listener = (): void => cb()
      ipcRenderer.on('library:changed', listener)
      return () => {
        ipcRenderer.removeListener('library:changed', listener)
      }
    },
    onScanProgress: (cb: (payload: unknown) => void) => {
      const listener = (_e: unknown, payload: unknown): void => cb(payload)
      ipcRenderer.on('scan:progress', listener)
      return (): void => {
        ipcRenderer.removeListener('scan:progress', listener)
      }
    },
    /** 扫描错误/告警（保证浮标能收尾，不再是静默失败） */
    onScanNotice: (cb: (payload: { level: 'error' | 'warn'; message: string }) => void) => {
      const listener = (_e: unknown, payload: { level: 'error' | 'warn'; message: string }): void =>
        cb(payload)
      ipcRenderer.on('scan:notice', listener)
      return (): void => {
        ipcRenderer.removeListener('scan:notice', listener)
      }
    },
    /** 章节页数回填（云端压缩包整包下载后主进程才知道真实页数） */
    onChapterPageCount: (cb: (payload: { chapterId: number; pageCount: number }) => void) => {
      const listener = (_e: unknown, payload: { chapterId: number; pageCount: number }): void =>
        cb(payload)
      ipcRenderer.on('chapter:pageCount', listener)
      return (): void => {
        ipcRenderer.removeListener('chapter:pageCount', listener)
      }
    },
    /** 页尺寸探测进度（双页模式跨页识别） */
    onChapterPageDims: (
      cb: (payload: {
        chapterId: number
        dims: Array<{ idx: number; w: number; h: number }>
      }) => void
    ) => {
      const listener = (
        _e: unknown,
        payload: { chapterId: number; dims: Array<{ idx: number; w: number; h: number }> }
      ): void => cb(payload)
      ipcRenderer.on('chapter:pageDims', listener)
      return (): void => {
        ipcRenderer.removeListener('chapter:pageDims', listener)
      }
    },
    /** 离线预取进度 */
    onPrefetchProgress: (cb: (payload: PrefetchProgress) => void) => {
      const listener = (_e: unknown, payload: PrefetchProgress): void => cb(payload)
      ipcRenderer.on('prefetch:progress', listener)
      return (): void => {
        ipcRenderer.removeListener('prefetch:progress', listener)
      }
    },
    onPrefetchDone: (cb: (payload: PrefetchDone) => void) => {
      const listener = (_e: unknown, payload: PrefetchDone): void => cb(payload)
      ipcRenderer.on('prefetch:done', listener)
      return (): void => {
        ipcRenderer.removeListener('prefetch:done', listener)
      }
    },
    /** 云端风控/会话失效通知（阅读器/任意页面全局提示） */
    onCloudNotice: (cb: (payload: CloudNotice) => void) => {
      const listener = (_e: unknown, payload: CloudNotice): void => cb(payload)
      ipcRenderer.on('cloud:notice', listener)
      return (): void => {
        ipcRenderer.removeListener('cloud:notice', listener)
      }
    },
    /** 显式登录/登出的会话状态变化：重连成功后全局横幅按网盘精确消退 */
    onCloudSession: (cb: (payload: CloudSessionEvent) => void) => {
      const listener = (_e: unknown, payload: CloudSessionEvent): void => cb(payload)
      ipcRenderer.on('cloud:session', listener)
      return (): void => {
        ipcRenderer.removeListener('cloud:session', listener)
      }
    },
    /** 系统文件关联：主进程解析出双击文件的章节 id 后推送 */
    onOpenFile: (cb: (payload: { chapterId: number }) => void) => {
      const listener = (_e: unknown, payload: { chapterId: number }): void => cb(payload)
      ipcRenderer.on('app:openFile', listener)
      return (): void => {
        ipcRenderer.removeListener('app:openFile', listener)
      }
    }
  },
  cloud: {
    check: (kind: SourceKind, id: string): Promise<ConnectionState> =>
      ipcRenderer.invoke('cloud:check', kind, id),
    preview: (request: PreviewRequest): Promise<{ chapterId: number; page: number }> =>
      ipcRenderer.invoke('cloud:preview', request),
    cacheClearTemporary: (): Promise<{ bytes: number }> =>
      ipcRenderer.invoke('cloud:cacheClearTemporary'),
    accounts: (): Promise<CloudAccount[]> => ipcRenderer.invoke('cloud:accounts'),
    removeSource: (kind: SourceKind, id: string): Promise<void> =>
      ipcRenderer.invoke('cloud:removeSource', kind, id),
    status: (id?: string): Promise<CloudStatus> => ipcRenderer.invoke('cloud:status', id),
    login: (username: string, password: string, id?: string): Promise<CloudStatus> =>
      ipcRenderer.invoke('cloud:login', { username, password, id }),
    qr: {
      /** 发起扫码登录：返回官方渲染的二维码图片（dataURL） */
      start: (id?: string): Promise<{ dataUrl: string }> =>
        ipcRenderer.invoke('cloud:qrStart', id) as Promise<{ dataUrl: string }>,
      /** 轮询扫码状态：waiting 未扫码 / scanned 已扫码待确认 / done 成功 / expired 过期 */
      poll: (
        id?: string
      ): Promise<{ state: 'waiting' | 'scanned' | 'done' | 'expired'; username?: string }> =>
        ipcRenderer.invoke('cloud:qrPoll', id) as Promise<{
          state: 'waiting' | 'scanned' | 'done' | 'expired'
          username?: string
        }>
    },
    logout: (id?: string): Promise<CloudStatus> => ipcRenderer.invoke('cloud:logout', id),
    capacity: (familyId?: string, id?: string) =>
      ipcRenderer.invoke('cloud:capacity', familyId, id),
    families: (id?: string) => ipcRenderer.invoke('cloud:families', id),
    cacheStats: () => ipcRenderer.invoke('cloud:cacheStats'),
    cacheConfigGet: () => ipcRenderer.invoke('cloud:cacheConfig:get'),
    cacheConfigSet: (capMb: number) => ipcRenderer.invoke('cloud:cacheConfig:set', capMb),
    cacheBySeries: () =>
      ipcRenderer.invoke('cloud:cacheBySeries') as Promise<
        Array<{ seriesId: number; title: string; bytes: number }>
      >,
    cacheClearAll: () => ipcRenderer.invoke('cloud:cacheClearAll') as Promise<{ bytes: number }>,
    cacheClearSeries: (seriesId: number) =>
      ipcRenderer.invoke('cloud:cacheClearSeries', seriesId) as Promise<{ bytes: number }>,
    prefetch: (seriesId: number) =>
      ipcRenderer.invoke('cloud:prefetch', seriesId) as Promise<{
        seriesId: number
        done: number
        total: number
      }>,
    prefetchCancel: (seriesId: number) =>
      ipcRenderer.invoke('cloud:prefetchCancel', seriesId) as Promise<boolean>,
    prefetchRunning: () => ipcRenderer.invoke('cloud:prefetchRunning') as Promise<number[]>,
    browse: (folderId?: string, familyId?: string, id?: string): Promise<CloudBrowseResult> =>
      ipcRenderer.invoke('cloud:browse', { folderId, familyId, id }),
    addLibrary: (
      folderId: string,
      familyId: string | undefined,
      name: string,
      layout?: ScanLayout,
      id?: string
    ): Promise<Library> =>
      ipcRenderer.invoke('cloud:addLibrary', { folderId, familyId, name, layout, id })
  },
  drive: {
    accounts: (kind: DriveKind): Promise<CloudAccount[]> =>
      ipcRenderer.invoke('drive:accounts', kind),
    login123: (id: string, username: string, password: string): Promise<void> =>
      ipcRenderer.invoke('drive:login123', id, username, password),
    qr: {
      start: (id: string): Promise<{ dataUrl: string }> =>
        ipcRenderer.invoke('cloud115:qrStart', id),
      poll: (
        id: string
      ): Promise<{ state: 'waiting' | 'scanned' | 'done' | 'expired'; username?: string }> =>
        ipcRenderer.invoke('cloud115:qrPoll', id)
    },
    logout: (kind: DriveKind, id: string): Promise<void> =>
      ipcRenderer.invoke('drive:logout', kind, id),
    capacity: (kind: DriveKind, id: string): Promise<{ total: number; free: number }> =>
      ipcRenderer.invoke('drive:capacity', kind, id),
    browse: (kind: DriveKind, id: string, folder?: string): Promise<CloudBrowseResult> =>
      ipcRenderer.invoke('drive:browse', kind, id, folder),
    addLibrary: (
      kind: DriveKind,
      id: string,
      folder: string,
      name: string,
      layout?: ScanLayout
    ): Promise<Library> => ipcRenderer.invoke('drive:addLibrary', kind, id, folder, name, layout)
  }
}

export type YuduApi = typeof api

// 只暴露白名单化的 yudu API：不注入 @electron-toolkit 的通用 IPC 桥，
// 否则窗口内任何来源的页面都能不限 channel/参数地直呼 ipcRenderer
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('yudu', api)
  } catch (error) {
    console.error(error)
  }
} else {
  Object.assign(globalThis, { yudu: api })
}
