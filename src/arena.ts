// Mặt sàn của ván và các biến cố. Mọi thứ ngẫu nhiên sinh từ seed, nên cùng seed thì cùng diễn biến.
import { CRACK, EVENTS, LAYOUT, MODES, REGROW, WARN, type CharId, type EventKind, type Mode } from './data.ts'

/** Biến cố đang báo trước (warn > 0) hoặc đang diễn ra; left: còn bao lâu nữa thì hết. dx, dz: hướng gió. Mây bão: dx là chiều trôi, dz là lệch lên hay xuống. tiles: các ô sẽ rơi khi động đất, hoặc các ô có tường. */
export type Happening = { kind: EventKind; warn: number; left: number; dx: number; dz: number; tiles: number[] }
/** seed: null là sàn cố định, không có biến cố. next: còn bao lâu nữa tới lúc báo trước biến cố kế tiếp. holes: ô đang mất (số thứ tự ô), còn bao lâu thì mọc lại. blew: hướng cơn gió trước, tính theo phần tám vòng. wear: ô nứt đã chịu bao nhiêu phần. */
export type Arena = { cols: number; rows: number; tiles: string[]; seed: number | null; next: number; on: Happening[]; last: EventKind | null; blew: number | null; holes: { tile: number; left: number }[]; wear: Record<number, number> }

/** Bộ sinh số ngẫu nhiên có hạt giống (mulberry32), để trận nào cũng chạy lại được. */
export function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Các trình duyệt có thể tính sin, cos, hypot lệch nhau ở chữ số cuối. Đấu online thì hai máy phải ra y hệt nhau,
// nên luật chơi chỉ dùng căn bậc hai (chuẩn quy định chính xác) và làm tròn sin, cos trước khi dùng.
export const dist = (x: number, z: number): number => Math.sqrt(x * x + z * z)
export const clean = (v: number): number => Math.round(v * 1e6) / 1e6 || 0
/** 8 hướng, theo phần tám vòng, bắt đầu từ +x. */
export const EIGHTHS: readonly (readonly [number, number])[] = [[1, 0], [Math.SQRT1_2, Math.SQRT1_2], [0, 1], [-Math.SQRT1_2, Math.SQRT1_2], [-1, 0], [-Math.SQRT1_2, -Math.SQRT1_2], [0, -1], [Math.SQRT1_2, -Math.SQRT1_2]]

