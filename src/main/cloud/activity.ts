// 阅读期间不再发起后台目录或封面请求，已经发出的请求正常收尾。
const readers = new Set<number>()
const waiters = new Set<() => void>()

export function setReading(id: number, active: boolean): void {
  if (active) readers.add(id)
  else readers.delete(id)
  if (!readers.size) for (const resume of waiters) resume()
}

export async function waitForReader(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  while (readers.size) {
    await new Promise<void>((resolve) => {
      const resume = (): void => {
        signal?.removeEventListener('abort', resume)
        waiters.delete(resume)
        resolve()
      }
      waiters.add(resume)
      signal?.addEventListener('abort', resume, { once: true })
    })
    signal?.throwIfAborted()
  }
}
