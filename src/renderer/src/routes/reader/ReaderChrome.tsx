import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRightToLine,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Columns2,
  GalleryVertical,
  Keyboard,
  Maximize,
  Minimize,
  RotateCw,
  Sheet,
  List,
  Ellipsis,
  GalleryHorizontal,
  Maximize2,
  type LucideIcon
} from 'lucide-react'
import { useReaderStore, spreadPages, patchReaderPrefs, type ReaderMode } from '@/stores/reader'
import { pageThumbUrl, type BookmarkInfo } from '@shared/types'
import { cn } from '@/lib/utils'
import { WindowControls } from '@/components/layout/WindowControls'
import { KeyboardHelp } from './KeyboardHelp'
import type { ReaderHint } from './ReaderPage'

import { useModalFocus } from '@/lib/modalFocus'
import { ReaderSidebar } from './ReaderSidebar'
import type { ZoomRef } from './ImageViewer'

export type ReaderPanel = 'none' | 'help' | 'bookmarks' | 'chapters' | 'more'

interface NeighborChapter {
  id: number
  title: string
  page_count: number
  kind: string
}

export interface ReaderChromeProps {
  zoomRef: ZoomRef
  onChapter: (id: number) => void
  tools: ReactNode
  /** 页码指示/跳页的归属话：条漫跨话软切换后是拼接话 id（路由话 id 不变） */
  positionChapterId: number
  /** fit/rotate/rtl 按钮改动按系列落盘需要 */
  seriesId: number
  seriesTitle: string
  chapterTitle: string
  /** PDF 没有逐页图片（pdfjs 直接渲染 canvas），缩略图条不可用 */
  canThumbnail: boolean
  isFullscreen: boolean
  toggleFullscreen: () => void
  onModeChange: (m: ReaderMode) => void
  /** 直接跳前后话（顶栏按钮用） */
  onNextChapter: () => void
  onPrevChapter: () => void
  neighbors: {
    index: number
    total: number
    prev: NeighborChapter | null
    next: NeighborChapter | null
  } | null
  bookmarks: BookmarkInfo[]
  isBookmarked: boolean
  onToggleBookmark: () => void
  /** 跳页：同话直接定位；跨话（书签）带章节 id */
  onJump: (chapterId: number, page0: number) => void
  /** 返回（ReaderPage 持有，带兜底逻辑） */
  onBack: () => void
  /** 跨页配对切换（C 键与顶栏按钮共用） */
  onToggleSpreadOffset: () => void
  /** 底部提示浮层（阅读方向 / 跨页配对反馈），ReaderPage 持有状态 */
  hint: ReaderHint | null
  onHintClose: () => void
  /** 浮层面板（快捷键与按钮共用同一状态，由 ReaderPage 持有） */
  panel: ReaderPanel
  onPanelChange: (p: ReaderPanel) => void
}

const MODES: Array<{ key: ReaderMode; label: string; icon: LucideIcon }> = [
  { key: 'single', label: '单页', icon: Sheet },
  { key: 'double', label: '双页', icon: Columns2 },
  { key: 'webtoon', label: '条漫', icon: GalleryVertical }
]

/**
 * memo：ReaderPage 订阅 page（进度写入需要），每次跨页都会重渲染，
 * Chrome 的 props 不含 page，memo 后整棵工具栏跳过 reconcile——
 * 页码/进度条/缩略图条由下面几个自订阅小组件各自更新。
 */
