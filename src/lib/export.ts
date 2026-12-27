import type { FurnitureItem, Room, Unit } from './types'
import { MATERIALS } from '@/data/materials'
import { formatArea, formatLength } from './units'

export function download(filename: string, data: string | Blob, type = 'text/plain') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Draw an SVG at twice its size into a PNG, with other values for its colour variables. */
export async function svgToPng(svg: SVGSVGElement, colors: Record<`--${string}`, string>): Promise<Blob | null> {
  const { width, height } = svg.getBoundingClientRect()
  const copy = svg.cloneNode(true) as SVGSVGElement
  copy.setAttribute('width', String(width * 2))
  copy.setAttribute('height', String(height * 2))
  copy.setAttribute('viewBox', `0 0 ${width} ${height}`)
  for (const [name, value] of Object.entries(colors)) copy.style.setProperty(name, value)
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy))
  await img.decode()
  const canvas = Object.assign(document.createElement('canvas'), { width: width * 2, height: height * 2 })
  const c = canvas.getContext('2d')!
  c.fillStyle = colors['--paper']
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.drawImage(img, 0, 0)
  return new Promise((done) => canvas.toBlob(done, 'image/png'))
}

/** Save the full design as a portable JSON project file. */
export function exportJSON(room: Room, furniture: FurnitureItem[]) {
  const data = JSON.stringify({ version: 1, room, furniture }, null, 2)
  download(`${room.name}.json`, data, 'application/json')
}

/** Shopping list as CSV, identical pieces counted together. */
export function exportBOM(furniture: FurnitureItem[], unit: Unit) {
  const rows = [
    ['Item', 'Qty', 'Width', 'Height', 'Depth', 'Material', 'Footprint'],
    ...Object.values(
      furniture.reduce<Record<string, { item: FurnitureItem; qty: number }>>((acc, f) => {
        const key = `${f.name}|${f.size.w}|${f.size.h}|${f.size.d}|${f.material}`
        if (acc[key]) acc[key].qty += 1
        else acc[key] = { item: f, qty: 1 }
        return acc
      }, {}),
    ).map(({ item, qty }) => [
      item.name,
      String(qty),
      formatLength(item.size.w, unit),
      formatLength(item.size.h, unit),
      formatLength(item.size.d, unit),
      MATERIALS[item.material].label,
      formatArea(item.size.w * item.size.d, unit),
    ]),
  ]
  // Quotes are doubled, or a size like 5' 11" would break the row.
  const csv = rows.map((r) => r.map((c) => `"${c.replaceAll('"', '""')}"`).join(',')).join('\n')
  download('Shopping list.csv', csv, 'text/csv')
}
