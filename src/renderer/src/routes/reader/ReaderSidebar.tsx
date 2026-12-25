import type { SeriesDetail } from '@shared/types'
import { useEffect, useRef, useState } from 'react'
import { Check, Search, X } from 'lucide-react'
import { useAsync } from '@/hooks/useAsync'
import { useModalFocus } from '@/lib/modalFocus'
import { cn } from '@/lib/utils'
import type { ReaderChromeProps } from './ReaderChrome'

type Props = Pick<
  ReaderChromeProps,
  | 'seriesId'
  | 'positionChapterId'
  | 'bookmarks'
  | 'onJump'
  | 'onChapter'
  | 'panel'
  | 'onPanelChange'
>

export function ReaderSidebar({
  seriesId,
  positionChapterId,
  bookmarks,
  onJump,
  onChapter,
  panel,
  onPanelChange
}: Props) {
  const close = () => onPanelChange('none')
  const modal = useModalFocus(close)
  const { data, loading, error, reload } = useAsync<SeriesDetail | null>(
    () => window.yudu.series.get(seriesId),
    [seriesId]
  )
  const [search, setSearch] = useState('')
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!search) active.current?.scrollIntoView({ block: 'center' })
  }, [data, positionChapterId, panel, search])
  const matches = data?.chapters.filter((c) =>
    c.title.toLowerCase().includes(search.trim().toLowerCase())
  )
  return (
    <div
      className="absolute inset-0 z-40 bg-black/35"
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        {...modal}
        role="dialog"
        aria-modal="true"
        aria-label={panel === 'chapters' ? '章节目录' : '书签列表'}
        className="absolute inset-y-0 right-0 flex w-80 flex-col gap-3 bg-background px-4 py-3 text-foreground shadow-2xl"
      >
        <div className="flex items-center gap-4 border-b border-border">
          {(['chapters', 'bookmarks'] as const).map((key) => (
            <button
              key={key}
              onClick={() => onPanelChange(key)}
              aria-pressed={key === panel}
              className={cn(
                'border-b-2 px-1 py-3 text-sm font-medium',
                key === panel
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              {key === 'chapters' ? '目录' : '书签'}{' '}
              <span className="text-xs tabular-nums">
                {key === 'chapters' ? data?.chapters.length : bookmarks.length}
              </span>
            </button>
          ))}
          <button
            title="关闭（Esc）"
            className="ml-auto rounded-full p-2 hover:bg-accent"
            onClick={close}
          >
            <X className="size-4" />
          </button>
        </div>
        {panel === 'chapters' && (
          <label className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-muted-foreground focus-within:border-primary">
            <Search className="size-4" />
            <input
              type="search"
              aria-label="搜索章节"
              placeholder="搜索章节"
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto text-center text-sm text-muted-foreground">
          {panel === 'bookmarks' ? (
            bookmarks.length === 0 ? (
              <p className="py-10">还没有书签，按 B 收藏当前页</p>
            ) : (
              bookmarks.map((b) => (
                <button
                  key={b.chapter_id + '-' + b.page}
                  onClick={() => {
                    close()
                    onJump(b.chapter_id, b.page)
                  }}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-accent"
                >
                  <span className="min-w-0 flex-1 truncate text-foreground">{b.chapter_title}</span>
                  <span className="text-xs">第 {b.page + 1} 页</span>
                </button>
              ))
            )
          ) : loading ? (
            '加载中…'
          ) : error ? (
            <button onClick={reload}>加载失败，点击重试</button>
          ) : !matches?.length ? (
            '没有匹配的章节'
          ) : (
            matches.map((c) => {
              const current = c.id === positionChapterId
              return (
                <button
                  key={c.id}
                  title={c.title}
                  aria-current={current ? 'true' : undefined}
                  ref={current ? active : null}
                  onClick={() => {
                    close()
                    onChapter(c.id)
                  }}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left',
                    current ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-accent'
                  )}
                >
                  <span className={cn('min-w-0 flex-1 truncate', !current && 'text-foreground')}>
                    {c.title}
                  </span>
                  <span className="text-xs tabular-nums">
                    {current ? (
                      '正在读'
                    ) : c.completed ? (
                      <Check aria-label="已读" className="size-4" />
                    ) : c.read_page != null ? (
                      '第 ' + (c.read_page + 1) + ' 页'
                    ) : c.page_count > 0 ? (
                      c.page_count + ' 页'
                    ) : (
                      ''
                    )}
                  </span>
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