export const ReaderChrome = memo(function ReaderChrome({
  tools,
  zoomRef,
  onChapter,
  positionChapterId,
  seriesId,
  seriesTitle,
  chapterTitle,
  canThumbnail,
  isFullscreen,
  toggleFullscreen,
  onModeChange,
  onNextChapter,
  onPrevChapter,
  neighbors,
  bookmarks,
  isBookmarked,
  onToggleBookmark,
  onJump,
  onBack,
  onToggleSpreadOffset,
  hint,
  onHintClose,
  panel,
  onPanelChange
}: ReaderChromeProps) {
  // 细粒度订阅：顶栏只关心自己展示/操作的字段，避免跟随无关状态整树 reconcile。
  // page/pageCount/widePages 不在这里订阅（下放给自订阅的展示组件）
  const mode = useReaderStore((s) => s.mode)
  const fit = useReaderStore((s) => s.fit)
  const rtl = useReaderStore((s) => s.rtl)
  const rotate = useReaderStore((s) => s.rotate)
  const spreadOffset = useReaderStore((s) => s.spreadOffset)
  const immersive = useReaderStore((s) => s.immersive)
  const showThumbs = useReaderStore((s) => s.showThumbs)
  const toggleThumbs = useReaderStore((s) => s.toggleThumbs)

  const paged = canThumbnail && mode !== 'webtoon'
  const close = () => onPanelChange('none')
  const fitName = fit === 'width' ? '适宽' : fit === 'height' ? '适高' : '原始'
  return (
    <>
      <div data-reader-controls className={cn(immersive && 'invisible pointer-events-none')}>
        <div className="absolute inset-x-0 top-0 z-20 flex h-[52px] items-center gap-1 border-b border-border/60 bg-background pl-3 text-foreground [-webkit-app-region:drag]">
          <button
            onClick={onBack}
            className="grid size-8 place-items-center rounded-full text-foreground/80 transition-colors [-webkit-app-region:no-drag] hover:bg-accent hover:text-foreground"
            title="返回 (Esc)"
          >
            <ArrowLeft className="size-4" />
          </button>
          {seriesId > 0 && (
            <button
              className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm hover:bg-accent [-webkit-app-region:no-drag]"
              title="章节目录"
              onClick={() => onPanelChange('chapters')}
            >
              <List className="size-4" />
              目录
            </button>
          )}
          {/* 跨话导航：直接跳前后话，与翻页无关 */}
          <button
            onClick={onPrevChapter}
            disabled={!neighbors?.prev}
            className="grid size-8 place-items-center rounded-full text-foreground/80 transition-colors [-webkit-app-region:no-drag] hover:bg-accent hover:text-foreground disabled:opacity-25"
            title={neighbors?.prev ? `上一话：${neighbors.prev.title}` : '没有上一话'}
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            onClick={onNextChapter}
            disabled={!neighbors?.next}
            className="grid size-8 place-items-center rounded-full text-foreground/80 transition-colors [-webkit-app-region:no-drag] hover:bg-accent hover:text-foreground disabled:opacity-25"
            title={neighbors?.next ? `下一话：${neighbors.next.title}` : '没有下一话'}
          >
            <ChevronRight className="size-4" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">
              {seriesTitle}
              <span className="mx-2 text-muted-foreground/40">/</span>
              <span className="text-muted-foreground">{chapterTitle}</span>
            </p>
          </div>
          <IconBtn
            title={`书签：当前页${isBookmarked ? '已加' : '未加'}（B）`}
            active={isBookmarked}
            onClick={onToggleBookmark}
          >
            <Bookmark className={cn(isBookmarked && 'fill-current')} />
          </IconBtn>
          <IconBtn
            title={`书签列表（${bookmarks.length}）`}
            active={panel === 'bookmarks'}
            onClick={() => onPanelChange(panel === 'bookmarks' ? 'none' : 'bookmarks')}
          >
            <BookmarksGlyph />
          </IconBtn>

          {paged && (
            <IconBtn title="更多阅读设置" onClick={() => onPanelChange('more')}>
              <Ellipsis />
            </IconBtn>
          )}
          <IconBtn title="快捷键（?）" onClick={() => onPanelChange('help')}>
            <Keyboard />
          </IconBtn>
          <IconBtn title={isFullscreen ? '退出全屏' : '全屏（F）'} onClick={toggleFullscreen}>
            {isFullscreen ? <Minimize /> : <Maximize />}
          </IconBtn>
          <WindowControls />
        </div>

        <div className="absolute inset-x-0 bottom-0 z-20 flex h-[60px] items-center gap-1 border-t border-border/60 bg-background px-4 text-foreground">
          {canThumbnail ? (
            <>
              {MODES.map((m) => (
                <button
                  key={m.key}
                  onClick={() => onModeChange(m.key)}
                  title={`${m.label}模式（M 循环切换）`}
                  aria-pressed={mode === m.key}
                  className={cn(
                    'flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs transition-colors',
                    mode === m.key
                      ? 'bg-primary font-medium text-primary-foreground shadow-sm'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  <m.icon className="size-3.5" />
                  {m.label}
                </button>
              ))}
            </>
          ) : (
            <span className="px-3 py-2 text-xs text-muted-foreground">PDF · 连续阅读</span>
          )}

          {tools}
          <PageJumpChip chapterId={positionChapterId} onJump={onJump} continuous={!canThumbnail} />
          {canThumbnail && (
            <>
              <IconBtn title="缩略图（T）" active={showThumbs} onClick={toggleThumbs}>
                <GalleryHorizontal />
              </IconBtn>
              <ZoomControls zoomRef={zoomRef} />
            </>
          )}
        </div>
        {showThumbs && canThumbnail && (
          <ThumbStrip chapterId={positionChapterId} bookmarks={bookmarks} onJump={onJump} />
        )}
      </div>
      {(panel === 'chapters' || panel === 'bookmarks') && (
        <ReaderSidebar
          {...{ seriesId, positionChapterId, bookmarks, onJump, onChapter, panel, onPanelChange }}
        />
      )}
      {panel === 'more' && (
        <More onClose={close}>
          <button title="方向（D）" onClick={() => patchReaderPrefs(seriesId, { rtl: !rtl })}>
            <ArrowRightToLine className={cn(rtl && 'scale-x-[-1]')} />
            翻页方向<span>{rtl ? '从右往左' : '从左往右'}</span>
          </button>
          <button
            title="适配（S）"
            onClick={() =>
              patchReaderPrefs(seriesId, {
                fit: fit === 'width' ? 'height' : fit === 'height' ? 'original' : 'width'
              })
            }
          >
            <Maximize2 />
            页面适配<span>{fitName}</span>
          </button>
          <button
            title="旋转（R）"
            onClick={() => patchReaderPrefs(seriesId, { rotate: (rotate + 90) % 360 })}
          >
            <RotateCw />
            顺时针旋转<span>{rotate}°</span>
          </button>
          {mode === 'double' && (
            <button title="跨页配对（C）" onClick={onToggleSpreadOffset}>
              <SpreadGlyph />
              跨页配对<span>{spreadOffset === 1 ? '第 3 页起' : '第 2 页起'}</span>
            </button>
          )}
        </More>
      )}
      {/* 提示浮层：进入阅读器时的方向提示 / 跨页配对操作反馈 */}
      {hint && !immersive && panel === 'none' && (paged || hint.kind !== 'direction') && (
        <div
          className="pointer-events-none absolute inset-x-0 z-30 flex justify-center"
          style={{ bottom: showThumbs && canThumbnail ? 184 : 76 }}
          onClick={onHintClose}
        >
          {hint.kind === 'direction' ? (
            <button className="hint-pop pointer-events-auto flex items-center gap-3 rounded-xl border border-border/50 bg-background/90 px-4 py-2.5 text-sm text-foreground shadow-lg backdrop-blur-md">
              <ArrowLeft className={cn('size-4 text-primary', !hint.rtl && 'rotate-180')} />
              {hint.rtl ? '从右往左翻页' : '从左往右翻页'}
              <span className="text-xs text-muted-foreground">按 D 切换方向</span>
            </button>
          ) : (
            <div className="hint-pop pointer-events-auto rounded-xl border border-border/50 bg-background/80 px-5 py-2.5 text-sm text-foreground shadow-lg backdrop-blur-md">
              {hint.text}
            </div>
          )}
        </div>
      )}

      {/* 快捷键帮助：居中模态键盘图 */}
      {panel === 'help' && <KeyboardHelp onClose={() => onPanelChange('none')} />}
    </>
  )
})

/** 页码指示/跳页（自订阅：跨页时只更新这里，不牵动整个顶栏） */
function PageJumpChip({
  chapterId,
  onJump,
  continuous
}: {
  chapterId: number
  onJump: (chapterId: number, page0: number) => void
  continuous: boolean
}) {
  const mode = useReaderStore((s) => s.mode)
  const page = useReaderStore((s) => s.page)
  const pageCount = useReaderStore((s) => s.pageCount)
  const widePages = useReaderStore((s) => s.widePages)
  const spreadOffset = useReaderStore((s) => s.spreadOffset)
  const rtl = useReaderStore((s) => s.rtl)

  const spread = spreadPages(page, pageCount, rtl, widePages, spreadOffset)
  const lo = Math.min(...spread) + 1
  const hi = Math.max(...spread) + 1
  const display =
    continuous || mode !== 'double' || lo === hi
      ? `${page + 1} / ${pageCount}`
      : `${lo}-${hi} / ${pageCount}`
  const current = !continuous && mode === 'double' ? hi : page + 1
  return (
    <>
      <input
        type="range"
        aria-label="阅读进度"
        className="mx-4 min-w-8 flex-1 cursor-pointer accent-primary"
        min={1}
        max={Math.max(1, pageCount)}
        value={current}
        aria-valuetext={display}
        onKeyDown={(e) => {
          if (continuous || mode !== 'double' || lo === hi) return
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault()
            onJump(chapterId, Math.max(0, lo - 2))
          }
        }}
        disabled={pageCount <= 1}
        onChange={(e) => onJump(chapterId, e.target.valueAsNumber - 1)}
        onPointerUp={(e) => e.currentTarget.blur()}
      />
      <PageJump display={display} page={page} onJump={(page0) => onJump(chapterId, page0)} />
    </>
  )
}

function More({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const modal = useModalFocus(onClose)
  return (
    <div
      className="absolute inset-0 z-40"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        {...modal}
        role="dialog"
        aria-modal="true"
        aria-label="更多阅读设置"
        className="absolute right-44 top-12 w-60 rounded-xl border border-border bg-background p-1.5 text-sm text-foreground shadow-xl [&_button]:flex [&_button]:w-full [&_button]:items-center [&_button]:gap-2 [&_button]:rounded-lg [&_button]:px-3 [&_button]:py-2.5 [&_button:hover]:bg-accent [&_span]:ml-auto [&_span]:text-xs [&_span]:text-muted-foreground [&_svg]:size-4"
      >
        {children}
      </div>
    </div>
  )
}

function ZoomControls({ zoomRef }: { zoomRef: ZoomRef }) {
  const zoom = useReaderStore((s) => s.zoom)
  return (
    <div className="ml-1 flex items-center border-l border-border pl-1">
      <IconBtn title="缩小" onClick={() => zoomRef.current?.(zoom - 0.1)}>
        −
      </IconBtn>
      <span className="w-12 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
      <IconBtn title="放大" onClick={() => zoomRef.current?.(zoom + 0.1)}>
        ＋
      </IconBtn>
      <IconBtn title="重置缩放" onClick={() => zoomRef.current?.(1)}>
        ⟲
      </IconBtn>
    </div>
  )
}

/** 缩略图条（自订阅：跨页只 reconcile 这里，Chrome 其余部分不动） */
const ThumbStrip = memo(function ThumbStrip({
  chapterId,
  bookmarks,
  onJump
}: {
  chapterId: number
  bookmarks: BookmarkInfo[]
  onJump: (chapterId: number, page0: number) => void
}) {
  const page = useReaderStore((s) => s.page)
  const pageCount = useReaderStore((s) => s.pageCount)
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [chapterId, page, pageCount])
  return (
    <div className="absolute inset-x-0 bottom-[60px] z-20 flex h-[108px] items-center gap-2 overflow-x-auto border-t border-border/50 bg-background px-4">
      {Array.from({ length: pageCount }, (_, p) => (
        <button
          key={p}
          ref={p === page ? selected : null}
          onClick={() => onJump(chapterId, p)}
          className={cn(
            'relative h-20 min-w-12 shrink-0 overflow-hidden rounded-lg border-2 transition-all',
            p === page ? 'border-primary' : 'border-transparent opacity-60 hover:opacity-100'
          )}
          title={`第 ${p + 1} 页`}
        >
          <img src={pageThumbUrl(chapterId, p)} alt="" className="h-full w-auto" loading="lazy" />
          <span className="absolute bottom-0 right-0 bg-black/60 px-1 text-[10px] tabular-nums text-white">
            {p + 1}
          </span>
          {bookmarks.some((b) => b.chapter_id === chapterId && b.page === p) && (
            <Bookmark className="absolute left-0.5 top-0.5 size-3 fill-primary text-primary" />
          )}
        </button>
      ))}
    </div>
  )
})

/** 跨页配对图标：两页并排加一条错位分隔线 */
function SpreadGlyph(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="5" width="8" height="14" rx="1" />
      <rect x="13" y="5" width="8" height="14" rx="1" strokeDasharray="3 2" />
    </svg>
  )
}

