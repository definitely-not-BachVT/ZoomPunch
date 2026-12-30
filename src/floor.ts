// Sàn bạt nhún: mọi tấm bạt gộp trong một lần vẽ, chỉ cập nhật đỉnh của những ô đang lõm.
import * as THREE from 'three'
import type { Arena } from './arena.ts'
import { CRACK, MODES, WARN, type Mode } from './data.ts'

const INK = '#2b2a33'
const FRAME = '#25a39c'
const EDGE = 0.1
// transparent để mọi lớp nằm chung một danh sách, vẽ đúng theo renderOrder
const LAYER = { depthTest: false, depthWrite: false, transparent: true } as const
const DEPTH = 0.7
const CELL = 512
/** n1–n3: ô nứt nhẹ tới sắp vỡ; warn: sắp rơi vì động đất; mark: sắp mọc tường; hole: hố; pit: hố có hố khác ở phía sau. */
const KINDS = ['.', 'i', 'r', 'target', 'n1', 'n2', 'n3', 'warn', 'mark', 'hole', 'pit'] as const
/** Các mốc chia lưới của một ô; bạt nằm trong khoảng 0,135–0,865. */
const CUTS = [0, 0.135, 0.26, 0.38, 0.5, 0.62, 0.74, 0.865, 1]
const N = CUTS.length

/** Độ lún theo phần thời gian đã nằm trên bạt, 0–1: xuống nhanh, đẩy lên chậm hơn. */
export const sink = (p: number): number => (p <= 0 || p >= 1 ? 0 : Math.sin(Math.PI * p ** 0.7))

const bulge = (u: number, v: number) => {
  const a = (u - 0.135) / 0.73
  const b = (v - 0.135) / 0.73
  return a <= 0 || a >= 1 || b <= 0 || b >= 1 ? 0 : (1 - (2 * a - 1) ** 2) * (1 - (2 * b - 1) ** 2)
}

function canvas(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c.getContext('2d')!
}

function toTexture(g: CanvasRenderingContext2D, anisotropy: number): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(g.canvas)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = anisotropy
  return t
}

/** Vết nứt lan dần: mỗi nhóm là một mức. */
const CRACKS = [[[0.5, 0.14, 0.42, 0.34, 0.58, 0.5, 0.44, 0.68, 0.52, 0.86]], [[0.42, 0.34, 0.16, 0.42], [0.58, 0.5, 0.84, 0.6]], [[0.44, 0.68, 0.2, 0.82], [0.5, 0.3, 0.78, 0.2]]]

