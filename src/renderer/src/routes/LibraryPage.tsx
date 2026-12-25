import { ActionMenu } from '@/components/ui/ActionMenu'
import { ScanActions } from '@/components/library/ScanActions'
import { useEffect, useState } from 'react'
import {
  FolderPlus,
  Layers,
  ArrowDownWideNarrow,
  Library as LibraryIcon,
  ListChecks,
  Trash2,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { useAsync } from '@/hooks/useAsync'
import { useDebounced } from '@/hooks/useDebounced'
import { useDataStore } from '@/stores/data'
import { CoverGrid, EmptyHint } from '@/components/library/CoverGrid'
import { errorMessage } from '@/lib/utils'
import type { Series, SeriesFilter, SeriesSort, ShelfInfo } from '@shared/types'

interface LibraryRow {
  scan_layout?: import('@shared/types').ScanLayout
  id: number
  name: string
  kind: string
  path: string
}

const filters: Array<{ key: SeriesFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'unread', label: '未读' },
  { key: 'reading', label: '在读' },
  { key: 'completed', label: '已读完' }
]

/** 阅读状态筛选的选中与常态样式 */
function chipClass(active: boolean): string {
  return active
    ? 'rounded-lg bg-primary/10 px-3.5 py-2 text-[13px] font-medium text-primary'
    : 'rounded-lg hover:bg-muted px-3.5 py-2 text-[13px] text-muted-foreground transition-colors hover:text-foreground'
}

/** 单次拉取上限；超出时明确提示，不再静默截断 */
const MAX_SERIES = 5000

function LibraryManager({ libraries, onClose }: { libraries: LibraryRow[]; onClose: () => void }) {
  const bump = useDataStore((s) => s.bump)
  const [confirmId, setConfirmId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const remove = async (lib: LibraryRow): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await window.yudu.libraries.remove(lib.id)
      setConfirmId(null)
      bump()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      title="书库管理"
      onClose={onClose}
      closeDisabled={busy}
      footer={
        <Button size="sm" variant="outline" onClick={onClose} disabled={busy}>
          完成
        </Button>
      }
    >
      <div className="max-h-80 overflow-y-auto p-3">
        {libraries.map((lib) => (
          <div key={lib.id} className="rounded-lg px-2 py-2.5 hover:bg-accent/60">
            <div className="flex items-center gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
                <LibraryIcon className="size-4 text-muted-foreground" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{lib.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {lib.kind === 'cloud189'
                    ? '天翼云盘'
                    : lib.kind === '123'
                      ? '123 云盘'
                      : lib.kind === '115'
                        ? '115 网盘'
                        : lib.kind === 'webdav'
                          ? 'WebDAV / NAS'
                          : '本地'}{' '}
                  · {lib.path}
                </p>
              </div>
              {confirmId === lib.id ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="destructive"
                    className="h-7 px-2.5 text-xs"
                    disabled={busy}
                    onClick={() => void remove(lib)}
                  >
                    确认删除
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setConfirmId(null)}
                    disabled={busy}
                  >
                    取消
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 shrink-0 px-2 text-xs text-muted-foreground hover:text-destructive"
                  onClick={() => setConfirmId(lib.id)}
                >
                  <Trash2 className="size-3.5" />
                  删除
                </Button>
              )}
            </div>
            {confirmId !== lib.id && (
              <div className="mt-2 pl-12">
                <ScanActions target={lib} disabled={busy} />
              </div>
            )}
            {confirmId === lib.id && (
              <p className="mt-1.5 pl-12 text-xs text-destructive">
                将从书架移除该库的全部漫画与阅读进度，{lib.kind !== 'local' && '云端缓存一并清理，'}
                原文件不受影响。
              </p>
            )}
          </div>
        ))}
      </div>

      {error && <p className="px-5 pb-3 text-xs text-destructive">{error}</p>}
    </Dialog>
  )
}