export function createArena(mode: Mode, seed?: number): Arena {
  const { tiles, cols, rows, ring, events } = MODES[mode]
  const calm = { on: [], last: null, blew: null, holes: [], wear: {} }
  if (seed === undefined) return { cols, rows, tiles: [...tiles], seed: null, next: Infinity, ...calm }
  const random = rng(seed)
  // Lấy ô ở nửa đầu rồi đặt thêm ô đối xứng qua tâm sàn; chừa hàng ngoài cùng
  const spots: [number, number][] = []
  for (let z = 1; z < rows - 1; z++) for (let x = 1; x < cols - 1; x++) if (z * cols + x < (cols * rows - 1) / 2) spots.push([x, z])
  const grid = Array.from({ length: rows }, () => Array<string>(cols).fill('.'))
  for (const [kind, pairs] of Object.entries(LAYOUT[mode])) for (let n = 0; n < pairs; n++) {
    // Ô nứt phải xa giữa sàn và chỗ đứng lúc vào trận
    const fit = spots.filter(([x, z]) => kind !== 'n' || dist(x + 0.5 - cols / 2, z + 0.5 - rows / 2) > ring + 1.5)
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
  return !a.on.some(h => h.tiles.includes(tile) && (h.warn > 0 || h.kind === 'wall'))
}

/** Đáp xuống đây thì rơi hoặc sắp rơi: hố, ô sắp sập, ô nứt sẽ vỡ. Ngoài mép và tường thì không tính. */
export function isTrap(a: Arena, x: number, z: number, char: CharId): boolean {
  const tile = indexOf(a, x, z)
  return onGrid(a, x, z) && !isSafe(a, x, z, char) && !a.on.some(h => h.kind === 'wall' && h.tiles.includes(tile))
}

/** Các ô đang có tường. */
export const wallsOf = (a: Arena): number[] => a.on.flatMap(h => (h.kind === 'wall' && h.warn <= 0 ? h.tiles : []))

/** Đi thẳng từ điểm này tới điểm kia có vướng tường không. */
export function blocked(a: Arena, x0: number, z0: number, x1: number, z1: number): boolean {
  return wallsOf(a).some(tile => {
    const left = tile % a.cols
    const top = Math.floor(tile / a.cols)
    // Khoảng đoạn thẳng nằm trong ô, xét lần lượt từng trục
    let from = 0
    let to = 1
    for (const [p, d, low] of [[x0, x1 - x0, left], [z0, z1 - z0, top]] as const) {
      if (Math.abs(d) < 1e-9) { if (p <= low || p >= low + 1) return false; continue }
      const [near, far] = [(low - p) / d, (low + 1 - p) / d].sort((a, b) => a - b) as [number, number]
      from = Math.max(from, near)
      to = Math.min(to, far)
    }
    return from < to
  })
}

/** Từ đây nhìn theo hướng này được bao xa thì gặp tường, tối đa range. */
export function sight(a: Arena, x: number, z: number, dx: number, dz: number, range: number): number {
  for (let d = 0.25; d < range; d += 0.25) if (blocked(a, x, z, x + dx * d, z + dz * d)) return d
  return range
}

/** Phá mọi khối tường có tâm thỏa điều kiện; trả về tâm các khối vừa vỡ. */
export function smash(a: Arena, hit: (x: number, z: number) => boolean): [number, number][] {
  const broken: [number, number][] = []
  for (const h of a.on) if (h.kind === 'wall' && h.warn <= 0) h.tiles = h.tiles.filter(tile => {
    const x = (tile % a.cols) + 0.5
    const z = Math.floor(tile / a.cols) + 0.5
    if (!hit(x, z)) return true
    broken.push([x, z])
    return false
  })
  return broken
}

/** Đám mây bão: hình bầu dục che khoảng một phần ba sàn, trôi ngang từ mép này sang phía kia. */
export function cloudOf(a: Arena): { x: number; z: number; rx: number; rz: number; left: number } | null {
  const h = a.on.find(o => o.kind === 'storm')
  if (!h) return null
  const rx = a.cols * 0.3
  const k = h.warn > 0 ? 0.22 - (h.warn / WARN) * (0.22 + 0.33) : 0.22 + 0.56 * (1 - h.left / EVENTS.storm.time)
  return { x: a.cols * (h.dx >= 0 ? k : 1 - k), z: a.rows * (0.5 + 0.15 * h.dz), rx, rz: a.rows * 0.36, left: h.left }
}
/** Chỗ này có bị mây che không. */
export function hidden(a: Arena, x: number, z: number): boolean {
  const c = cloudOf(a)
  return c !== null && dist((x - c.x) / c.rx, (z - c.z) / c.rz) < 0.95
}

/** Đáp lên ô nứt; trả về có vỡ không. */
export function tread(a: Arena, x: number, z: number, char: CharId): boolean {
  const tile = indexOf(a, x, z)
  a.wear[tile] = (a.wear[tile] ?? 0) + CRACK.load[char]
  if (a.wear[tile]! < CRACK.full) return false
  a.holes.push({ tile, left: REGROW })
  return true
}

/** Vòng ô vuông quanh ô chứa điểm này, cách nó r ô; bỏ phần nằm ngoài sàn. */
export function ringAt(a: Arena, x: number, z: number, r: number): number[] {
  const tiles: number[] = []
  for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++)
    if (Math.max(Math.abs(dx), Math.abs(dz)) === r && onGrid(a, x + dx, z + dz)) tiles.push(indexOf(a, x + dx, z + dz))
  return tiles
}

/** Làm sập các ô này trong time giây; ô vốn đang mất thì giữ thời gian dài hơn. */
export function collapse(a: Arena, tiles: readonly number[], time: number): void {
  for (const tile of tiles) {
    const hole = a.holes.find(h => h.tile === tile)
    if (hole) hole.left = Math.max(hole.left, time)
    else a.holes.push({ tile, left: time })
  }
}