/** Mọi kiểu ô nằm cạnh nhau trong một ảnh. */
function drawTiles(): CanvasRenderingContext2D {
  const g = canvas(CELL * KINDS.length, CELL)
  const plain = ['#fff8ea', '#d9cdb2']
  const mats: Record<string, string[]> = { '.': plain, n1: plain, n2: plain, n3: plain, warn: ['#ee9a8c', '#b4483a'], mark: ['#ee9a8c', '#b4483a'], i: ['#a9daf5', '#4f9fd2'], r: ['#ee9468', '#b9582f'], target: ['#f5b82e', '#b97c06'] }
  KINDS.forEach((kind, n) => {
    g.setTransform(CELL, 0, 0, CELL, n * CELL, 0)
    if (kind === 'hole' || kind === 'pit') { // nhìn xuyên xuống dưới; vách sau là cạnh của ô phía sau
      g.fillStyle = '#9fd0d5'
      g.fillRect(0, 0, 1, 1)
      if (kind === 'hole') {
        g.fillStyle = '#0c5c58'
        g.fillRect(0, 0, 1, 0.36)
        g.fillStyle = INK
        g.fillRect(0, 0.34, 1, 0.03)
      }
      g.strokeStyle = INK
      g.lineWidth = 0.05
      g.strokeRect(0, 0, 1, 1)
      return
    }
    const [mat, weave] = mats[kind] as [string, string]
    g.fillStyle = FRAME
    g.fillRect(0, 0, 1, 1)
    g.strokeStyle = INK
    g.lineWidth = 0.026
    g.fillStyle = '#154d4b'
    g.beginPath(); g.roundRect(0.045, 0.045, 0.91, 0.91, 0.13); g.fill(); g.stroke()
    // lò xo căng quanh mép
    g.strokeStyle = '#d9d6e0'
    g.lineWidth = 0.05
    g.setLineDash([0.022, 0.012])
    g.beginPath()
    for (const t of [0.28, 0.43, 0.57, 0.72]) {
      g.moveTo(t, 0.06); g.lineTo(t, 0.15); g.moveTo(t, 0.94); g.lineTo(t, 0.85)
      g.moveTo(0.06, t); g.lineTo(0.15, t); g.moveTo(0.94, t); g.lineTo(0.85, t)
    }
    g.stroke()
    g.setLineDash([])
    g.strokeStyle = INK
    g.lineWidth = 0.026
    g.fillStyle = mat
    g.beginPath(); g.roundRect(0.135, 0.135, 0.73, 0.73, 0.09); g.fill(); g.stroke()
    g.strokeStyle = weave
    g.globalAlpha = 0.45
    g.lineWidth = 0.012
    g.beginPath()
    for (const t of [0.281, 0.427, 0.573, 0.719]) { g.moveTo(t, 0.15); g.lineTo(t, 0.85); g.moveTo(0.15, t); g.lineTo(0.85, t) }
    g.stroke()
    g.globalAlpha = 1
    if (kind === 'i') {
      g.strokeStyle = '#ffffff'
      g.lineWidth = 0.06
      g.lineCap = 'round'
      g.beginPath(); g.moveTo(0.22, 0.58); g.lineTo(0.5, 0.25); g.moveTo(0.45, 0.76); g.lineTo(0.76, 0.4); g.stroke()
      g.lineCap = 'butt'
    }
    const level = kind === 'warn' ? 3 : kind.startsWith('n') ? Number(kind[1]) : 0
    g.lineJoin = 'round'
    for (const [color, width] of [['#ffffff', 0.1], [INK, 0.052]] as const) {
      g.strokeStyle = color
      g.lineWidth = width
      g.beginPath()
      for (const line of CRACKS.slice(0, level).flat()) for (let k = 0; k < line.length; k += 2) (k ? g.lineTo(line[k]!, line[k + 1]!) : g.moveTo(line[k]!, line[k + 1]!))
      g.stroke()
    }
    if (kind === 'warn' || kind === 'mark') {
      g.strokeStyle = '#ffffff'
      g.lineWidth = 0.08
      g.setLineDash([0.16, 0.09])
      g.strokeRect(0.05, 0.05, 0.9, 0.9)
      g.setLineDash([])
    }
    if (kind === 'r') {
      g.fillStyle = INK
      for (const x of [0.28, 0.5, 0.72]) for (const y of [0.28, 0.5, 0.72]) { g.beginPath(); g.arc(x, y, 0.048, 0, 7); g.fill() }
    }
  })
  return g
}

/** Cạnh trước: hai thanh khung và hàng lò xo ở giữa, lặp theo từng ô. */
function drawFront(): CanvasRenderingContext2D {
  const g = canvas(256, 180)
  g.fillStyle = '#1a4a4b'; g.fillRect(0, 0, 256, 180)
  g.lineJoin = 'round'
  for (const [color, width] of [[INK, 20], ['#d9d6e0', 9]] as const) {
    g.strokeStyle = color
    g.lineWidth = width
    for (const x of [69, 187]) {
      g.beginPath()
      for (let k = 0; k <= 5; k++) g.lineTo(x + (k % 2 ? 28 : -28), 46 + k * 18)
      g.stroke()
    }
  }
  g.fillStyle = '#127a75'; g.fillRect(0, 0, 256, 41); g.fillRect(0, 139, 256, 41)
  g.fillStyle = INK; g.fillRect(0, 37, 256, 8); g.fillRect(0, 135, 256, 8); g.fillRect(0, 172, 256, 8)
  return g
}

type Dent = { depth: number; hold: number; t: number }

export class Floor {
  readonly group = new THREE.Group()
  private readonly geometry = new THREE.BufferGeometry()
  private readonly dents = new Map<number, Dent>()
  /** Các ô đang tô vàng. */
  private targets = new Set<number>()

  private readonly mode: Mode
  private tiles: readonly string[]
  /** Những ô đang khác mặt sàn gốc: nứt thêm, sắp rơi, hố. */
  private odd = new Map<number, number>()
  /** Ô đang báo trước, và còn bao lâu; shake: ô sắp rơi thì rung, ô sắp mọc tường thì không. */
  private readonly alert = new Map<number, { warn: number; shake: boolean }>()

