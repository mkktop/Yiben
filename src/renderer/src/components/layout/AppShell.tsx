import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  PanelLeftClose,
  PanelLeftOpen,
  BarChart3,
  Cloud,
  Home,
  Library,
  Search,
  Settings,
  X
} from 'lucide-react'
import { useDataStore } from '@/stores/data'
import { useUpdateStore } from '@/stores/update'
import { ThemePicker } from '@/components/ThemePicker'
import { Input } from '@/components/ui/input'
import { WindowControls } from '@/components/layout/WindowControls'
import { LogoMark } from '@/components/LogoMark'
import { cn } from '@/lib/utils'

const navItems = [
  { to: '/', label: '首页', icon: Home },
  { to: '/library', label: '书架', icon: Library },
  { to: '/cloud', label: '网盘', icon: Cloud },
  { to: '/stats', label: '统计', icon: BarChart3 },
  { to: '/settings', label: '设置', icon: Settings }
]

export function AppShell() {
  const [compact, setCompact] = useState(() => localStorage.getItem('sidebar-compact') === 'true')
  const { query, setQuery } = useDataStore()
  const navigate = useNavigate()
  const location = useLocation()
  const onLibrary = location.pathname === '/library'
  const searchRef = useRef<HTMLInputElement>(null)
  const currentVersion = useUpdateStore((s) => s.current)
  const hasUpdate = useUpdateStore((s) => s.status === 'available' || s.ready !== '')

  // Ctrl/Cmd+K 随时呼出搜索；Esc 先清词再失焦
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="flex h-screen overflow-hidden">
      <aside
        className={cn(
          'flex shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 motion-reduce:transition-none',
          compact ? 'w-16' : 'w-[136px] lg:w-[180px]'
        )}
      >
        <div className="flex h-14 items-center gap-2.5 px-4 [-webkit-app-region:drag]">
          <LogoMark className="size-8 rounded-lg shadow-sm transition-transform duration-150 hover:scale-105" />
          {!compact && (
            <span className="whitespace-nowrap font-serif text-lg font-semibold tracking-wide">
              雨读
            </span>
          )}
        </div>

        <nav className="flex-1 space-y-1.5 px-2.5 py-4">
          {navItems.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={label}
              to={to}
              title={label}
              aria-label={label}
              className={({ isActive }) =>
                cn(
                  'relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm whitespace-nowrap transition-colors duration-150',
                  isActive
                    ? 'bg-primary/10 font-medium text-primary'
                    : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground'
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span className="absolute top-1/2 left-0 h-5 w-[3px] -translate-y-1/2 rounded-full bg-primary" />
                  )}
                  <Icon className="size-4 shrink-0" />
                  {!compact && label}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-sidebar-border px-2 py-2.5">
          <button
            onClick={() => navigate('/settings?tab=update')}
            aria-label="版本与更新"
            title={hasUpdate ? '发现新版本，点击前往设置页下载' : '版本与更新'}
            className={cn(
              'flex w-full items-center justify-center gap-1 rounded-md py-1 text-xs transition-colors duration-150',
              hasUpdate
                ? 'text-primary hover:bg-sidebar-accent/60 hover:text-primary/80'
                : 'text-muted-foreground/80 hover:bg-sidebar-accent/60 hover:text-foreground'
            )}
          >
            {currentVersion ? `v${currentVersion}` : ''}
            {hasUpdate && (
              <span className="relative flex size-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-primary" />
              </span>
            )}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border/60 bg-background pl-6 [-webkit-app-region:drag]">
          <button
            className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground [-webkit-app-region:no-drag]"
            title={compact ? '展开侧栏' : '收起侧栏'}
            aria-label={compact ? '展开侧栏' : '收起侧栏'}
            aria-expanded={!compact}
            onClick={() => {
              localStorage.setItem('sidebar-compact', String(!compact))
              setCompact(!compact)
            }}
          >
            {compact ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
          </button>
          <div className="relative w-full max-w-[345px] [-webkit-app-region:no-drag]">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground/70" />
            <Input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !onLibrary) navigate('/library')
                if (e.key === 'Escape') {
                  if (query) setQuery('')
                  else e.currentTarget.blur()
                }
              }}
              placeholder="搜索书架"
              aria-label="搜索书架"
              className="peer h-9 rounded-lg border-transparent bg-muted/60 pl-10 pr-20 transition placeholder:text-muted-foreground/60 hover:bg-muted focus-visible:border-transparent focus-visible:bg-background focus-visible:shadow-xs focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none"
            />
            {query ? (
              <button
                onClick={() => setQuery('')}
                title="清空搜索"
                className="absolute top-1/2 right-2.5 grid size-5.5 -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 rounded-full border border-border/50 bg-muted/30 px-1.5 py-0.5 text-[10px] font-medium tracking-wider text-muted-foreground/70 transition-opacity peer-focus:opacity-0">
                Ctrl K
              </kbd>
            )}
          </div>
          <div className="flex-1" />
          <div className="flex h-full items-center gap-1.5">
            <ThemePicker />
            <WindowControls />
          </div>
        </header>
        <div className="relative min-h-0 flex-1">
          <main className="h-full overflow-y-auto">
            <Outlet />
          </main>
          {/* 书房顶光：--ambient 径向光晕，浅色更亮、深色更收敛 */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-60 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,var(--ambient),transparent_70%)] opacity-15 dark:opacity-10"
          />
        </div>
      </div>
    </div>
  )
}
