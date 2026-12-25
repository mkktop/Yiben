import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Ellipsis } from 'lucide-react'
import { Button } from './button'

/** 保留原生按钮的 Tab 顺序，关闭后让键盘焦点回到入口。 */
export function ActionMenu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  function close() {
    setOpen(false)
    opener.current?.focus()
  }
  return (
    <div
      className="relative"
      ref={box}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.stopPropagation()
          close()
        }
      }}
    >
      <Button
        ref={opener}
        title={label}
        aria-label={label}
        aria-expanded={open}
        variant="outline"
        size="sm"
        onClick={() => setOpen(!open)}
      >
        <Ellipsis />
      </Button>
      {open && (
        <div
          className="absolute right-0 top-full z-30 mt-1.5 grid w-44 gap-1 rounded-xl border bg-popover p-1.5 shadow-lg [&_button]:w-full [&_button]:justify-start"
          onClick={(e) => {
            if ((e.target as Element).closest('button')) close()
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}
