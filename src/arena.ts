// Mặt sàn của ván và các biến cố. Mọi thứ ngẫu nhiên sinh từ seed, nên cùng seed thì cùng diễn biến.
import { EVENTS, LAYOUT, MODES, WARN, type EventKind, type Mode } from './data.ts'

/** Biến cố đang báo trước (warn > 0) hoặc đang diễn ra; left: còn bao lâu nữa thì hết. dx, dz: hướng gió. */
export type Happening = { kind: EventKind; warn: number; left: number; dx: number; dz: number }
/** seed: null là sàn cố định, không có biến cố. next: còn bao lâu nữa tới lúc báo trước biến cố kế tiếp. */
export type Arena = { cols: number; rows: number; tiles: string[]; seed: number | null; next: number; on: Happening[] }

/** Bộ sinh số ngẫu nhiên có hạt giống (mulberry32), để trận nào cũng chạy lại được. */
export function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function createArena(mode: Mode, seed?: number): Arena {
  const { tiles, cols, rows, events } = MODES[mode]
  if (seed === undefined) return { cols, rows, tiles: [...tiles], seed: null, next: Infinity, on: [] }
  const random = rng(seed)
  // Lấy ô ở nửa đầu rồi đặt thêm ô đối xứng qua tâm sàn; chừa hàng ngoài cùng
  const spots: [number, number][] = []
  for (let z = 1; z < rows - 1; z++) for (let x = 1; x < cols - 1; x++) if (z * cols + x < (cols * rows - 1) / 2) spots.push([x, z])
  const grid = Array.from({ length: rows }, () => Array<string>(cols).fill('.'))
  for (const [kind, pairs] of Object.entries(LAYOUT[mode])) for (let n = 0; n < pairs; n++) {
    const [x, z] = spots.splice(Math.floor(random() * spots.length), 1)[0]!
    grid[z]![x] = grid[rows - 1 - z]![cols - 1 - x] = kind
  }
  return { cols, rows, tiles: grid.map(row => row.join('')), seed: Math.floor(random() * 2 ** 32), next: events.first - WARN, on: [] }
}

export const tileAt = (a: Arena, x: number, z: number): string | undefined => a.tiles[Math.floor(z)]?.[Math.floor(x)]

/** Gió đang thổi, ô/giây. */
export function windOf(a: Arena): readonly [number, number] {
  const h = a.on.find(o => o.kind === 'wind' && o.warn <= 0)
  return h ? [h.dx * EVENTS.wind.speed, h.dz * EVENTS.wind.speed] : [0, 0]
}

/** Cho thời gian của sàn trôi dt giây. */
export function runArena(a: Arena, mode: Mode, dt: number): void {
  for (const h of a.on) {
    if (h.warn > 0) h.warn = h.warn - dt < 1e-9 ? 0 : h.warn - dt
    else h.left -= dt
  }
  a.on = a.on.filter(h => h.left > 1e-9)
  a.next -= dt
  if (a.seed === null || a.next > 1e-9) return
  const random = rng(a.seed)
  const [low, high] = MODES[mode].events.gap
  a.next += low + (high - low) * random()
  const kinds = Object.keys(EVENTS) as EventKind[]
  const kind = kinds[Math.floor(random() * kinds.length)]!
  const angle = (Math.floor(random() * 8) * Math.PI) / 4
  const clean = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v)
  a.on.push({ kind, warn: WARN, left: EVENTS[kind].time, dx: clean(Math.cos(angle)), dz: clean(Math.sin(angle)) })
  a.seed = Math.floor(random() * 2 ** 32)
}