export function LibraryPage() {
  const version = useDataStore((s) => s.version)
  const bump = useDataStore((s) => s.bump)
  const query = useDataStore((s) => s.query)
  // 搜索防抖：每键一次 series.list IPC 会反复序列化数千条；输入框保持即时回显
  const debouncedQuery = useDebounced(query, 200)
  const sort = useDataStore((s) => s.librarySort)
  const setSort = useDataStore((s) => s.setLibrarySort)
  const filter = useDataStore((s) => s.libraryFilter)
  const setFilter = useDataStore((s) => s.setLibraryFilter)
  /** 虚拟书架筛选；null = 全部 */
  const shelfId = useDataStore((s) => s.libraryShelfId)
  const setShelfId = useDataStore((s) => s.setLibraryShelfId)
  const [managing, setManaging] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [confirmBatch, setConfirmBatch] = useState(false)
  const [batchError, setBatchError] = useState('')
  const gridKey = JSON.stringify([debouncedQuery.trim(), filter, sort, shelfId])

  const {
    data: libraries,
    error: libraryError,
    reload: retryLibraries
  } = useAsync<LibraryRow[]>(() => window.yudu.libraries.list(), [version])
  const { data: shelves } = useAsync<ShelfInfo[]>(() => window.yudu.shelves.list(), [version])
  const {
    data: result,
    error: seriesError,
    reload: retrySeries
  } = useAsync<{ key: string; items: Series[] }>(
    async () => ({
      key: gridKey,
      items: await window.yudu.series.list({
        query: debouncedQuery.trim() || undefined,
        filter,
        sort,
        shelfId: shelfId ?? undefined,
        // 多取一条用来判断是否被截断
        limit: MAX_SERIES + 1
      })
    }),
    [version, debouncedQuery, filter, sort, shelfId]
  )
  const series = result?.key === gridKey ? result.items : undefined

  useEffect(() => {
    if (shelves && shelfId !== null && !shelves.some((shelf) => shelf.id === shelfId))
      setShelfId(null)
  }, [shelves, shelfId, setShelfId])

  const truncated = (series?.length ?? 0) > MAX_SERIES
  const visible = series && truncated ? series.slice(0, MAX_SERIES) : series

  const toggleSelect = (id: number): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const exitSelectMode = (): void => {
    setSelectMode(false)
    setSelected(new Set())
    setConfirmBatch(false)
    setBatchError('')
  }

  const batchRemove = async (): Promise<void> => {
    setBatchError('')
    try {
      await window.yudu.series.removeMany([...selected])
      exitSelectMode()
      bump()
    } catch (e) {
      setBatchError(errorMessage(e))
    }
  }

  const addLibrary = async (): Promise<void> => {
    try {
      setBatchError('')
      const added = await window.yudu.libraries.add()
      if (added) bump()
    } catch (e) {
      setBatchError(errorMessage(e))
    }
    // 扫描进行中，进度事件完成后会 bump version
  }

  const hasLibraries = (libraries?.length ?? 0) > 0

  return (
    <div className="flex h-full flex-col">
      <div className="mx-auto w-full max-w-[1400px] space-y-4 p-6 lg:px-8 pb-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-serif text-2xl font-semibold">书架</h1>
          <div className="flex flex-wrap items-center gap-2.5">
            {selectMode ? (
              <>
                <span className="text-sm text-muted-foreground">已选 {selected.size} 部</span>
                {confirmBatch ? (
                  <>
                    <span className="text-xs text-muted-foreground">进度保留，重扫不恢复</span>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={selected.size === 0}
                      onClick={() => void batchRemove()}
                    >
                      <Trash2 />
                      确认移出
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmBatch(false)}>
                      取消
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    disabled={selected.size === 0}
                    onClick={() => setConfirmBatch(true)}
                  >
                    <Trash2 />
                    移出书架
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={exitSelectMode}>
                  <X />
                  退出管理
                </Button>
              </>
            ) : (
              <>
                {hasLibraries && <ScanActions compact />}
                <Button size="sm" onClick={() => void addLibrary()} title="添加本地书库">
                  <FolderPlus />
                  添加本地书库
                </Button>
                {hasLibraries && (
                  <ActionMenu label="更多书架操作">
                    <Button variant="ghost" size="sm" onClick={() => setSelectMode(true)}>
                      <ListChecks />
                      批量管理
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setManaging(true)}>
                      <LibraryIcon />
                      书库管理
                    </Button>
                    <ScanActions fullOnly />
                  </ActionMenu>
                )}
              </>
            )}
          </div>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {filters.map((f) => (
              <button
                key={f.key}
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={chipClass(filter === f.key)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            {!!shelves?.length && (
              <label className="picker">
                <Layers />
                <select
                  aria-label="选择书架"
                  value={shelfId ?? ''}
                  onChange={(e) => setShelfId(e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">全部书架</option>
                  {shelves.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="picker">
              <ArrowDownWideNarrow />
              <select
                aria-label="书架排序"
                value={sort}
                onChange={(e) => setSort(e.target.value as SeriesSort)}
              >
                <option value="title">书名顺序</option>
                <option value="read">最近阅读</option>
                <option value="recent">最近添加</option>
              </select>
            </label>
          </div>
        </div>
        {truncated ? (
          <p className="text-xs text-destructive">
            结果过多，仅显示前 {MAX_SERIES} 条，请用搜索缩小范围
          </p>
        ) : (
          query.trim() && (
            <p className="truncate text-xs text-muted-foreground">搜索“{query.trim()}”的结果</p>
          )
        )}
        {batchError && (
          <p className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {batchError}
          </p>
        )}
      </div>

      <div className="mx-auto min-h-0 w-full max-w-[1400px] flex-1 px-6 lg:px-8 pb-5">
        {libraryError || seriesError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            <span className="min-w-0 flex-1 break-words">
              书架加载失败，{libraryError || seriesError}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                retryLibraries()
                retrySeries()
              }}
            >
              重试
            </Button>
          </div>
        ) : !libraries ? (
          <CoverGrid series={undefined} loading />
        ) : !hasLibraries ? (
          <EmptyHint
            hint="把本地漫画文件夹收进来，或在左侧「网盘」添加云端目录"
            action={{ label: '添加本地书库', onClick: addLibrary }}
          >
            还没有书库
          </EmptyHint>
        ) : (
          <CoverGrid
            key={gridKey}
            memoryKey={gridKey}
            series={visible}
            loading={!series && !seriesError}
            emptyHint="没有匹配的书目，换个关键词或筛选条件试试"
            selection={selectMode ? { selected, onToggle: toggleSelect } : null}
          />
        )}
      </div>

      {managing && libraries && (
        <LibraryManager libraries={libraries} onClose={() => setManaging(false)} />
      )}
    </div>
  )
}