/** Ô này lành lại ngay, hết cả vết nứt. */
export function mend(a: Arena, tile: number): void {
  a.holes = a.holes.filter(h => h.tile !== tile)
  delete a.wear[tile]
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
  const walls = new Set(a.on.flatMap(h => (h.kind === 'wall' ? h.tiles : [])))
  const picked: number[] = []
  for (let tries = 0; picked.length < want && tries < 200; tries++) {
    const near = picked.length % 3 ? picked.at(-1)! : null // mỗi cụm tối đa 3 ô
    const step = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(random() * 4)]!
    const x = near === null ? Math.floor(random() * a.cols) : (near % a.cols) + step[0]!
    const z = near === null ? Math.floor(random() * a.rows) : Math.floor(near / a.cols) + step[1]!
    if (tileAt(a, x, z) === undefined || picked.includes(z * a.cols + x) || walls.has(z * a.cols + x)) continue
    if (mode === 'duel' && Math.abs(x + 0.5 - a.cols / 2) <= 2 && Math.abs(z + 0.5 - a.rows / 2) <= 1) continue
    if (joined(a, new Set([...a.holes.map(h => h.tile), ...picked, z * a.cols + x]))) picked.push(z * a.cols + x)
  }
  return picked
}

/** Chọn chỗ mọc tường: ô lành, cách mép ít nhất 2 ô, không bịt kín lối đi. */
function pickWalls(a: Arena, random: () => number): number[] {
  const { min, max } = EVENTS.wall
  const want = min + Math.floor(random() * (max - min + 1))
  const taken = new Set([...a.holes.map(h => h.tile), ...a.on.flatMap(h => h.tiles)])
  const picked: number[] = []
  for (let tries = 0; picked.length < want && tries < 200; tries++) {
    const x = 2 + Math.floor(random() * (a.cols - 4))
    const z = 2 + Math.floor(random() * (a.rows - 4))
    const tile = z * a.cols + x
    if (a.tiles[z]![x] === 'n' || taken.has(tile) || picked.includes(tile)) continue
    if (joined(a, new Set([...taken, ...picked, tile]))) picked.push(tile)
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
    if (h.warn === 0 && h.kind === 'quake') collapse(a, h.tiles, REGROW)
  }
  a.on = a.on.filter(h => h.left > 1e-9)
  a.next -= dt
  if (a.seed === null || a.next > 1e-9 || a.on.length >= 2) return // đang có hai biến cố thì đợi một cái tan
  const random = rng(a.seed)
  const { gap, rush } = MODES[mode].events
  const [low, high] = rush && now > rush.after ? rush.gap : gap
  a.next = low + (high - low) * random()
  const kinds = (Object.keys(EVENTS) as EventKind[]).filter(k =>
    k !== a.last && !a.on.some(h => h.kind === k) // không lặp lại biến cố vừa rồi hay đang có
    && !((k === 'quake' || k === 'wall') && !joined(a, new Set(a.holes.map(h => h.tile)))) // sàn đang bị cắt rời thì không chọn được ô nào
    && !(k === 'storm' && (a.holes.length || a.on.some(h => h.kind === 'quake'))) && !(k === 'quake' && a.on.some(h => h.kind === 'storm'))) // mây không che hố
  const kind = kinds[Math.floor(random() * kinds.length)]
  if (!kind) { a.next = 1; return } // chưa có loại nào hợp thì lát nữa thử lại
  // Cơn gió sau lệch cơn trước ít nhất một góc vuông
  const eighth = kind === 'wind' && a.blew !== null ? (a.blew + 2 + Math.floor(random() * 5)) % 8 : Math.floor(random() * 8)
  if (kind === 'wind') a.blew = eighth
  const [dx, dz] = EIGHTHS[eighth]!
  a.on.push({ kind, warn: WARN, left: EVENTS[kind].time, dx, dz, tiles: kind === 'quake' ? pickHoles(a, mode, random) : kind === 'wall' ? pickWalls(a, random) : [] })
  a.last = kind
  a.seed = Math.floor(random() * 2 ** 32)
}
