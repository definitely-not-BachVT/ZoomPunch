// Mặt sàn của ván và các biến cố. Mọi thứ ngẫu nhiên sinh từ seed, nên cùng seed thì cùng diễn biến.
import { CRACK, EVENTS, LAYOUT, MODES, REGROW, WARN, type CharId, type EventKind, type Mode } from './data.ts'

/** Biến cố đang báo trước (warn > 0) hoặc đang diễn ra; left: còn bao lâu nữa thì hết. dx, dz: hướng gió. tiles: các ô sẽ rơi khi động đất. */
export type Happening = { kind: EventKind; warn: number; left: number; dx: number; dz: number; tiles: number[] }
/** seed: null là sàn cố định, không có biến cố. next: còn bao lâu nữa tới lúc báo trước biến cố kế tiếp. holes: ô đang mất (số thứ tự ô), còn bao lâu thì mọc lại. wear: ô nứt đã chịu bao nhiêu phần. */
export type Arena = { cols: number; rows: number; tiles: string[]; seed: number | null; next: number; on: Happening[]; last: EventKind | null; holes: { tile: number; left: number }[]; wear: Record<number, number> }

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
  const { tiles, cols, rows, ring, events } = MODES[mode]
  const calm = { on: [], last: null, holes: [], wear: {} }
  if (seed === undefined) return { cols, rows, tiles: [...tiles], seed: null, next: Infinity, ...calm }
  const random = rng(seed)
  // Lấy ô ở nửa đầu rồi đặt thêm ô đối xứng qua tâm sàn; chừa hàng ngoài cùng
  const spots: [number, number][] = []
  for (let z = 1; z < rows - 1; z++) for (let x = 1; x < cols - 1; x++) if (z * cols + x < (cols * rows - 1) / 2) spots.push([x, z])
  const grid = Array.from({ length: rows }, () => Array<string>(cols).fill('.'))
  for (const [kind, pairs] of Object.entries(LAYOUT[mode])) for (let n = 0; n < pairs; n++) {
    // Ô nứt phải xa giữa sàn và chỗ đứng lúc vào trận
    const fit = spots.filter(([x, z]) => kind !== 'n' || Math.hypot(x + 0.5 - cols / 2, z + 0.5 - rows / 2) > ring + 1.5)
    const spot = fit[Math.floor(random() * fit.length)]!
    spots.splice(spots.indexOf(spot), 1)
    const [x, z] = spot
    grid[z]![x] = grid[rows - 1 - z]![cols - 1 - x] = kind
  }
  return { cols, rows, tiles: grid.map(row => row.join('')), seed: Math.floor(random() * 2 ** 32), next: events.first - WARN, ...calm }
}

const onGrid = (a: Arena, x: number, z: number) => x >= 0 && z >= 0 && x < a.cols && z < a.rows
export const indexOf = (a: Arena, x: number, z: number): number => Math.floor(z) * a.cols + Math.floor(x)
/** Loại ô ở đây; undefined: ngoài sàn hoặc ô đang mất. */
export function tileAt(a: Arena, x: number, z: number): string | undefined {
  if (!onGrid(a, x, z)) return undefined
  const tile = indexOf(a, x, z)
  return a.holes.some(h => h.tile === tile) ? undefined : a.tiles[Math.floor(z)]![Math.floor(x)]
}

/** Đáp lên ô này có sao không: hố, ô sắp rơi, và ô nứt sẽ vỡ dưới chân người này (không nói ai thì tránh mọi ô nứt). */
export function isSafe(a: Arena, x: number, z: number, char?: CharId): boolean {
  const kind = tileAt(a, x, z)
  if (kind === undefined) return false
  const tile = indexOf(a, x, z)
  if (kind === 'n' && (!char || (a.wear[tile] ?? 0) + CRACK.load[char] >= CRACK.full)) return false
  return !a.on.some(h => h.tiles.includes(tile) && h.warn > 0)
}

/** Đáp lên ô nứt; trả về có vỡ không. */
export function tread(a: Arena, x: number, z: number, char: CharId): boolean {
  const tile = indexOf(a, x, z)
  a.wear[tile] = (a.wear[tile] ?? 0) + CRACK.load[char]
  if (a.wear[tile]! < CRACK.full) return false
  a.holes.push({ tile, left: REGROW })
  return true
}

