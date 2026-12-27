import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react'

/** Current width and height of an element, in CSS pixels. */
export function useSize(ref: RefObject<Element | null>): [number, number] {
  const [size, setSize] = useState<[number, number]>([0, 0])
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setSize([e.contentRect.width, e.contentRect.height]))
    watch.observe(ref.current!)
    return () => watch.disconnect()
  }, [ref])
  return size
}

export const useMedia = (query: string) =>
  useSyncExternalStore(
    (tell) => {
      const m = matchMedia(query)
      m.addEventListener('change', tell)
      return () => m.removeEventListener('change', tell)
    },
    () => matchMedia(query).matches,
  )
