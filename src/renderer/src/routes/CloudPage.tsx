import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ChevronRight,
  Cloud,
  Server,
  CloudSun,
  Database,
  HardDrive,
  FolderOpen,
  Plus,
  ArrowLeft,
  Loader2,
  LogOut,
  RefreshCw
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { useAsync } from '@/hooks/useAsync'
import { useDataStore } from '@/stores/data'
import { cn, errorMessage } from '@/lib/utils'
import { createDirectoryNavigation } from '@/lib/orderedInteraction'
import { createQrLogin, type QrApi, type QrState } from '@/lib/qrLogin'
import type { DriveKind, ScanLayout, CloudAccount, CloudBrowseResult } from '@shared/types'
import { Skeleton } from '@/components/ui/skeleton'
import { WebDavSection } from '@/components/WebDavSection'
import {
  ConnectionCheck,
  useReturnFolder,
  clearReturnFolder,
  BrowseSection,
  RemoveSource,
  KindBadge,
  MountListSection,
  type MountRow
} from '@/components/library/CloudShared'

interface Family {
  id: string
  name: string
}

type DirectoryPath = Array<{ id: string; name: string }>

const services = [
  { kind: 'cloud189', name: '天翼云盘', method: '扫码或密码登录', icon: CloudSun },
  { kind: '115', name: '115 网盘', method: '扫码登录', icon: Cloud },
  { kind: '123', name: '123 云盘', method: '手机号或邮箱登录', icon: Database },
  { kind: 'webdav', name: 'WebDAV / NAS', method: '使用服务器地址连接', icon: Server }
] as const
type Provider = (typeof services)[number]['kind']
type Access = { kind: Provider; id: string; mode: 'login' | 'browse' | 'manage' }
const titleOf = (kind: Provider) => services.find((s) => s.kind === kind)!.name