/** Các ô còn lại có liền một mảnh không. */
function joined(a: Arena, gone: ReadonlySet<number>): boolean {
  const all = a.cols * a.rows - gone.size
  let start = 0
  while (gone.has(start)) start++
  const seen = new Set([start])
  for (const t of seen) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const x = (t % a.cols) + dx
    const z = Math.floor(t / a.cols) + dz
    if (onGrid(a, x, z) && !gone.has(z * a.cols + x)) seen.add(z * a.cols + x)
  }
  return seen.size === all
}

/** Chọn vài cụm ô sẽ rơi. Không cắt rời sàn; 1 đấu 1 thì chừa vùng 5 × 3 chính giữa. */
function pickHoles(a: Arena, mode: Mode, random: () => number): number[] {
  const max = MODES[mode].events.holes
  const want = Math.ceil(max / 2) + Math.floor(random() * (Math.floor(max / 2) + 1))
  const picked: number[] = []
  for (let tries = 0; picked.length < want && tries < 200; tries++) {
    const near = picked.length % 3 ? picked.at(-1)! : null // mỗi cụm tối đa 3 ô
    const step = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(random() * 4)]!
    const x = near === null ? Math.floor(random() * a.cols) : (near % a.cols) + step[0]!
    const z = near === null ? Math.floor(random() * a.rows) : Math.floor(near / a.cols) + step[1]!
    if (tileAt(a, x, z) === undefined || picked.includes(z * a.cols + x)) continue
    if (mode === 'duel' && Math.abs(x + 0.5 - a.cols / 2) <= 2 && Math.abs(z + 0.5 - a.rows / 2) <= 1) continue
    if (joined(a, new Set([...a.holes.map(h => h.tile), ...picked, z * a.cols + x]))) picked.push(z * a.cols + x)
  }
  return picked
}

/** Độ cao cú nảy nhân lên chừng này vì động đất. */
export const hopOf = (a: Arena): number => (a.on.some(h => h.kind === 'quake' && h.warn <= 0) ? EVENTS.quake.hop : 1)

/** Gió đang thổi, ô/giây. */
export function windOf(a: Arena): readonly [number, number] {
  const h = a.on.find(o => o.kind === 'wind' && o.warn <= 0)
  return h ? [h.dx * EVENTS.wind.speed, h.dz * EVENTS.wind.speed] : [0, 0]
}

/** Cho thời gian của sàn trôi dt giây; now: trận đã bao lâu. */
export function runArena(a: Arena, mode: Mode, now: number, dt: number): void {
  a.holes = a.holes.filter(h => {
    h.left -= dt
    if (h.left > 1e-9) return true
    delete a.wear[h.tile]
    return false
  })
  for (const h of a.on) {
    if (h.warn <= 0) { h.left -= dt; continue }
    h.warn = h.warn - dt < 1e-9 ? 0 : h.warn - dt
    // Hết báo trước: các ô đã đánh dấu rơi xuống
    if (h.warn === 0) for (const tile of h.tiles) if (!a.holes.some(o => o.tile === tile)) a.holes.push({ tile, left: REGROW })
  }
  a.on = a.on.filter(h => h.left > 1e-9)
  a.next -= dt
  if (a.seed === null || a.next > 1e-9) return
  const random = rng(a.seed)
  const { gap, rush } = MODES[mode].events
  const [low, high] = rush && now > rush.after ? rush.gap : gap
  a.next += low + (high - low) * random()
  const kinds = (Object.keys(EVENTS) as EventKind[]).filter(k => k !== a.last) // không lặp lại biến cố vừa rồi
  const kind = kinds[Math.floor(random() * kinds.length)]!
  const angle = (Math.floor(random() * 8) * Math.PI) / 4
  const clean = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v)
  a.on.push({ kind, warn: WARN, left: EVENTS[kind].time, dx: clean(Math.cos(angle)), dz: clean(Math.sin(angle)), tiles: kind === 'quake' ? pickHoles(a, mode, random) : [] })
  a.last = kind
  a.seed = Math.floor(random() * 2 ** 32)
}
