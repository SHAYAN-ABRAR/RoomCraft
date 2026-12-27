import { useRef } from 'react'

/** One undo step per gesture, taken at its first change, so a click that changes nothing leaves none. */
export function useGesture(begin?: () => void) {
  const fresh = useRef(true)
  return {
    start: () => {
      fresh.current = true
    },
    change: () => {
      if (fresh.current) begin?.()
      fresh.current = false
    },
  }
}