  constructor(mode: Mode, anisotropy: number) {
    this.mode = mode
    this.tiles = MODES[mode].tiles
    const { cols, rows } = MODES[mode]
    const flat = (w: number, d: number, color: string, order: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color, ...LAYER }))
      m.rotation.x = -Math.PI / 2
      m.position.set(cols / 2, 0, rows / 2)
      m.renderOrder = order
      this.group.add(m)
      return m
    }
    flat(cols + 2 * EDGE + 0.1, rows + 2 * EDGE + 0.1, INK, 2)
    flat(cols + 2 * EDGE, rows + 2 * EDGE, FRAME, 3)

    const map = toTexture(drawFront(), anisotropy)
    map.wrapS = THREE.RepeatWrapping
    map.repeat.x = cols
    const front = new THREE.Mesh(new THREE.PlaneGeometry(cols + 2 * EDGE + 0.1, DEPTH), new THREE.MeshBasicMaterial({ map, ...LAYER }))
    front.position.set(cols / 2, -DEPTH / 2, rows + EDGE + 0.05)
    front.renderOrder = 1
    this.group.add(front)

    const count = cols * rows * N * N
    const position = new Float32Array(count * 3)
    const uv = new Float32Array(count * 2)
    const index: number[] = []
    for (let t = 0; t < cols * rows; t++) for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) {
      const k = (t * N + b) * N + a
      position[k * 3] = (t % cols) + CUTS[a]!
      position[k * 3 + 2] = Math.floor(t / cols) + CUTS[b]!
      if (a < N - 1 && b < N - 1) index.push(k, k + N, k + 1, k + 1, k + N, k + N + 1)
    }
    this.geometry.setAttribute('position', new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage))
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    this.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage))
    this.geometry.setIndex(index)
    for (let t = 0; t < cols * rows; t++) this.paint(t, this.kind(t))
    const mats = new THREE.Mesh(this.geometry, new THREE.MeshBasicMaterial({ map: toTexture(drawTiles(), anisotropy), vertexColors: true, ...LAYER }))
    mats.frustumCulled = false
    mats.renderOrder = 4
    this.group.add(mats)
  }

  private kind(tile: number): number {
    const { cols } = MODES[this.mode]
    const base = this.tiles[Math.floor(tile / cols)]![tile % cols]
    return this.odd.get(tile) ?? KINDS.indexOf(base === 'n' ? 'n1' : (base as '.'))
  }

  /** Cập nhật ô nứt, ô sắp rơi và hố. doomed: ô sắp bị một chiêu làm sập, và còn mấy giây. Trả về những ô vừa rơi xuống. */
  sync(a: Arena, doomed: ReadonlyMap<number, number>): number[] {
    const odd = new Map<number, number>()
    for (const [tile, wear] of Object.entries(a.wear)) odd.set(Number(tile), KINDS.indexOf(wear < CRACK.full / 2 ? 'n2' : 'n3'))
    for (const tile of this.alert.keys()) this.shape(tile, () => 0, 1)
    this.alert.clear()
    for (const h of a.on) if (h.warn > 0) for (const tile of h.tiles) {
      const shake = h.kind === 'quake'
      odd.set(tile, KINDS.indexOf(shake ? 'warn' : 'mark'))
      this.alert.set(tile, { warn: h.warn, shake })
    }
    const gone = new Set(a.holes.map(h => h.tile))
    for (const [tile, left] of doomed) if (!gone.has(tile)) {
      odd.set(tile, KINDS.indexOf('warn'))
      this.alert.set(tile, { warn: Math.min(left, this.alert.get(tile)?.warn ?? left), shake: true })
    }
    for (const tile of gone) odd.set(tile, KINDS.indexOf(gone.has(tile - a.cols) ? 'pit' : 'hole'))
    const was = this.odd
    this.odd = odd
    for (const tile of new Set([...was.keys(), ...odd.keys()])) if (was.get(tile) !== odd.get(tile)) this.paint(tile, this.kind(tile))
    const pit = KINDS.indexOf('hole')
    return [...gone].filter(tile => (was.get(tile) ?? 0) < pit)
  }

  /** Trải mặt sàn của ván mới. */
  lay(tiles: readonly string[]): void {
    this.tiles = tiles
    this.targets.clear()
    this.odd.clear()
    for (const tile of this.alert.keys()) this.shape(tile, () => 0, 1)
    this.alert.clear()
    const { cols, rows } = MODES[this.mode]
    for (let t = 0; t < cols * rows; t++) this.paint(t, this.kind(t))
  }

  private paint(tile: number, kind: number): void {
    const uv = this.geometry.getAttribute('uv') as THREE.BufferAttribute
    for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) uv.setXY((tile * N + b) * N + a, (kind + CUTS[a]!) / KINDS.length, 1 - CUTS[b]!)
    uv.needsUpdate = true
  }

  /** Tô vàng những ô sắp đáp; chỉ vẽ lại ô nào đổi. */
  setTargets(spots: readonly { x: number; z: number }[]): void {
    const { cols, rows } = MODES[this.mode]
    const next = new Set(spots.filter(({ x, z }) => x >= 0 && z >= 0 && x < cols && z < rows).map(({ x, z }) => Math.floor(z) * cols + Math.floor(x))
      .filter(tile => this.kind(tile) < 3)) // ô nứt, ô sắp rơi và hố thì phải thấy rõ, không tô đè
    for (const tile of this.targets) if (!next.has(tile)) this.paint(tile, this.kind(tile))
    for (const tile of next) if (!this.targets.has(tile)) this.paint(tile, 3)
    this.targets = next
  }

  /** hold: thời gian lún, khớp với lúc nhân vật còn trên bạt. */
  dent(x: number, z: number, depth: number, hold: number): void {
    const { cols, rows } = MODES[this.mode]
    if (x < 0 || z < 0 || x >= cols || z >= rows) return
    const tile = Math.floor(z) * cols + Math.floor(x)
    if (this.kind(tile) >= KINDS.indexOf('hole')) return
    const now = this.dents.get(tile)
    if (now && now.t < now.hold && now.depth > depth) return // hai người cùng ô: giữ độ lõm lớn hơn
    this.dents.set(tile, { depth, hold, t: 0 })
  }

  /** Nhấc các điểm của một ô và nhuộm màu; red < 1 là ngả đỏ. */
  private shape(tile: number, y: (a: number, b: number) => number, red: number): void {
    const position = this.geometry.getAttribute('position') as THREE.BufferAttribute
    const color = this.geometry.getAttribute('color') as THREE.BufferAttribute
    for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) {
      const k = (tile * N + b) * N + a
      position.setY(k, y(CUTS[a]!, CUTS[b]!))
      color.setXYZ(k, 1, red, red)
    }
    position.needsUpdate = color.needsUpdate = true
  }

  update(dt: number, reduced: boolean): void {
    // Nhấp nháy và lắc nhanh dần cho tới lúc rơi: mắt bắt chuyển động nhanh hơn bắt màu
    for (const [tile, { warn, shake }] of this.alert) {
      const t = WARN - warn
      const beat = reduced ? 1 : 0.5 - 0.5 * Math.cos(2 * Math.PI * (1.2 * t + 0.9 * t * t))
      const tip = reduced || !shake ? 0 : Math.sin(t * 38 + tile) * (0.05 + 0.06 * t)
      this.shape(tile, (a, b) => tip * (a - 0.5) * 2 + tip * (b - 0.5), 1 - 0.6 * beat)
    }
    if (this.dents.size === 0) return
    const position = this.geometry.getAttribute('position') as THREE.BufferAttribute
    const color = this.geometry.getAttribute('color') as THREE.BufferAttribute
    for (const [tile, d] of this.dents) {
      d.t += dt
      // Lõm rồi đẩy lên trong lúc lún, sau đó vồng quá mức và rung tắt dần trong 0,24 giây
      const k = (d.t - d.hold) / 0.24
      const y = k >= 1 ? 0 : k < 0 ? -d.depth * sink(d.t / d.hold) : d.depth * 0.5 * Math.sin(k * 2 * Math.PI) * (1 - k)
      for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) {
        const k = (tile * N + b) * N + a
        const v = bulge(CUTS[a]!, CUTS[b]!) * y
        const shade = 1 + Math.max(-0.3, Math.min(0, v)) * 1.9
        position.setY(k, v)
        color.setXYZ(k, shade, shade, shade)
      }
      if (k >= 1) this.dents.delete(tile)
    }
    position.needsUpdate = true
    color.needsUpdate = true
  }
}