/** 书签集合图标（顶栏） */
function BookmarksGlyph(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M6 3h8v18l-4-3-4 3z" />
      <path d="M18 3v18" strokeDasharray="2 2" />
    </svg>
  )
}

/** 底栏页码：点击变成输入框回车跳页 */
function PageJump({
  display,
  page,
  onJump
}: {
  display: string
  page: number
  onJump: (page0: number) => void
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  // 编辑期间条漫滚动会推进 page：只在进入编辑态那一刻取值，
  // 不能每次 page 变化都覆盖用户正在输入的内容
  const pageRef = useRef(page)
  pageRef.current = page

  useEffect(() => {
    if (!editing) return
    setValue(String(pageRef.current + 1))
    // 等输入框挂载后聚焦并全选
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }, [editing])

  if (!editing) {
    return (
      <button
        className="shrink-0 rounded-full px-1.5 py-1 text-xs tabular-nums text-muted-foreground transition-colors [-webkit-app-region:no-drag] hover:bg-accent hover:text-foreground"
        title="点击输入页码跳转"
        onClick={() => setEditing(true)}
      >
        {display}
      </button>
    )
  }

  const commit = (): void => {
    const n = Number.parseInt(value, 10)
    if (Number.isFinite(n) && n >= 1) onJump(n - 1)
    setEditing(false)
  }

  return (
    <input
      ref={inputRef}
      value={value}
      inputMode="numeric"
      onChange={(e) => setValue(e.target.value.replace(/[^\d]/g, ''))}
      onBlur={() => setEditing(false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setEditing(false)
        e.stopPropagation()
      }}
      className="w-16 shrink-0 rounded-md border border-border/60 bg-muted/60 px-1.5 py-1 text-center text-xs tabular-nums text-foreground outline-none [-webkit-app-region:no-drag]"
    />
  )
}

function IconBtn({
  title,
  onClick,
  active,
  children
}: {
  title: string
  onClick: () => void
  active?: boolean
  children: ReactNode
}) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-full text-foreground/80 transition-colors [-webkit-app-region:no-drag] hover:bg-accent hover:text-foreground [&_svg]:size-4',
        active ? 'bg-primary/15 text-primary hover:bg-primary/25 hover:text-primary' : ''
      )}
    >
      {children}
    </button>
  )
}
