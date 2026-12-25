import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { Library, ScanLayout, ScanOptions } from '@shared/types'
import { useScanStore } from '@/stores/data'
import { useToastStore } from '@/stores/toast'
import { errorMessage } from '@/lib/utils'
import { Button } from '../ui/button'

type Target = Pick<Library, 'id' | 'name' | 'kind' | 'scan_layout'>
let closeTimer: ReturnType<typeof setTimeout>

export function LayoutPicker({
  layout,
  onChange,
  disabled,
  local
}: {
  layout: ScanLayout
  onChange: (layout: ScanLayout) => void
  disabled: boolean
  local?: boolean
}) {
  return (
    <select
      aria-label="扫描结构"
      className="h-7 rounded-md border bg-card px-1 text-xs"
      value={layout}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as ScanLayout)}
      title="多部漫画按子目录分书，单部作品把整个目录合成一本"
    >
      {!local && <option value="auto">自动识别</option>}
      <option value="multi">多部漫画</option>
      <option value="single">单部作品</option>
    </select>
  )
}

/** 无目标时依次扫描所有书库。汇总失败的库，避免下一轮进度覆盖上轮错误。 */
export function ScanActions({
  target,
  disabled,
  compact,
  fullOnly
}: {
  target?: Target
  disabled?: boolean
  compact?: boolean
  fullOnly?: boolean
}) {
  const active = useScanStore((s) => s.active)
  const [pending, setPending] = useState(false)
  const busy = pending || active || !!disabled
  const run = async (options: ScanOptions): Promise<void> => {
    setPending(true)
    const toast = useToastStore.getState()
    clearTimeout(closeTimer)
    toast.close('scan-result')
    let added = 0,
      removed = 0,
      reused = 0
    const errors: string[] = []
    try {
      const libs: Target[] = target ? [target] : await window.yudu.libraries.list()
      if (!libs.length) throw new Error('请先添加书库')
      for (const lib of libs) {
        try {
          const result = await window.yudu.libraries.rescan(lib.id, options)
          added += result.added
          removed += result.removed
          reused += result.reused
        } catch (err) {
          if (errorMessage(err).includes('扫描已取消')) return
          errors.push(`${lib.name}：${errorMessage(err)}`)
        }
      }
    } catch (err) {
      errors.push(errorMessage(err))
    } finally {
      setPending(false)
    }
    const mode = options.mode === 'full' ? '完整' : '增量'
    toast.push({
      id: 'scan-result',
      kind: errors.length ? 'warning' : 'success',
      title: `${target?.name ?? '全部书库'} · ${mode}扫描${errors.length ? '有异常' : '完成'}`,
      children: (
        <>
          新增 {added} 部 · 移除 {removed} 部{reused > 0 && ` · 跳过 ${reused} 个未变目录`}
          {errors.slice(0, 5).map((e, i) => (
            <p key={i} className="break-words">
              {e}
            </p>
          ))}
        </>
      )
    })
    if (!errors.length) closeTimer = setTimeout(() => toast.close('scan-result'), 6000)
  }
  const local = target?.kind === 'local'
  return (
    <div className="flex flex-wrap items-center gap-1">
      {target && (
        <LayoutPicker
          local={local}
          disabled={busy}
          layout={
            local && target.scan_layout !== 'single' ? 'multi' : (target.scan_layout ?? 'auto')
          }
          onChange={(layout) => void run({ mode: 'full', layout })}
        />
      )}
      {!fullOnly && (
        <Button
          variant={target ? 'ghost' : 'outline'}
          size="sm"
          disabled={busy}
          title="增量扫描，跳过未变化的目录和章节"
          onClick={() => void run({ mode: 'incremental' })}
        >
          <RefreshCw className={pending ? 'animate-spin' : ''} />
          {compact ? '扫描' : '增量扫描'}
        </Button>
      )}
      {!compact && (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          title="重新读取所有目录，适用于目录时间未更新或漏扫时"
          onClick={() => void run({ mode: 'full' })}
        >
          {!target && <RefreshCw />}完整扫描
        </Button>
      )}
    </div>
  )
}