export function CloudPage() {
  const restored = useReturnFolder()
  const [active, setActive] = useState<Access | null>(() =>
    restored ? { kind: restored.kind, id: restored.sourceId, mode: 'browse' } : null
  )
  const version = useDataStore((s) => s.version)
  const { data, reload, error } = useAsync(async () => {
    const [cloud189, a115, a123, dav, mounts] = await Promise.all([
      window.yudu.cloud.accounts(),
      window.yudu.drive.accounts('115'),
      window.yudu.drive.accounts('123'),
      window.yudu.webdav.accounts(),
      window.yudu.libraries.list() as Promise<MountRow[]>
    ])
    return {
      cloud189,
      '115': a115,
      '123': a123,
      webdav: dav.map((a) => ({ ...a, loggedIn: true })),
      mounts
    }
  }, [version])
  useEffect(() => window.yudu.events.onCloudSession(reload), [reload])
  useEffect(() => {
    document.querySelector('main')?.scrollTo(0, 0)
  }, [active])
  const exit = () => {
    clearReturnFolder()
    setActive(null)
    reload()
  }
  if (error && !data)
    return (
      <div role="alert" className="p-8 text-sm text-destructive">
        {error}
        <Button variant="outline" onClick={reload}>
          重试
        </Button>
      </div>
    )
  if (!data)
    return (
      <div className="grid gap-4 p-8" aria-label="加载网盘">
        {[1, 2, 3, 4].map((n) => (
          <Skeleton className="h-20" key={n} />
        ))}
      </div>
    )
  const count = (kind: Provider, id: string) =>
    data.mounts.filter((m) => m.kind === kind && (m.source_id ?? '') === id).length
  if (active) {
    const { kind, id, mode } = active
    const manage = mode === 'manage'
    if (kind === 'webdav') {
      const previous = data.webdav.find((a) => a.id === id)
      return (
        <div className="mx-auto max-w-[1280px] space-y-5 p-6 lg:p-8">
          <WebDavSection
            initialId={mode === 'login' ? '' : id}
            initialManage={manage}
            accounts={data.webdav}
            libraries={data.mounts}
            edit={mode === 'login' ? previous : undefined}
            onExit={exit}
          />
        </div>
      )
    }
    if (mode === 'login') return <ConnectDrive kind={kind} id={id} onExit={exit} />
    const status = data[kind].find((a) => a.id === id) ?? { id, loggedIn: false, username: '' }
    const props = {
      status,
      manage,
      onExit: exit,
      mounts: data.mounts.filter((m) => m.kind === kind && (m.source_id ?? '') === id)
    }
    return kind === 'cloud189' ? (
      <Cloud189Drive {...props} />
    ) : (
      <AccountDrive kind={kind} {...props} />
    )
  }
  const accounts = services
    .flatMap(({ kind }) => data[kind].map((account) => ({ kind, ...account })))
    .filter((a) => a.loggedIn || a.id || a.username || count(a.kind, a.id))
  const connect = (kind: Provider) => {
    const useDefault =
      (kind === '115' || kind === 'cloud189') && !accounts.some((a) => a.kind === kind && !a.id)
    setActive({
      kind,
      id: useDefault || kind === 'webdav' ? '' : crypto.randomUUID(),
      mode: 'login'
    })
  }
  return (
    <div className="mx-auto max-w-[1200px] space-y-7 p-6 lg:p-8">
      <header className="flex items-center justify-between">
        <h1 className="font-serif text-2xl font-semibold">我的网盘</h1>
        {accounts.length > 0 && (
          <Button
            size="sm"
            onClick={() => {
              const first = document.querySelector<HTMLButtonElement>('[data-connect]')
              first?.scrollIntoView({ block: 'center' })
              first?.focus({ preventScroll: true })
            }}
          >
            <Plus />
            添加账号
          </Button>
        )}
      </header>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {accounts.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-medium text-muted-foreground">
            我的账号 · {accounts.length}
          </h2>
          <div className="space-y-3">
            {accounts.map(({ kind, id, username, loggedIn }, index) => {
              const dav = data.webdav.find((item) => kind === 'webdav' && item.id === id)
              const open = (mode: Access['mode']) => setActive({ kind, id, mode })
              return (
                <div
                  key={kind + id}
                  className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 shadow-xs"
                >
                  <div className="source-icon bg-muted text-muted-foreground">
                    {dav ? <HardDrive /> : <Cloud />}
                  </div>
                  <div className="min-w-36 flex-1">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-sm font-semibold" title={username}>
                        {username || titleOf(kind) + ' 账号 ' + (index + 1)}
                      </h3>
                      <KindBadge kind={kind} />
                    </div>
                    <p className="mt-1 truncate text-xs text-muted-foreground" title={dav?.url}>
                      {!loggedIn && '待登录 · '}
                      {count(kind, id)} 个已导入目录{dav && ' · ' + dav.url}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {loggedIn && <ConnectionCheck kind={kind} id={id} />}
                    {loggedIn ? (
                      <Button size="sm" variant="outline" onClick={() => open('browse')}>
                        <FolderOpen />
                        浏览
                      </Button>
                    ) : (
                      <Button size="sm" onClick={() => open('login')}>
                        重新登录
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => open('manage')}>
                      管理
                    </Button>
                    {dav && (
                      <Button size="sm" variant="ghost" onClick={() => open('login')}>
                        更新密码
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}
      <section>
        <h2 className="mb-3 text-sm text-muted-foreground">
          {accounts.length ? '可添加的服务' : '选择网盘，连接后可直接试读或导入书架'}
        </h2>
        <nav
          aria-label="快速连接网盘"
          className="divide-y overflow-hidden rounded-xl border bg-card shadow-xs"
        >
          {services.map(({ kind, name, method, icon: Icon }) => (
            <button
              key={kind}
              data-connect={kind}
              onClick={() => connect(kind)}
              className="group flex w-full items-center gap-4 px-5 py-3.5 text-left transition hover:bg-muted/60 focus:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <span className="source-icon bg-muted text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary">
                <Icon />
              </span>
              <span className="flex-1">
                <span className="block text-[15px] font-semibold">{name}</span>
                <span className="text-xs text-muted-foreground">{method}</span>
              </span>
              <span className="flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5 text-[13px] group-hover:border-primary/40">
                连接
                <ChevronRight className="size-3.5" />
              </span>
            </button>
          ))}
        </nav>
      </section>
    </div>
  )
}

function ConnectDrive({
  kind,
  id,
  onExit
}: {
  kind: Exclude<Provider, 'webdav'>
  id: string
  onExit: () => void
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [scan, setScan] = useState(kind !== '123')
  const api = kind === '115' ? window.yudu.drive.qr : window.yudu.cloud.qr
  const qr = useCloudQr({ start: () => api.start(id), poll: () => api.poll(id) }, scan, async () =>
    onExit()
  )
  const name = titleOf(kind)
  const login = async () => {
    setBusy(true)
    setError('')
    try {
      if (kind === '123') await window.yudu.drive.login123(id, username, password)
      else await window.yudu.cloud.login(username, password, id)
      onExit()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mx-auto max-w-[760px] space-y-5 p-6 lg:p-8">
      <Button variant="ghost" size="sm" onClick={onExit} disabled={busy}>
        <ArrowLeft />
        返回账号列表
      </Button>
      <Card>
        <CardHeader
          title={'连接' + name}
          action={
            kind === 'cloud189' && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setScan((v) => !v)}
              >
                {scan ? '密码登录' : '扫码登录'}
              </Button>
            )
          }
        />
        <CardBody>
          {scan ? (
            <QrLoginPanel
              {...qr}
              hint={
                qr.state === 'scanned'
                  ? '已扫码，请在手机上确认登录'
                  : qr.state === 'expired'
                    ? '二维码已过期'
                    : '请用' + name + ' App 扫码'
              }
              guide="打开手机应用中的「扫一扫」，扫描左侧二维码并确认登录。"
              onRefresh={qr.refresh}
              onClose={() => (kind === '115' ? onExit() : setScan(false))}
              closeLabel={kind === '115' ? '取消登录' : '改用密码登录'}
            />
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (!busy && username.trim() && password) void login()
              }}
            >
              <label className="grid gap-2 text-sm font-medium">
                账号
                <Input
                  autoFocus
                  aria-label={name + '账号'}
                  placeholder={kind === '123' ? '手机号或邮箱' : '手机号或用户名'}
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>
              <label className="grid gap-2 text-sm font-medium">
                密码
                <Input
                  type="password"
                  aria-label={name + '密码'}
                  placeholder="密码"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <p className="text-xs text-muted-foreground">
                {kind === '123'
                  ? '凭据用于自动续登，系统加密不可用时仅保留本次会话。'
                  : '登录凭据保存在本机。'}
              </p>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <Button type="submit" disabled={busy || !username.trim() || !password}>
                {busy ? '登录中…' : '登录'}
              </Button>
            </form>
          )}
        </CardBody>
      </Card>
    </div>
  )
}

function DriveHeading({
  status,
  kind,
  capacity,
  onExit,
  logout
}: {
  status: CloudAccount
  kind: Exclude<Provider, 'webdav'>
  capacity: { total: number; free: number } | null
  onExit: () => void
  logout: () => Promise<void>
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function disconnect() {
    setError('')
    setBusy(true)
    try {
      await logout()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <header className="flex flex-wrap items-center gap-3">
      <Button size="sm" variant="ghost" onClick={onExit}>
        <ArrowLeft />
        我的网盘
      </Button>
      <span className="text-muted-foreground">/</span>
      <h1 className="max-w-xs truncate text-base font-semibold">
        {status.username || titleOf(kind)}
      </h1>
      <KindBadge kind={kind} />
      <div className="flex-1" />
      {capacity && capacity.total > 0 && (
        <span className="text-xs text-muted-foreground">
          已用 {((capacity.total - capacity.free) / 1024 ** 3).toFixed(1)} /{' '}
          {(capacity.total / 1024 ** 3).toFixed(1)} GB
        </span>
      )}
      {status.loggedIn ? (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void disconnect()}>
          <LogOut />
          断开
        </Button>
      ) : (
        <Button size="sm" onClick={onExit}>
          返回账号列表
        </Button>
      )}
      {error && (
        <p role="alert" className="w-full text-sm text-destructive">
          {error}
        </p>
      )}
    </header>
  )
}
// ---------- 扫码登录（天翼 / 115 共用） ----------

/**
 * 扫码登录状态机：打开面板即取码；2.5 秒轮询扫码状态，确认后主进程已完成会话建立。
 * 过期/出错时由面板提供「刷新二维码」。
 */
function useCloudQr(
  api: QrApi,
  open: boolean,
  onDone: () => Promise<void>
): {
  image: string
  state: QrState
  error: string
  loading: boolean
  refresh: () => void
} {
  const [image, setImage] = useState('')
  const [state, setState] = useState<QrState>('waiting')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const login = useRef(
    createQrLogin(api, {
      image: setImage,
      state: setState,
      error: setError,
      loading: setLoading,
      done: onDone
    })
  )

  const refresh = useCallback((): void => {
    void login.current.refresh()
  }, [])

  useEffect(() => {
    if (!open) return
    refresh()
    const timer = setInterval(() => {
      void login.current.poll()
    }, 2500)
    return () => {
      clearInterval(timer)
      login.current.close()
    }
  }, [open, refresh])

  // 二维码过期 1.5 秒后自动换新码（官方 App 的行为）；面板上的手动按钮仅作兜底
  useEffect(() => {
    if (!open || state !== 'expired') return
    const timer = setTimeout(() => refresh(), 1500)
    return () => clearTimeout(timer)
  }, [state, open, refresh])

  return { image, state, error, loading, refresh }
}

function QrLoginPanel({
  image,
  state,
  hint,
  guide,
  error,
  loading,
  onRefresh,
  onClose,
  closeLabel
}: {
  image: string
  state: QrState
  /** 当前状态的提示语（waiting/scanned/done/expired 各一句） */
  hint: string
  guide: string
  error: string
  loading: boolean
  onRefresh: () => void
  onClose: () => void
  closeLabel: string
}) {
  return (
    <div className="mt-4 border-t border-border/60 pt-4">
      <div className="flex items-center gap-5">
        <div className="relative size-40 shrink-0 overflow-hidden rounded-lg border bg-white p-1.5">
          {image ? (
            <img src={image} alt="登录二维码" className="size-full" />
          ) : loading ? (
            <div className="grid size-full place-items-center">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <div className="grid size-full place-items-center p-2 text-center text-xs text-destructive">
              二维码获取失败
            </div>
          )}
          {state === 'expired' && (
            <div className="absolute inset-0 grid place-items-center bg-black/70">
              <Button size="sm" variant="outline" onClick={onRefresh} disabled={loading}>
                <RefreshCw />
                刷新二维码
              </Button>
            </div>
          )}
        </div>
        <div className="min-w-0 text-xs text-muted-foreground">
          <p className="text-sm font-medium text-foreground">{hint}</p>
          <p className="mt-1.5">{guide}</p>
          {error && (
            <Button
              size="sm"
              variant="outline"
              className="mt-2"
              disabled={loading}
              onClick={onRefresh}
            >
              <RefreshCw />
              重新获取二维码
            </Button>
          )}
          <button
            className="mt-2 text-primary underline-offset-2 hover:underline"
            onClick={onClose}
          >
            {closeLabel}
          </button>
        </div>
      </div>
      {error && (
        <p role="status" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function Cloud189Drive({
  status,
  manage,
  mounts,
  onExit
}: {
  status: CloudAccount
  manage: boolean
  mounts: MountRow[]
  onExit: () => void
}) {
  const restored = useReturnFolder()
  const bump = useDataStore((s) => s.bump)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [capacity, setCapacity] = useState<{ total: number; free: number } | null>(null)
  const [families, setFamilies] = useState<Family[]>([])
  const [familyId, setFamilyId] = useState<string>('')
  const [stack, setStack] = useState<Array<{ id: string; name: string }>>([])
  const [browse, setBrowse] = useState<CloudBrowseResult | null>(null)
  const [browsing, setBrowsing] = useState(false)

  const [managing, setManaging] = useState(manage)
  const current = stack[stack.length - 1]
  const famId = familyId || undefined

  // 容量请求失败（登录恢复竞态/网络抖动）3 秒后自动重试一次，避免空间栏永久空白
  const capRetry = useRef<ReturnType<typeof setTimeout> | null>(null)
  const loadCapacity = useCallback((fam: string | undefined): void => {
    if (capRetry.current) clearTimeout(capRetry.current)
    void window.yudu.cloud
      .capacity(fam, status.id)
      .then(setCapacity)
      .catch(() => {
        capRetry.current = setTimeout(() => {
          void window.yudu.cloud
            .capacity(fam, status.id)
            .then(setCapacity)
            .catch(() => {})
        }, 3000)
      })
  }, [])
  useEffect(
    () => () => {
      if (capRetry.current) clearTimeout(capRetry.current)
    },
    []
  )

  // 云空间、路径与内容在请求成功后一起切换，失败时仍可安全使用原目录。
  const directoryNavigation = useRef(
    createDirectoryNavigation<{ stack: DirectoryPath; familyId: string }, CloudBrowseResult>({
      commit: (target, result) => {
        setStack(target.stack)
        setFamilyId(target.familyId)
        setBrowse(result)
      },
      error: (error) => setError(errorMessage(error)),
      busy: setBrowsing
    })
  )
  const browseInto = useCallback((nextStack: DirectoryPath, nextFamilyId: string): void => {
    setError('')
    void directoryNavigation.current.navigate(
      { stack: nextStack, familyId: nextFamilyId },
      (target) =>
        window.yudu.cloud.browse(
          target.stack[target.stack.length - 1]?.id,
          target.familyId || undefined,
          status.id
        )
    )
  }, [])

  const reloadCurrent = useCallback((): void => {
    browseInto(stack, familyId)
  }, [browseInto, stack, familyId])

  useEffect(() => {
    if (!manage)
      browseInto(
        restored?.kind === 'cloud189' && restored.sourceId === status.id ? restored.stack : [],
        restored?.kind === 'cloud189' && restored.sourceId === status.id
          ? (restored.familyId ?? '')
          : ''
      )
    return () => directoryNavigation.current.invalidate()
  }, [browseInto])

  // 容量跟随已经成功进入的空间。
  useEffect(() => {
    if (status.loggedIn) loadCapacity(famId)
  }, [loadCapacity, famId])

  useEffect(() => {
    if (!status.loggedIn) return
    void window.yudu.cloud
      .families(status.id)
      .then(setFamilies)
      .catch(() => {})
  }, [])

  const logout = async (): Promise<void> => {
    await window.yudu.cloud.logout(status.id)
    onExit()
  }

  const spaceLabel = (lib: MountRow): string =>
    lib.family_id
      ? `家庭云 · ${families.find((f) => f.id === lib.family_id)?.name ?? ''}`
      : '个人云'

  const [confirmId, setConfirmId] = useState<number | null>(null)

  // 挂载成功的轻反馈：几秒后自动消失（后续扫描进度由右上角浮标接管）
  const [mountedNotice, setMountedNotice] = useState('')
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flashMountedNotice = useCallback((text: string): void => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    setMountedNotice(text)
    noticeTimer.current = setTimeout(() => setMountedNotice(''), 4000)
  }, [])
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current)
    },
    []
  )

  const renameMount = async (lib: MountRow, name: string): Promise<void> => {
    try {
      await window.yudu.libraries.rename(lib.id, name)
      bump()
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const removeMount = async (lib: MountRow): Promise<void> => {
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

  const addMount = (name: string, layout: ScanLayout): void => {
    setBusy(true)
    void window.yudu.cloud
      .addLibrary(current?.id ?? '-11', famId, name, layout, status.id)
      .then(() => {
        bump()
        flashMountedNotice(`已挂载「${name}」，开始扫描…`)
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setBusy(false))
  }

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-6 lg:p-8">
      <DriveHeading kind="cloud189" {...{ onExit, status, capacity, logout }} />
      {/* 云空间切换：个人云 / 各家庭云 */}
      {status.loggedIn && (
        <div className="flex flex-wrap gap-2">
          <SourceChip
            active={familyId === ''}
            onClick={() => {
              setManaging(false)
              browseInto([], '')
            }}
            label="个人云"
          />
          {families.map((f) => (
            <SourceChip
              key={f.id}
              active={familyId === f.id}
              onClick={() => {
                setManaging(false)
                browseInto([], f.id)
              }}
              label={`家庭云：${f.name}`}
            />
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <SourceChip label="管理已导入资源" active={managing} onClick={() => setManaging(true)} />
        {status.loggedIn && (
          <SourceChip
            label="浏览与导入"
            active={!managing}
            onClick={() => {
              setManaging(false)
              if (!browse) reloadCurrent()
            }}
          />
        )}
      </div>
      {managing ? (
        <MountListSection
          mounts={mounts}
          spaceLabel={spaceLabel}
          busy={busy}
          confirmId={confirmId}
          setConfirmId={setConfirmId}
          onView={
            status.loggedIn
              ? (lib) => {
                  setManaging(false)
                  browseInto(
                    [{ id: lib.cloud_folder_id ?? '-11', name: lib.name }],
                    lib.family_id ?? ''
                  )
                }
              : undefined
          }
          onRemove={(lib) => void removeMount(lib)}
          onRename={(lib, name) => renameMount(lib, name)}
        />
      ) : (
        <BrowseSection
          source={{
            kind: 'cloud189',
            sourceId: status.id,
            folder: current?.id ?? '-11',
            familyId: famId
          }}
          stack={stack}
          browse={browse}
          browsing={browsing}
          error={error}
          onReload={reloadCurrent}
          onUp={() => {
            browseInto(stack.slice(0, -1), familyId)
          }}
          onRoot={() => {
            browseInto([], familyId)
          }}
          onCrumb={(_s, i) => {
            browseInto(stack.slice(0, i + 1), familyId)
          }}
          onEnter={(f) => browseInto([...stack, f], familyId)}
          addLabel={`把「${current?.name ?? '根目录'}」加入挂载`}
          defaultName={
            current?.name ??
            (famId ? (families.find((f) => f.id === famId)?.name ?? '家庭云') : '个人云')
          }
          mounted={mounts.some(
            (m) => m.cloud_folder_id === (current?.id ?? '-11') && (m.family_id ?? '') === familyId
          )}
          importFolder={(id, name, layout) =>
            window.yudu.cloud.addLibrary(id, famId, name, layout, status.id)
          }
          onAdd={addMount}
          addBusy={busy}
        />
      )}

      {managing && (
        <RemoveSource
          kind="cloud189"
          id={status.id}
          count={mounts.length}
          onRemoved={() => {
            bump()
            onExit()
          }}
        />
      )}
      {mountedNotice && <p className="text-xs text-primary">{mountedNotice}</p>}
      {error && (managing || browse) && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

// ---------- 第 2 层：单个网盘（115 和 123） ----------

function AccountDrive({
  kind,
  status,
  manage,
  mounts,
  onExit
}: {
  kind: DriveKind
  status: CloudAccount
  manage: boolean
  mounts: MountRow[]
  onExit: () => void
}) {
  const restored = useReturnFolder()
  const bump = useDataStore((s) => s.bump)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [capacity, setCapacity] = useState<{ total: number; free: number } | null>(null)
  const [stack, setStack] = useState<Array<{ id: string; name: string }>>([])
  const [browse, setBrowse] = useState<CloudBrowseResult | null>(null)
  const [browsing, setBrowsing] = useState(false)

  const [managing, setManaging] = useState(manage)
  const current = stack[stack.length - 1]

  const directoryNavigation = useRef(
    createDirectoryNavigation<DirectoryPath, CloudBrowseResult>({
      commit: (target, result) => {
        setStack(target)
        setBrowse(result)
      },
      error: (error) => setError(errorMessage(error)),
      busy: setBrowsing
    })
  )
  const browseInto = useCallback((nextStack: DirectoryPath): void => {
    setError('')
    void directoryNavigation.current.navigate(nextStack, (target) =>
      window.yudu.drive.browse(kind, status.id, target[target.length - 1]?.id)
    )
  }, [])

  const reloadCurrent = useCallback((): void => {
    browseInto(stack)
  }, [browseInto, stack])

  useEffect(() => {
    if (!manage)
      browseInto(restored?.kind === kind && restored.sourceId === status.id ? restored.stack : [])
    if (status.loggedIn)
      void window.yudu.drive
        .capacity(kind, status.id)
        .then(setCapacity)
        .catch(() => {})
    return () => directoryNavigation.current.invalidate()
  }, [browseInto])

  const logout = async (): Promise<void> => {
    await window.yudu.drive.logout(kind, status.id)
    onExit()
  }

  const [confirmId, setConfirmId] = useState<number | null>(null)

  // 挂载成功的轻反馈：几秒后自动消失（后续扫描进度由右上角浮标接管）
  const [mountedNotice, setMountedNotice] = useState('')
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flashMountedNotice = useCallback((text: string): void => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    setMountedNotice(text)
    noticeTimer.current = setTimeout(() => setMountedNotice(''), 4000)
  }, [])
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current)
    },
    []
  )

  const renameMount = async (lib: MountRow, name: string): Promise<void> => {
    try {
      await window.yudu.libraries.rename(lib.id, name)
      bump()
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const removeMount = async (lib: MountRow): Promise<void> => {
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

  const addMount = (name: string, layout: ScanLayout): void => {
    setBusy(true)
    void window.yudu.drive
      .addLibrary(kind, status.id, current?.id ?? '0', name, layout)
      .then(() => {
        bump()
        flashMountedNotice(`已挂载「${name}」，开始扫描…`)
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setBusy(false))
  }

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-6 lg:p-8">
      <DriveHeading {...{ kind, onExit, status, capacity, logout }} />
      <div className="flex flex-wrap gap-2">
        <SourceChip label="管理已导入资源" active={managing} onClick={() => setManaging(true)} />
        {status.loggedIn && (
          <SourceChip
            label="浏览与导入"
            active={!managing}
            onClick={() => {
              setManaging(false)
              if (!browse) reloadCurrent()
            }}
          />
        )}
      </div>
      {managing ? (
        <MountListSection
          mounts={mounts}
          spaceLabel={() => '云空间'}
          busy={busy}
          confirmId={confirmId}
          setConfirmId={setConfirmId}
          onView={
            status.loggedIn
              ? (lib) => {
                  setManaging(false)
                  browseInto([{ id: lib.cloud_folder_id ?? '0', name: lib.name }])
                }
              : undefined
          }
          onRemove={(lib) => void removeMount(lib)}
          onRename={(lib, name) => renameMount(lib, name)}
        />
      ) : (
        <BrowseSection
          source={{ kind, sourceId: status.id, folder: current?.id ?? '0' }}
          stack={stack}
          browse={browse}
          browsing={browsing}
          error={error}
          onReload={reloadCurrent}
          onUp={() => {
            browseInto(stack.slice(0, -1))
          }}
          onRoot={() => {
            browseInto([])
          }}
          onCrumb={(_s, i) => {
            browseInto(stack.slice(0, i + 1))
          }}
          onEnter={(f) => browseInto([...stack, f])}
          addLabel={`把「${current?.name ?? '根目录'}」加入挂载`}
          defaultName={current?.name ?? '根目录'}
          mounted={mounts.some((m) => m.cloud_folder_id === (current?.id ?? '0'))}
          importFolder={(id, name, layout) =>
            window.yudu.drive.addLibrary(kind, status.id, id, name, layout)
          }
          onAdd={addMount}
          addBusy={busy}
        />
      )}

      {managing && (
        <RemoveSource
          kind={kind}
          id={status.id}
          count={mounts.length}
          onRemoved={() => {
            bump()
            onExit()
          }}
        />
      )}
      {mountedNotice && <p className="text-xs text-primary">{mountedNotice}</p>}
      {error && (managing || browse) && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

function SourceChip({
  active,
  onClick,
  label
}: {
  active: boolean
  onClick: () => void
  label: string
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'rounded-full px-3.5 py-1.5 text-xs transition-colors',
        active
          ? 'bg-primary font-medium text-primary-foreground'
          : 'bg-muted text-muted-foreground hover:text-foreground'
      )}
    >
      {label}
    </button>
  )
}
