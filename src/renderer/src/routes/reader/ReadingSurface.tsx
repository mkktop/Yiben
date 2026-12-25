import { useEffect, useState, type ReactNode } from 'react'
import { useReaderStore } from '@/stores/reader'
export function ReadingSurface({
  children,
  showThumbs,
  onCenter
}: {
  children: ReactNode
  showThumbs: boolean
  onCenter?: () => void
}) {
  const immersive = useReaderStore((state) => state.immersive)
  const thumbs = useReaderStore((state) => state.showThumbs) && showThumbs
  const brightness = useReaderStore((state) => state.brightness)
  const warmth = useReaderStore((state) => state.warmth)
  const schedule = useReaderStore((state) => state.eyeSchedule)
  const [hour, setHour] = useState(new Date().getHours())
  useEffect(() => {
    const timer = setInterval(() => setHour(new Date().getHours()), 60000)
    return () => clearInterval(timer)
  }, [])
  const warm = schedule && hour >= 7 && hour < 20 ? 0 : warmth
  return (
    <div
      className="absolute inset-x-0"
      style={{ top: immersive ? 0 : 52, bottom: immersive ? 0 : thumbs ? 168 : 60 }}
      onClick={(event) => {
        if (
          !onCenter ||
          (event.target as HTMLElement).closest('button,a,input') ||
          window.getSelection()?.toString()
        )
          return
        const x = event.clientX / window.innerWidth
        if (x >= 0.33 && x <= 0.66) onCenter()
      }}
    >
      <div
        data-reading-surface
        className="h-full"
        style={{ filter: brightness === 1 ? undefined : `brightness(${brightness})` }}
      >
        {children}
      </div>
      {warm > 0 && (
        <div
          data-eye-overlay
          className="pointer-events-none absolute inset-0 z-10"
          style={{ background: '#ffad60', opacity: warm, mixBlendMode: 'multiply' }}
        />
      )}
    </div>
  )
}
