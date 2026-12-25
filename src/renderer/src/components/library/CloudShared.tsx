import { LayoutPicker, ScanActions } from './ScanActions'
import { useDataStore, useScanStore } from '@/stores/data'
import { useLocation, useNavigate } from 'react-router-dom'
import { useState } from 'react'
import {
  ArrowLeft,
  Check,
  FileArchive,
  FileImage,
  FileText,
  Folder,
  FolderPlus,
  Loader2,
  Pencil,
  RefreshCw,
  Trash2,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { cn, errorMessage } from '@/lib/utils'
import type {
  SourceKind,
  ConnectionState,
  PreviewRequest,
  CloudBrowseResult,
  ScanLayout
} from '@shared/types'

/** 挂载目录（libraries 表里的云端/WebDAV 库） */
export interface MountRow {
  source_id?: string | null
  scan_layout?: ScanLayout
  series_count?: number
  id: number
  name: string
  path: string
  kind: string
  cloud_folder_id?: string | null
  family_id?: string | null
}

export function fmtSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** 网盘类型徽章：统一小圆角 chip，按类型着色（未知类型按本地兜底） */
export const KIND_BADGE: Record<string, { label: string; cls: string }> = {
  cloud189: { label: '天翼云', cls: 'bg-primary/10 text-primary' },
  '123': { label: '123', cls: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400' },
  '115': { label: '115', cls: 'bg-sky-500/10 text-sky-600 dark:text-sky-400' },
  webdav: { label: 'WebDAV', cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
  local: { label: '本地', cls: 'bg-muted text-muted-foreground' }
}

export function KindBadge({ kind }: { kind: string }) {
  const b = KIND_BADGE[kind] ?? KIND_BADGE.local!
  return (
    <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium', b.cls)}>
      {b.label}
    </span>
  )
}

/**
 * 挂载目录列表（天翼 / 115 / WebDAV 共用）：
 * 重扫、改名、移除（内联二次确认，不用 window.confirm）；
 * onEdit 存在时额外提供「编辑连接」入口（WebDAV 改凭据不删库）。
 */
export function MountListSection({
  mounts,
  spaceLabel,
  busy,
  confirmId,
  setConfirmId,
  onRemove,
  onRename,
  onView,
  onEdit
}: {
  mounts: MountRow[] | undefined
  spaceLabel: (lib: MountRow) => string
  busy: boolean
  confirmId: number | null
  setConfirmId: (id: number | null) => void
  onRemove: (lib: MountRow) => void
  onRename?: (lib: MountRow, name: string) => Promise<void> | void
  onView?: (lib: MountRow) => void
  onEdit?: (lib: MountRow) => void
}) {
  const scanning = useScanStore((s) => s.active)
  const [renaming, setRenaming] = useState<{ id: number; value: string } | null>(null)
  const [renameBusy, setRenameBusy] = useState(false)

  const submitRename = async (lib: MountRow): Promise<void> => {
    const name = renaming?.value.trim()
    if (!renaming || !name || !onRename) return
    setRenameBusy(true)
    try {
      await onRename(lib, name)
      setRenaming(null)
    } finally {
      setRenameBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader
        title="管理已导入资源"
        action={<span className="text-xs text-muted-foreground">{mounts?.length ?? 0} 个</span>}
      />
      <CardBody>
        {(mounts ?? []).length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">
            还没有挂载目录，在下方浏览并添加
          </p>
        ) : (
          <div className="space-y-1">
            {(mounts ?? []).map((lib) => (
              <div
                key={lib.id}
                className="rounded-lg px-4 py-3 transition-colors hover:bg-accent/60"
              >
                <div className="flex items-center gap-3">
                  <Folder className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    {renaming?.id === lib.id ? (
                      <div className="flex items-center gap-1.5">
                        <Input
                          autoFocus
                          className="h-7 w-52 text-sm"
                          value={renaming.value}
                          disabled={renameBusy}
                          onChange={(e) => setRenaming({ id: lib.id, value: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void submitRename(lib)
                            if (e.key === 'Escape') setRenaming(null)
                          }}
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          className="size-7 p-0"
                          disabled={renameBusy || !renaming.value.trim()}
                          onClick={() => void submitRename(lib)}
                          title="确认改名"
                        >
                          <Check className="size-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="size-7 p-0"
                          disabled={renameBusy}
                          onClick={() => setRenaming(null)}
                          title="取消"
                        >
                          <X className="size-3.5" />
                        </Button>
                      </div>
                    ) : (
                      <>
                        <p className="flex items-center gap-2 truncate text-sm">
                          <span className="min-w-0 truncate">{lib.name}</span>
                          <KindBadge kind={lib.kind} />
                        </p>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {spaceLabel(lib)} · {lib.series_count ?? 0} 部漫画
                        </p>
                      </>
                    )}
                  </div>
                  {confirmId === lib.id ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="destructive"
                        className="h-7 px-2.5 text-xs"
                        disabled={scanning || busy}
                        onClick={() => onRemove(lib)}
                      >
                        确认移除
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setConfirmId(null)}
                        disabled={scanning || busy}
                      >
                        取消
                      </Button>
                    </div>
                  ) : (
                    <div className="flex shrink-0 items-center gap-1">
                      {onView && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => onView(lib)}
                        >
                          在网盘中查看
                        </Button>
                      )}
                      {onRename && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="size-7 p-0 text-muted-foreground"
                          disabled={scanning || busy || renameBusy}
                          onClick={() => setRenaming({ id: lib.id, value: lib.name })}
                          title="改名"
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                      )}
                      {onEdit && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-muted-foreground"
                          disabled={scanning || busy || renameBusy}
                          onClick={() => onEdit(lib)}
                          title="编辑连接信息"
                        >
                          编辑
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                        disabled={scanning || busy}
                        onClick={() => setConfirmId(lib.id)}
                      >
                        <Trash2 className="size-3.5" />
                        移除
                      </Button>
                    </div>
                  )}
                </div>
                {confirmId !== lib.id && (
                  <div className="mt-1 pl-7">
                    <ScanActions target={lib} disabled={busy} />
                  </div>
                )}
                {confirmId === lib.id && (
                  <p className="mt-1.5 pl-7 text-xs text-destructive">
                    将从书架移除该目录的全部漫画与阅读进度，云端缓存一并清理，账号和云端原文件不受影响。
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  )
}

/**
 * 目录浏览（天翼 / 115 / WebDAV 共用）：
 * 已挂载的目录行带标记（主进程 browse 出口对照 libraries 计算好）；
 * 挂载动作先弹出名称输入（预填目录名），确认后才落库。
 */
export function BrowseSection({
  source,
  stack,
  browse,
  browsing,
  error,
  onReload,
  onUp,
  onRoot,
  onCrumb,
  onEnter,
  addLabel,
  defaultName,
  onAdd,
  mounted,
  importFolder,
  addBusy
}: {
  source: Omit<PreviewRequest, 'name' | 'file'>
  stack: Array<{ id: string; name: string }>
  browse: CloudBrowseResult | null
  browsing: boolean
  error: string
  onReload: () => void
  onUp: () => void
  onRoot: () => void
  onCrumb: (s: { id: string; name: string }, i: number) => void
  onEnter: (f: { id: string; name: string }) => void
  addLabel: string
  /** 挂载名称输入的预填值（当前目录名） */
  defaultName: string
  onAdd: (name: string, layout: ScanLayout) => void
  mounted: boolean
  importFolder: (id: string, name: string, layout: ScanLayout) => Promise<unknown>
  addBusy: boolean
}) {
  const [layout, setLayout] = useState<ScanLayout>('multi')
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState(defaultName)
  const bump = useDataStore((state) => state.bump)
  const [selected, setSelected] = useState<string[]>([])
  const [importing, setImporting] = useState(false)
  const [report, setReport] = useState('')
  const navigate = useNavigate()
  const location = useLocation()
  const [limit, setLimit] = useState(50)
  const [opening, setOpening] = useState(false)
  async function preview(file?: string) {
    setOpening(true)
    setReport('')
    try {
      const { chapterId, page } = await window.yudu.cloud.preview({
        ...source,
        name: defaultName,
        file
      })
      if (window.history.state?.key !== location.key && location.key !== 'default') return
      returnFolder = { ...source, stack, key: location.key }
      navigate('/reader/' + chapterId + '?p=' + page)
    } catch (e) {
      setReport(errorMessage(e))
    } finally {
      setOpening(false)
    }
  }
  const [previous, setPrevious] = useState(browse)
  if (previous !== browse) {
    setPrevious(browse)
    setLimit(50)
    setName(defaultName)
    setNaming(false)
    setSelected([])
  }
  const pending = (browse?.folders ?? []).filter((folder) => !folder.mounted)
  const batchImport = async (): Promise<void> => {
    setImporting(true)
    const failed: string[] = []
    let count = 0
    for (const folder of pending.filter((f) => selected.includes(f.id))) {
      try {
        await importFolder(folder.id, folder.name, layout)
        count++
      } catch (err) {
        failed.push(`${folder.name}：${errorMessage(err)}`)
      }
    }
    setReport(
      `已导入 ${count} 个文件夹` +
        (failed.length
          ? `，失败 ${failed.length} 个。${failed.slice(0, 3).join('、')}`
          : '，已安排扫描。')
    )
    setImporting(false)
    bump()
    onReload()
  }

  return (
    <Card>
      <CardHeader
        title="浏览目录"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              title={addLabel}
              disabled={
                mounted ||
                naming ||
                !!selected.length ||
                importing ||
                addBusy ||
                browsing ||
                !browse
              }
              onClick={() => setNaming(true)}
            >
              <FolderPlus />
              {mounted ? '已导入' : '导入书架'}
            </Button>

            {browse?.files.some((f) => f.readable) && (
              <Button
                size="sm"
                disabled={opening || browsing || importing}
                onClick={() => void preview()}
              >
                {opening ? '打开中…' : '试读本目录'}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              onClick={onReload}
              title="刷新"
              disabled={browsing}
            >
              <RefreshCw className={cn('size-3.5', browsing && 'animate-spin')} />
            </Button>
          </div>
        }
      />
      <CardBody>
        {/* 面包屑（可点任意层级直达） */}
        <div className="flex min-h-7 flex-wrap items-center gap-1 text-xs text-muted-foreground">
          {stack.length > 0 && (
            <button
              onClick={onUp}
              className="grid size-6 place-items-center rounded hover:bg-accent"
              title="上一级"
            >
              <ArrowLeft className="size-3.5" />
            </button>
          )}
          <button
            onClick={onRoot}
            className={cn(
              'rounded px-1 hover:text-foreground',
              stack.length === 0 && 'text-foreground'
            )}
          >
            根目录
          </button>
          {stack.map((s, i) => (
            <span key={s.id} className="flex min-w-0 items-center gap-1">
              <span className="opacity-40">/</span>
              <button
                onClick={() => onCrumb(s, i)}
                className={cn(
                  'truncate rounded px-1 hover:text-foreground',
                  i === stack.length - 1 && 'text-foreground'
                )}
              >
                {s.name}
              </button>
            </span>
          ))}
        </div>

        {!selected.length && naming && (
          <div className="mt-3 flex items-center gap-2">
            <Input
              autoFocus
              className="h-8 text-sm"
              value={name}
              disabled={addBusy}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && name.trim() && !addBusy && !browsing) {
                  onAdd(name.trim(), layout)
                  setNaming(false)
                }
                if (e.key === 'Escape') setNaming(false)
              }}
              placeholder="书库名称"
            />
            <LayoutPicker layout={layout} onChange={setLayout} disabled={addBusy} />
            <Button
              size="sm"
              disabled={addBusy || browsing || !name.trim()}
              onClick={() => {
                onAdd(name.trim(), layout)
                setNaming(false)
              }}
            >
              {addBusy ? <Loader2 className="animate-spin" /> : <FolderPlus />}
              确认导入
            </Button>
            <Button size="sm" variant="ghost" disabled={addBusy} onClick={() => setNaming(false)}>
              取消
            </Button>
          </div>
        )}
        <div className="min-h-28 max-h-[clamp(16rem,50vh,48rem)] overflow-y-auto border-y border-border/60 py-1">
          {browsing ? (
            <div
              role="status"
              aria-label="正在读取目录"
              className="flex items-center justify-center py-8 text-muted-foreground"
            >
              <Loader2 className="size-4 animate-spin" />
            </div>
          ) : error && !browse ? (
            <p role="alert" className="px-3 py-8 text-center text-xs text-destructive">
              {error}
            </p>
          ) : !browse || (browse.folders.length === 0 && browse.files.length === 0) ? (
            <p className="px-3 py-8 text-center text-xs text-muted-foreground">此目录为空</p>
          ) : (
            <>
              {browse.folders.map((f) => (
                <div key={f.id} className="flex items-center gap-1 pl-2">
                  <input
                    type="checkbox"
                    aria-label={`选择文件夹 ${f.name}`}
                    disabled={importing || f.mounted}
                    checked={selected.includes(f.id)}
                    onChange={(e) => {
                      setNaming(false)
                      setReport('')
                      setSelected(
                        e.target.checked
                          ? [...selected, f.id]
                          : selected.filter((id) => id !== f.id)
                      )
                    }}
                  />
                  <button
                    disabled={importing}
                    onClick={() => onEnter(f)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2.5 text-left text-sm transition-colors hover:bg-accent/60"
                  >
                    <Folder className="size-4 shrink-0 text-muted-foreground" />
                    <span title={f.name} className="truncate">
                      {f.name}
                    </span>
                    {f.mounted && (
                      <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                        已挂载
                      </span>
                    )}
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">进入</span>
                  </button>
                </div>
              ))}
              {browse.files.length > 0 && (
                <div className="px-1 py-1.5">
                  <p className="px-2 py-2 text-xs text-muted-foreground">
                    文件 {browse.files.length} 个 · 试读不会保存阅读进度
                  </p>
                  {browse.files.slice(0, limit).map((f) => (
                    <button
                      key={f.id}
                      disabled={!f.readable || opening || browsing || importing}
                      onClick={() => void preview(f.id)}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-3 text-sm text-left disabled:text-muted-foreground enabled:hover:bg-accent"
                    >
                      {/\.pdf$/i.test(f.name) ? (
                        <FileText className="size-4 shrink-0 text-muted-foreground" />
                      ) : /\.(jpg|png|jpeg|gif|webp|avif|bmp)$/i.test(f.name) ? (
                        <FileImage className="size-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <FileArchive className="size-4 shrink-0 text-muted-foreground" />
                      )}
                      <span title={f.name} className="truncate">
                        {f.name}
                      </span>
                      {(f.size ?? 0) > 0 && (
                        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                          {fmtSize(f.size ?? 0)}
                        </span>
                      )}
                      {f.readable && <span className="shrink-0 text-xs text-primary">试读</span>}
                    </button>
                  ))}
                  {browse.files.length > limit && (
                    <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 100)}>
                      显示更多 · 剩余 {browse.files.length - limit} 个
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {report && (
          <p role="status" className="mt-2 text-xs text-muted-foreground">
            {report}
          </p>
        )}
        {pending.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={importing || browsing || addBusy}
              onClick={() => {
                setNaming(false)
                setSelected(selected.length === pending.length ? [] : pending.map((f) => f.id))
              }}
            >
              {selected.length === pending.length ? '取消全选' : '全选未导入目录'}
            </Button>
            {!!selected.length && (
              <>
                <LayoutPicker layout={layout} onChange={setLayout} disabled={importing} />
                <Button
                  size="sm"
                  disabled={importing || browsing || addBusy}
                  onClick={() => void batchImport()}
                >
                  {importing ? '正在导入…' : `导入选中的 ${selected.length} 个文件夹`}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={importing}
                  onClick={() => setSelected([])}
                >
                  取消
                </Button>
              </>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  )
}

/** 清除账号需要单独确认，和仅移除挂载分开。 */
export function RemoveSource({
  kind,
  id,
  count,
  onRemoved
}: {
  kind: SourceKind
  id: string
  count: number
  onRemoved: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const scanning = useScanStore((s) => s.active)
  const remove = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.yudu.cloud.removeSource(kind, id)
      onRemoved()
      setConfirm(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return confirm ? (
    <div className="space-y-2 rounded-lg border border-destructive/30 p-3 text-xs">
      <p>移除账号会清除登录信息、{count} 个挂载目录的阅读记录和离线缓存。云端文件不受影响。</p>
      <Button
        size="sm"
        variant="destructive"
        disabled={busy || scanning}
        onClick={() => void remove()}
      >
        确认移除账号及目录
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(false)}>
        取消
      </Button>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  ) : (
    <Button variant="ghost" size="sm" disabled={scanning} onClick={() => setConfirm(true)}>
      移除账号
    </Button>
  )
}

type ReturnFolder = Omit<PreviewRequest, 'file' | 'name'> & {
  stack: Array<{ id: string; name: string }>
  key: string
}
// 仅保留来源历史项的路径，不保存凭据或过时的目录数据。
let returnFolder: ReturnFolder | undefined
export function clearReturnFolder() {
  returnFolder = undefined
}
export function useReturnFolder() {
  const { key } = useLocation()
  return returnFolder?.key === key ? returnFolder : undefined
}

const messages: Record<ConnectionState, string> = {
  online: '连接正常',
  expired: '认证失效，请重新登录',
  offline: '无法连接，请检查网络或服务',
  timeout: '连接超时',
  limited: '请求受限，请稍后重试'
}
export function ConnectionCheck({ kind, id }: { kind: SourceKind; id: string }) {
  const [state, setState] = useState<ConnectionState | 'checking'>()
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      {state && (
        <span
          role="status"
          className={
            state === 'online'
              ? 'text-emerald-700 dark:text-emerald-400'
              : state === 'checking'
                ? ''
                : 'text-destructive'
          }
        >
          {state === 'checking' ? '检测中…' : messages[state]}
        </span>
      )}
      <Button
        variant="ghost"
        size="sm"
        disabled={state === 'checking'}
        onClick={() => {
          setState('checking')
          void window.yudu.cloud
            .check(kind, id)
            .then(setState)
            .catch(() => setState('offline'))
        }}
      >
        <RefreshCw className="size-3.5" />
        {state ? '重新检测' : '检测连接'}
      </Button>
    </div>
  )
}
