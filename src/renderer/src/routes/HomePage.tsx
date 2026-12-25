import { useState } from 'react'
import { ScanActions } from '@/components/library/ScanActions'
import { useNavigate } from 'react-router-dom'
import {
  BookPlus,
  Clock,
  BookOpen,
  ChevronRight,
  Cloud,
  FolderPlus,
  ArrowRight
} from 'lucide-react'
import { errorMessage } from '@/lib/utils'
import { useAsync } from '@/hooks/useAsync'
import { useDataStore } from '@/stores/data'
import { CoverCard, seriesStatus } from '@/components/library/CoverGrid'
import { CoverImage } from '@/components/library/CoverImage'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import type { ContinueItem, Series } from '@shared/types'
import { chapterFraction, readingPageLabel } from '@shared/reading'

function Welcome() {
  const navigate = useNavigate()
  const { data: libraries } = useAsync(() => window.yudu.libraries.list(), [])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async () => {
    setError('')
    setBusy(true)
    try {
      const library = await window.yudu.libraries.add()
      if (library) {
        useDataStore.setState({ libraryShelfId: null, libraryFilter: 'all', query: '' })
        useDataStore.getState().bump()
        navigate('/library')
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="mx-auto flex min-h-full max-w-[660px] flex-col justify-center gap-4 px-8 py-10 animate-rise-in">
      <header className="mb-5 space-y-3 text-center">
        <h1 className="font-serif text-3xl font-semibold tracking-wide">从第一本漫画开始</h1>
        <p className="text-sm text-muted-foreground">添加电脑上的漫画，或连接网盘直接试读。</p>
      </header>
      <button onClick={() => void add()} disabled={busy} className="source-choice">
        <span className="source-icon bg-primary/10 text-primary">
          <FolderPlus />
        </span>
        <span className="flex-1">
          <strong>添加本地书库</strong>
          <small>选择漫画文件夹，自动整理作品和章节</small>
        </span>
        <span className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
          {busy ? '选择中…' : '选择文件夹'}
        </span>
      </button>
      <button onClick={() => navigate('/cloud')} className="source-choice">
        <span className="source-icon bg-muted">
          <Cloud />
        </span>
        <span className="flex-1">
          <strong>连接网盘</strong>
          <small>天翼云盘、115、123 云盘和 WebDAV</small>
        </span>
        <span className="flex items-center gap-1 rounded-lg border px-3 py-2 text-sm">
          选择网盘
          <ChevronRight className="size-4" />
        </span>
      </button>
      {!!libraries?.length && (
        <div className="flex items-center justify-center gap-2">
          <ScanActions />
          <Button size="sm" variant="ghost" onClick={() => navigate('/library')}>
            前往书架
          </Button>
        </div>
      )}
      {error && <LoadError message={error} retry={() => void add()} />}
    </section>
  )
}

function ContinueCard({ item, featured = false }: { item: ContinueItem; featured?: boolean }) {
  const navigate = useNavigate()
  const page = item.started ? item.read_page : null
  const pct = Math.round(chapterFraction(page, item.page_count, false) * 100)
  if (featured)
    return (
      <button
        data-continue-series={item.series_id}
        onClick={() => navigate('/reader/' + item.chapter_id)}
        className="group relative flex w-full items-center gap-7 overflow-hidden rounded-2xl border bg-card p-5 text-left shadow-xs lg:p-6"
      >
        <div className="absolute inset-0 bg-gradient-to-r from-primary/10 via-ambient/30 to-transparent" />
        <CoverImage
          seriesId={item.series_id}
          title={item.series_title}
          loading="eager"
          className="relative h-44 w-32 shrink-0 rounded-lg object-cover shadow-md transition-transform group-hover:-translate-y-1 lg:h-48 lg:w-36"
        />
        <div className="relative min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs font-medium text-primary">
            <BookOpen className="size-4" />
            继续阅读
          </div>
          <h2 className="mt-2 line-clamp-1 break-all font-serif text-2xl font-semibold lg:text-3xl">
            {item.series_title}
          </h2>
          <p className="mt-1 truncate text-sm text-muted-foreground">
            {item.chapter_title !== item.series_title && item.chapter_title + ' · '}
            {readingPageLabel(page, item.page_count)}
          </p>
          {item.page_count > 0 && (
            <div className="mt-3 h-1 max-w-xs overflow-hidden rounded-full bg-foreground/10">
              <div className="h-full bg-primary" style={{ width: pct + '%' }} />
            </div>
          )}
          <span className="mt-5 inline-flex items-center gap-3 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
            {item.started ? '接着读' : '阅读下一话'}
            <ArrowRight className="size-4" />
          </span>
        </div>
      </button>
    )
  return (
    <button
      onClick={() => navigate(`/reader/${item.chapter_id}`)}
      className="group flex w-64 shrink-0 gap-3 rounded-xl border bg-card p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
      data-continue-series={item.series_id}
    >
      <CoverImage
        seriesId={item.series_id}
        title={item.series_title}
        className="h-28 w-18 shrink-0 rounded-md object-cover"
      />
      <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
        <div className="min-w-0">
          <p className="line-clamp-1 text-sm font-medium">{item.series_title}</p>
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{item.chapter_title}</p>
        </div>
        <div>
          {item.page_count > 0 && (
            <div className="mb-1.5 h-1.5 overflow-hidden rounded-full bg-muted shadow-[inset_0_1px_2px_oklch(0_0_0/0.12)]">
              <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">
            {readingPageLabel(page, item.page_count)}
          </p>
        </div>
      </div>
    </button>
  )
}

export function HomePage() {
  const navigate = useNavigate()
  const version = useDataStore((s) => s.version)
  const {
    data: continueList,
    error: continueError,
    loading: continueLoading,
    reload: reloadContinue
  } = useAsync<ContinueItem[]>(() => window.yudu.home.continue(), [version])
  const {
    data: recent,
    error: recentError,
    loading: recentLoading,
    reload: reloadRecent
  } = useAsync<Series[]>(() => window.yudu.home.recent(), [version])

  if (
    !recentLoading &&
    !continueLoading &&
    !continueError &&
    !recentError &&
    !recent?.length &&
    !continueList?.length
  )
    return <Welcome />
  return (
    <div className="mx-auto max-w-[1400px] space-y-7 p-6 lg:p-8">
      <section className="animate-rise-in" aria-label="继续阅读">
        {continueError ? (
          <LoadError message={`续读列表加载失败：${continueError}`} retry={reloadContinue} />
        ) : continueLoading ? (
          <Skeleton className="h-36 w-64 rounded-xl" />
        ) : continueList && continueList.length > 0 ? (
          <>
            <ContinueCard key={continueList[0].chapter_id} item={continueList[0]} featured />
            {continueList.length > 1 && (
              <>
                <h2 className="mt-6 mb-3 flex items-center gap-2 text-sm font-semibold">
                  <Clock className="size-4 text-primary" />
                  其他在读
                </h2>
                <div className="flex gap-3 overflow-x-auto py-1.5">
                  {continueList.slice(1).map((item) => (
                    <ContinueCard key={item.series_id} item={item} />
                  ))}
                </div>
              </>
            )}
          </>
        ) : (
          <h1 className="font-serif text-2xl font-semibold">我的书房</h1>
        )}
      </section>

      <section
        className="animate-rise-in"
        style={{ animationDelay: '120ms' }}
        aria-label="最近添加"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <BookPlus className="size-4 text-primary" />
            最近添加
          </h2>
          <div className="flex gap-2">
            <ScanActions />
            <Button variant="ghost" size="sm" onClick={() => navigate('/library')}>
              全部书架
              <ChevronRight />
            </Button>
          </div>
        </div>
        {recentError ? (
          <LoadError message={`最近添加加载失败：${recentError}`} retry={reloadRecent} />
        ) : recentLoading ? (
          <div className="grid grid-cols-3 gap-5">
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} className="aspect-[3/4] rounded-xl" />
            ))}
          </div>
        ) : recent && recent.length > 0 ? (
          <div className="grid grid-cols-2 gap-x-5 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {recent.slice(0, 12).map((s) => (
              <CoverCard key={s.id} series={s} {...seriesStatus(s)} />
            ))}
          </div>
        ) : (
          <Button variant="outline" onClick={() => navigate('/library')}>
            前往书架
          </Button>
        )}
      </section>
    </div>
  )
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-4"
    >
      <p className="min-w-0 break-words text-sm text-destructive">{message}</p>
      <Button size="sm" variant="outline" onClick={retry}>
        重试
      </Button>
    </div>
  )
}
