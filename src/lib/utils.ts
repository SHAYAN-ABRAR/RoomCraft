import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** Tailwind-aware className combiner. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Short, collision-resistant id. */
export function uid(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`
}

export const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v))

/** Is this key meant for a text field or a dialog? Sliders and radio buttons only need the arrow keys. */
export const isTyping = (e: KeyboardEvent) => !!(e.target as HTMLElement).closest('input:not([type=radio], [type=checkbox], [type=range]), textarea, select, dialog')

/** Round to n decimals without float noise. */
export const round = (v: number, decimals = 2) => {
  const f = 10 ** decimals
  return Math.round(v * f) / f
}
