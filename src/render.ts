// Vẽ trận đấu từ trạng thái mô phỏng. Không quyết định luật nào.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { cloudOf, hidden, indexOf, isTrap, sight, tileAt, wallsOf, type Arena } from './arena.ts'
import { CHARACTERS, EVENTS, FLAG, MAX_STREAK, MODES, QUAKE, TIMED, WARN, type CharId, type Mode, type Slot } from './data.ts'
import { RULES } from './deathmatch.ts'
import { Floor, sink } from './floor.ts'
import { chargeOf, doomedBy, inReach, isChanneling, isDragged, isRallied, landIn, landingOf, laneOf, moveOf, perchOf, pullTime, skillOf, type Fighter, type SimEvent, type State } from './sim.ts'

const PITCH = (50 * Math.PI) / 180
const DISTANCE = 24
/** Khung hình SVG của nhân vật: chân ở gốc, 88 đơn vị là một ô. */
const ART = { x: -130, y: -190, w: 260, h: 210, tile: 88 }
/** Vũ khí: gốc ở giữa người, chĩa về +x. */
const ARM_ART = { x: -160, y: -60, w: 410, h: 120, tile: 88 }
const DUST_ART = { x: -180, y: -90, w: 360, h: 130, tile: 110 }
export const ZOOM = { min: 0.4, max: 2.5 }
/** Màu từng người theo thứ tự; người chơi luôn đứng đầu. */
/** Mọi thứ của người chơi dùng một màu, khác hẳn màu sàn. */
const YOU = '#2f8fe0'
/** Người chơi thứ hai chung máy: tím, vì đỏ đã dành cho nguy hiểm. */
const TWO = '#7a4bc0'
const OWN = [YOU, TWO] as const
export const COLORS = [YOU, '#cf3527', '#7a4bc0', '#ee8420'] as const

const urls = import.meta.glob<string>('./assets/*.svg', { eager: true, query: '?url', import: 'default' })
export const assetUrl = (name: string): string => urls[`./assets/${name}.svg`]!

type Fx = { mesh: THREE.Mesh; t: number; life: number; tick: (k: number, mesh: THREE.Mesh) => void }
type Sprite = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
/** Những dấu dưới chân của một người chơi. beat: màu vòng chân, cross: dấu ✕ ở đúng điểm sắp đáp. */
type Feet = { ring: THREE.Mesh; /** Mỗi bậc chuỗi nhịp thêm một vòng vàng. */ beats: THREE.Mesh[]; beat: THREE.MeshBasicMaterial; cross: THREE.Group; ink: THREE.MeshBasicMaterial }
type Actor = { mesh: Sprite; arm: Sprite; /** Viền sáng quanh thân và vũ khí, chỉ hai người đầu có. */ halo: THREE.Mesh[]; shadow: THREE.Mesh; pose: Slot | null; poseLeft: number; dir: [number, number]; /** Cú đấm lò xo vừa rồi dài mấy ô. */ length: number; /** Còn bao lâu nữa thả vệt gió tăng tốc. */ rush: number; since: number; trail: number; trailColor: string; /** Bị Tạ quăng: thời gian bay qua đầu, và còn lại bao lâu, bị nhấc từ chỗ lệch bao xa. */ toss: number; tossLeft: number; from: [number, number]; /** Rơi qua hố trong sàn: giữa hố đó. null: rơi ngoài mép. */ pit: [number, number] | null; /** Cú đâm vừa rồi có điện. */ zap: boolean; /** Còn bị giật điện bao lâu. */ shock: number }

/** Hình bóng một màu của tấm hình, chép lệch ra 12 phía thành viền dày. */
function haloMesh(plane: THREE.BufferGeometry, width: number, color: string): THREE.Mesh {
  const copies = Array.from({ length: 12 }, (_, n) => plane.clone().translate(Math.cos((n * Math.PI) / 6) * width, Math.sin((n * Math.PI) / 6) * width, 0))
  const material = new THREE.MeshBasicMaterial({ color, ...overlay, side: THREE.DoubleSide })
  // Lấy độ trong của hình, bỏ màu của hình
  material.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', 'diffuseColor.a *= texture2D( map, vMapUv ).a;') }
  return new THREE.Mesh(mergeGeometries(copies), material)
}

const overlay = { depthTest: false, depthWrite: false, transparent: true } as const
/**
 * Chất liệu của từng nhân vật khi nảy. squash: bẹp trong lúc lún; stretch: dài người lúc bật lên, tắt dần trong time giây;
 * sway: lắc trên đỉnh cú nảy; jolt: rung màn hình khi đáp.
 */
const FEEL: Record<CharId, { squash: number; stretch: number; time: number; sway: number; jolt: number }> = {
  bong: { squash: 0.12, stretch: -0.1, time: 0.3, sway: 0.13, jolt: 0 },
  loxo: { squash: 0.42, stretch: 0.3, time: 0.22, sway: 0, jolt: 0 },
  ta: { squash: 0.03, stretch: 0, time: 0.1, sway: 0, jolt: 0.22 },
  muc: { squash: 0.2, stretch: 0.12, time: 0.26, sway: 0.08, jolt: 0 },
  prince: { squash: 0.14, stretch: 0.1, time: 0.22, sway: 0.04, jolt: 0 },
}

/** Dáng một lúc của hoạt cảnh. tilt: ngả về hướng nhìn (radian); aim: chĩa vũ khí lên thêm; mid, reach, lift: chỗ cầm, theo đơn vị hình; turn: vũ khí quét ngang quanh người, góc trên mặt sàn; swing: vũ khí vung từ trước (0) qua đầu ra sau (π); look: thân quay hướng khác hướng đánh. */
type Pose = { body: string; look?: [number, number]; arm?: string; tilt?: number; sx?: number; sy?: number; grow?: number; aim?: number; mid?: number; reach?: number; lift?: number; turn?: number; swing?: number }

/** Lò Xo nén rồi đấm. charge: đã nén 0–1; length: cú đấm vừa rồi dài mấy ô (hình găng vẽ cho 2 ô). */
function springPose(phase: 'windup' | 'active' | 'after', k: number, t: number, charge: number, length: number): Pose {
  if (phase === 'after') return { body: 'tall', arm: 'glove', tilt: 0.25, sy: 1.08, grow: length / 2 }
  const shake = charge === 1 ? 0.03 * Math.sin(t * 60) : 0 // đầy rồi thì run lên
  const tight = phase === 'windup' ? 0.15 * k : 0.15 + 0.3 * charge
  return { body: 'butt', arm: 'glove', tilt: -0.12 - 0.12 * charge, sx: 1 + tight * 0.7 + shake, sy: 1 - tight - shake, grow: 0.32 + 0.2 * charge }
}

const CANNON = { arm: 'cannon', mid: 30, reach: 24, lift: 52, grow: 0.9 }
/**
 * Hoạt cảnh của Bông, theo bản vẽ đã duyệt. k: phần đã diễn 0–1; t: số giây đã ra đòn; after: đã ra đòn xong.
 */
function bongPose(slot: Slot, phase: 'windup' | 'active' | 'after', k: number, t: number): Pose {
  if (slot === 1) {
    if (phase !== 'windup') return { ...CANNON, body: 'oof', tilt: -0.18, aim: 0.12, reach: 8 }
    if (k < 0.33) return { ...CANNON, body: 'happy', mid: 122, reach: 14, grow: 0.3 + 0.9 * k, aim: 1.05 } // lôi ra từ trong lông
    if (k < 0.72) return { ...CANNON, body: 'oof', tilt: -0.24, aim: 0.38, grow: 1 } // to quá, suýt ngã ngửa
    return { ...CANNON, body: 'aim', grow: 0.92 + 0.05 * Math.sin(k * 60) }
  }
  if (slot === 2) {
    if (phase === 'windup') return { body: 'aim', sx: 1 + 0.22 * k, sy: 1 - 0.32 * k }
    if (phase === 'active') return { body: 'happy', arm: 'trail', mid: 48, tilt: 0.42, sx: 1.16, sy: 0.86 }
    return { body: 'happy', tilt: -0.2 } // phanh lại
  }
  if (phase === 'windup') return { body: 'suck', sx: 1 + 0.06 * k, sy: 1 + 0.06 * k }
  if (phase === 'after') return { body: 'oof', sx: 0.95, sy: 0.78 }
  const full = 1.06 + 0.1 * t // phồng dần
  const wobble = t > 3 ? 0.03 * Math.sin(t * 40) : 0
  return { body: t > 3 ? 'dizzy' : 'suck', sx: full + wobble, sy: full * 0.96 - wobble }
}

/** Hoạt cảnh Sumo kéo dài chừng này giây tính từ lúc tóm. */
const TOSS = 0.5
/** Hoạt cảnh Sumo của Tạ: dang tay hạ thấp người, ôm, rồi ngửa người quăng qua đầu. t: số giây đã ra đòn. */
function sumoPose(phase: 'windup' | 'active' | 'after', k: number, t: number): Pose {
  if (phase === 'windup') return { body: 'bare', arm: 'hug', sx: 1 + 0.12 * k, sy: 1 - 0.16 * k, tilt: 0.12 * k, swing: 0.35 * (1 - k), reach: 10 * k }
  const q = Math.min(1, t / 0.3)
  return { body: 'bare', arm: 'hug', sx: 1 - 0.06 * q, sy: 1 + 0.08 * q, tilt: 0.12 - 0.5 * q, swing: 2.7 * q, reach: 10 }
}

/** Xoay búa từ chừng này giây thì Tạ bắt đầu chóng mặt. */
const DIZZY = 2.4
/**
 * Hoạt cảnh Búa Xoay của Tạ, theo bản vẽ đã duyệt. aim: góc ngắm trên sàn; t: số giây đã xoay;
 * drop: búa khổng lồ đã đổ được bao nhiêu 0–1, null là chưa thả phím.
 */
function taPose(phase: 'windup' | 'active' | 'after', k: number, t: number, aim: number, drop: number | null, reduced: boolean): Pose {
  if (drop !== null) return { body: 'bare', tilt: drop < FALL ? -0.2 : 0.25, sy: drop < FALL ? 1.05 : 0.96 } // vươn lên gọi búa, rồi vung theo
  if (phase === 'after') return { body: 'bare', tilt: 0.25, sx: 1.06, sy: 0.92 }
  if (phase === 'windup') return { body: 'bare', arm: 'hammer', turn: aim + Math.PI - 0.5 * k, tilt: -0.16 * k }
  const turn = aim + Math.PI - 0.5 + (reduced ? 3 * t : 7 * t + 1.8 * t * t) // nhanh dần
  const dizzy = t > DIZZY
  return { body: dizzy ? 'dizzy' : 'bare', arm: 'hammer', turn, tilt: dizzy ? 0.2 * Math.sin(t * 14) : 0.06 * Math.sin(turn) }
}
/** Búa khổng lồ: hiện ra và dựng đứng tới phần này của thời gian đổ, rồi mới ngã xuống. */
const FALL = 0.55
/** Độ phóng to của búa khổng lồ, để cao khoảng 3 ô rưỡi. */
const GIANT = 2.2

/** Hoạt cảnh của Mực: lấy đà quăng, xoay một vòng trên ngọn đinh ba, giơ đinh ba tích điện. t: số giây đã nhảy. */
function mucPose(slot: Slot, phase: 'windup' | 'active' | 'after', k: number, t: number, reduced: boolean): Pose {
  if (slot === 1) return phase === 'windup' ? { body: 'lunge', arm: 'trident', mid: 62, reach: -34 * k, tilt: -0.22 * k } : { body: 'throw', tilt: 0.25 }
  if (slot === 3) return { body: 'lunge', arm: 'zap', swing: Math.PI / 2, mid: 62, grow: 0.6 + 0.4 * k, sy: 1 + 0.06 * k }
  if (t < 0.08) return { body: 'throw', tilt: 0.25 }
  if (t < 0.3) return { body: 'dance', sx: 0.92, sy: 1.1 }
  const spin = reduced ? 0 : Math.min(1, (t - 0.3) / 0.9) * Math.PI * 4 // hai vòng
  return { body: 'dance', look: [Math.sin(spin), Math.cos(spin)], tilt: 0.14 * Math.sin(t * 25), sy: 1 + 0.07 * Math.sin(t * 50) }
}

/** Hoạt cảnh của Prince: vung tay thả cờ, khoác giáp, móc giáo vào cờ (giáo dài vẽ riêng), rồi nhảy tại chỗ và dậm xuống. */
function princePose(slot: Slot, phase: 'windup' | 'active' | 'after', k: number, pulling: boolean): Pose {
  if (slot === 1) return { body: 'throw', tilt: phase === 'windup' ? -0.25 * k : 0.25 }
  if (slot === 2) return { body: 'armor', sx: 1.12, sy: 1.06 }
  if (phase === 'windup') return { body: 'lunge', tilt: 0.12 * k }
  if (phase === 'after') return { body: 'idle', sx: 1.14, sy: 0.8 }
  return pulling ? { body: 'throw', tilt: 0.3 } : { body: 'jump', look: [0, 1], sy: 1.05 } // quay mặt ra cho thấy rõ
}
/** Cờ bay từ tay Prince tới chỗ cắm mất chừng này giây; chỉ là hình, luật tính cờ đứng ngay. */
const THROW = 0.3
/** Cờ còn chừng này giây thì bắt đầu nhấp nháy. */
const FADING = 2.5
/** Mũi giáo móc vào thân cờ ở độ cao này, ô. */
const HOOK = 0.75

const isDrag = (f: Fighter) => f.act !== null && skillOf(f, f.act.slot).kind === 'drag'
/** Đòn đang hướng về đâu: lúc diễn chiêu kéo thì luôn về phía cờ, dù đang nhìn hướng khác. */
function aimOf(f: Fighter): [number, number] {
  const { act } = f
  if (!act) return [f.fx, f.fz]
  const x = act.tx - f.x
  const z = act.tz - f.z
  const d = Math.hypot(x, z)
  return isDrag(f) && act.phase === 'windup' && d > 0.1 ? [x / d, z / d] : [act.dx, act.dz]
}
/** Đang bay về cờ, tự kéo hay bị kéo: sẽ đứng ở đó. */
function hauledTo(s: State, i: number): { x: number; z: number } | null {
  const by = isDrag(s.f[i]!) && s.f[i]!.act!.phase === 'active' ? s.f[i]! : isDragged(s, i) ? s.f.find(f => isDrag(f) && f.act!.hits.includes(i))! : null
  return by && { x: by.act!.tx, z: by.act!.tz }
}
/** Các ô sắp bị cú dậm làm sập, và còn mấy giây. */
function doomedTiles(s: State): Map<number, number> {
  const all = new Map<number, number>()
  s.f.forEach((f, i) => {
    const tiles = doomedBy(s, i)
    if (!tiles.length) return
    const act = f.act!
    const windup = act.phase === 'windup'
    const left = (windup ? skillOf(f, act.slot).windup : 0) + pullTime(f, windup ? { ...act, x0: f.x, z0: f.z } : act) + QUAKE.jump - act.t
    for (const tile of tiles) all.set(tile, Math.min(left, all.get(tile) ?? left))
  })
  return all
}

/** Dáng thân và vũ khí của từng chiêu J, K, L, I. Thân có 5 góc, vũ khí xoay theo hướng đánh. */
const POSES: Record<CharId, { mid: number; moves: [body: string, arm: string | null][] }> = {
  bong: { mid: 46, moves: [['idle', 'puff'], ['aim', 'cannon'], ['happy', 'trail'], ['suck', null]] },
  loxo: { mid: 68, moves: [['butt', 'lines'], ['idle', 'glove'], ['tall', null], ['tall', 'lines']] },
  ta: { mid: 48, moves: [['noball', 'ball'], ['charge', 'lines'], ['bare', 'hug'], ['bare', 'hammer']] },
  muc: { mid: 52, moves: [['lunge', 'trident'], ['throw', null], ['dance', null], ['idle', null]] },
  prince: { mid: 50, moves: [['lunge', 'spear'], ['throw', null], ['idle', null], ['jump', null]] },
}

/** Góc vẽ gần nhất: 0 mặt trước (nhìn xuống), 2 nhìn ngang, 4 sau lưng. Hướng trái thì lật gương. */
const viewOf = (dx: number, dz: number) => Math.round(Math.atan2(Math.abs(dx), dz) / (Math.PI / 4))

/** Các nét gấp khúc bo tròn, tọa độ theo đơn vị hình; lớp sau đè lên lớp trước. Dựng một lần rồi clone. */
function strokes(lines: [number, number][][], layers: [width: number, color: string][]): THREE.Mesh {
  const parts = layers.flatMap(([w, color]) => lines.flatMap(line => line.flatMap(([x, y], n) => {
    const cap = new THREE.CircleGeometry(w / 2, 12).translate(x, -y, 0)
    if (!n) return [cap]
    const [u, v] = line[n - 1]!
    return [new THREE.PlaneGeometry(Math.hypot(x - u, y - v), w).rotateZ(Math.atan2(v - y, x - u)).translate((x + u) / 2, -(y + v) / 2, 0), cap]
  })).map(g => {
    const { r, g: green, b } = new THREE.Color(color)
    return g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position!.count }, () => [r, green, b]).flat(), 3))
  }))
  const mesh = new THREE.Mesh(mergeGeometries(parts).scale(1 / ART.tile, 1 / ART.tile, 1), new THREE.MeshBasicMaterial({ ...overlay, vertexColors: true, side: THREE.DoubleSide }))
  mesh.userData.shared = true
  return mesh
}
/** Chỗ và góc của năm tia điện quanh thân, theo đơn vị hình tính từ giữa người. */
const SPARKS = [[-66, -44, -30], [64, -50, 30], [-72, 14, -70], [70, 16, 70], [0, -108, 0]] as const
/** Đuôi cán đinh ba cách gốc hình chừng này ô, mũi giữa cách 1,5 ô. */
const HILT = 0.9

/** Các vệt gió thon dần về đuôi, viền đen lõi trắng; mỗi vệt cắt đôi để nửa xa nằm sau người. after: xoay được chừng này giây mới hiện. */
function streakParts(): { mesh: THREE.Mesh; mid: number; after: number }[] {
  const material = new THREE.MeshBasicMaterial({ ...overlay, vertexColors: true })
  const STEPS = 10
  return ([[1.75, 2.2, 0.12, 0], [1.4, 1.5, 0.12, 0.6], [1.75, 1.2, Math.PI, 1.2]] as const).flatMap(([r, long, start, after]) => [0, 0.5].map(from => {
    const position: number[] = []
    const color: number[] = []
    const index: number[] = []
    for (const [w, tint, alpha] of [[0.13, new THREE.Color('#2b2a33'), 0.6], [0.085, new THREE.Color('#ffffff'), 1]] as const) for (let n = 0; n <= STEPS; n++) {
      const k = from + n / STEPS / 2 // 0 ở đầu búa, 1 ở đuôi vệt
      const a = start + long * k
      const half = w * (1 - 0.85 * k)
      const at = position.length / 3
      for (const q of [r - half, r + half]) { position.push(q * Math.cos(a), 0, -q * Math.sin(a)); color.push(tint.r, tint.g, tint.b, alpha * (1 - 0.8 * k)) }
      if (n < STEPS) index.push(at, at + 1, at + 3, at, at + 3, at + 2)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(color, 4))
    g.setIndex(index)
    const mesh = new THREE.Mesh(g, material)
    mesh.userData.shared = true
    return { mesh, mid: start + long * (from + 0.25), after }
  }))
}

const WALL = 1.15
/** Mặt trước của khối tường: gạch đồ chơi màu gỗ. */
function brickTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = '#c98b52'
  g.fillRect(0, 0, 256, 256)
  g.strokeStyle = '#2b2a33'
  g.lineWidth = 9
  g.beginPath()
  for (const y of [85, 171]) { g.moveTo(0, y); g.lineTo(256, y) }
  for (const [x, y] of [[128, 0], [70, 85], [186, 85], [128, 171]] as const) { g.moveTo(x, y); g.lineTo(x, y + 85) }
  g.stroke()
  g.lineWidth = 18
  g.strokeRect(0, 0, 256, 256)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** Vệt gió dọc +x: đuôi lượn nhẹ, đầu là mũi tên để đọc ngay ra chiều thổi. */
function gustShape(width: number): THREE.BufferGeometry {
  const at = (k: number): [number, number] => [k * 1.8, 0.2 * Math.sin(k * Math.PI * 2) * (1 - k)]
  const STEPS = 28
  const side = (sign: number) => Array.from({ length: STEPS + 1 }, (_, n) => {
    const k = n / STEPS
    const [x, y] = at(k)
    const [u, v] = at(k + 0.001)
    const d = Math.hypot(u - x, v - y) || 1
    const w = (sign * width * Math.min(1, 0.25 + k * 2)) / 2 // đuôi thon lại
    return new THREE.Vector2(x - ((v - y) / d) * w, y + ((u - x) / d) * w)
  })
  const rim = width / 2
  const head = [[1.78 - rim, 0.24 + rim], [2.2 + rim * 1.5, 0], [1.78 - rim, -0.24 - rim]].map(([x, y]) => new THREE.Vector2(x!, y!))
  return new THREE.ShapeGeometry(new THREE.Shape([...side(1), ...head, ...side(-1).reverse()])).rotateX(-Math.PI / 2)
}

/** Khoảng cách từ gốc hình giáo tới chỗ móc, theo đơn vị hình. */
const SPEAR_HOOK = 110
/** Một đoạn của hình vũ khí, từ from tới to theo chiều dài; root: điểm nằm ở gốc. */
function slice(from: number, to: number, root: number): THREE.BufferGeometry {
  const { x, w, h, tile } = ARM_ART
  const g = new THREE.PlaneGeometry((to - from) / tile, h / tile).translate(((from + to) / 2 - root) / tile, 0, 0)
  const uv = g.getAttribute('uv') as THREE.BufferAttribute
  for (let n = 0; n < uv.count; n++) uv.setX(n, (from - x + uv.getX(n) * (to - from)) / w)
  return g
}

const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)

export class View {
  zoom = 1
  focusOn = true
  reduced = false
  private lite = false
  /** Cỡ khung vẽ, điểm ảnh CSS. */
  private readonly size = new THREE.Vector2(1, 1)
  /** Đẩy sân sang phải, dùng ở màn hình chính. Tỉ lệ theo chiều ngang. */
  shift = 0

  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(28, 1, 1, 80)
  private readonly textures = new Map<string, THREE.Texture>()
  private mode: Mode = 'duel'
  private floor!: Floor
  private readonly floors = new Map<Mode, Floor>()
  private readonly under: THREE.Mesh
  private readonly actors: Actor[] = []
  private readonly feet: Feet[]
  private readonly arrows: THREE.Group[] = []
  private readonly rings: THREE.Mesh[] = []
  private readonly fx: Fx[] = []
  private readonly live = new THREE.Group()
  private readonly plane: THREE.BufferGeometry
  private readonly armPlane: THREE.BufferGeometry
  private readonly dustPlane: THREE.BufferGeometry
  private readonly spare: THREE.MeshBasicMaterial[] = []
  private readonly disc = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2)
  /** Vệt gió của búa xoay, dựng sẵn một lần: tạo mới mỗi khung hình thì giật. */
  private readonly streakParts = streakParts()
  private readonly spark = strokes([[[-4, -15], [5, -4], [-4, 1], [4, 15]]], [[11, '#2b2a33'], [5.5, '#b8fff4']])
  /** Vệt gió sau đuôi đinh ba đang bay. */
  private readonly wake = strokes([[[-128, -20], [-174, -20]], [[-120, 0], [-198, 0]], [[-128, 20], [-174, 20]]], [[15, '#2b2a33'], [8, '#ffffff']])
  /** Chất liệu của các hình dùng lại mỗi khung hình, theo tên hình. */
  private readonly paints = new Map<string, THREE.MeshBasicMaterial>()
  /** Giáo cắt đôi: nửa có tay ở lại với Prince, nửa móc gai bay tới cờ, gốc ở chỗ móc. */
  private readonly spear = { hand: slice(-20, 52, 0), head: slice(52, 170, SPEAR_HOOK) }
  /** Lá cờ của từng người. */
  private readonly flagArt: Sprite[] = []
  /** Vòng quanh cờ, giữ lại tới khi cờ đổi chỗ: dựng lại mỗi khung hình thì card đồ họa quá tải, trận online chậm hẳn. */
  private readonly zones = new Map<string, { at: string; geometry: THREE.BufferGeometry }>()
  /** Khối tường đang đứng, theo số thứ tự ô. */
  private readonly walls = new Map<number, { group: THREE.Group; sides: THREE.Mesh[] }>()
  private readonly bricks = brickTexture()
  private readonly cloud = new THREE.Group()
  /** Mép sàn vẽ lại trên mây, để luôn biết đâu là chỗ rơi. */
  private readonly rim = new THREE.Group()
  /** Từng người chơi có sắp đáp vào hố, ô sắp rơi hoặc ô nứt sắp vỡ không. */
  readonly danger = [false, false]
  /** Sắp chỉ chỗ cho người chơi: vào trận hoặc vừa hồi sinh. */
  private beacon = false
  private readonly look = { x: MODES.duel.cols / 2, z: MODES.duel.rows / 2, zoom: 1 }
  private focus: { who: number; left: number } | null = null
  private shake = 0
  /** Còn bao lâu nữa thả thêm một vệt gió. */
  private gust = 0
  private readonly gustParts = [gustShape(0.27), gustShape(0.14)]

  private constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.setClearColor(0, 0)
    const art = (a: typeof ART) => new THREE.PlaneGeometry(a.w / a.tile, a.h / a.tile).translate((a.x + a.w / 2) / a.tile, -(a.y + a.h / 2) / a.tile, 0)
    this.plane = art(ART)
    this.armPlane = art(ARM_ART)
    this.dustPlane = art(DUST_ART)

    this.under = this.flat(this.disc, '#9fd0d5', 0, 1)
    this.scene.add(this.under, this.live)
    this.setArena('duel')

    this.feet = OWN.map(() => {
      const beat = new THREE.MeshBasicMaterial({ ...overlay })
      const ink = new THREE.MeshBasicMaterial({ ...overlay })
      return { beat, ink, ring: this.footRing(beat, 1.35), beats: this.beatRings(), cross: this.landingCross(ink) }
    })
    this.buildCloud()
  }

  private beatRings(): THREE.Mesh[] {
    return [0.82, 0.97, 1.12].map(r => {
      const m = this.flat(new THREE.RingGeometry(r, r + 0.13, 48).rotateX(-Math.PI / 2), '#2b2a33', 6.1, 1)
      m.add(this.flat(new THREE.RingGeometry(r + 0.025, r + 0.105, 48).rotateX(-Math.PI / 2), '#f5b82e', 6.2, 1))
      this.scene.add(m)
      return m
    })
  }

  private landingCross(ink: THREE.MeshBasicMaterial): THREE.Group {
    const group = new THREE.Group()
    for (const [w, material, order] of [[0.27, new THREE.MeshBasicMaterial({ color: '#ffffff', ...overlay }), 9.2], [0.15, ink, 9.3]] as const) for (const turn of [1, -1]) {
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.72 + w, w).rotateX(-Math.PI / 2), material)
      bar.rotation.y = (turn * Math.PI) / 4
      bar.renderOrder = order
      group.add(bar)
    }
    this.scene.add(group)
    return group
  }

  /** Vòng dưới chân, viền đen. */
  /** size: vòng của người chơi to hơn, dày hơn, viền trắng. */
  private footRing(material: THREE.MeshBasicMaterial, size = 1): THREE.Mesh {
    const own = size > 1
    const ring = this.flat(new THREE.RingGeometry(own ? 0.46 : 0.42, own ? 0.76 : 0.58, 40).rotateX(-Math.PI / 2), own ? '#ffffff' : '#2b2a33', 6, 1)
    const inner = new THREE.Mesh(new THREE.RingGeometry(own ? 0.51 : 0.455, own ? 0.71 : 0.545, 40).rotateX(-Math.PI / 2), material)
    inner.renderOrder = 7
    ring.add(inner)
    this.scene.add(ring)
    return ring
  }

  private setArena(mode: Mode): void {
    const { cols, rows } = MODES[mode]
    this.mode = mode
    let floor = this.floors.get(mode)
    if (!floor) {
      floor = new Floor(mode, Math.min(8, this.renderer.capabilities.getMaxAnisotropy()))
      this.floors.set(mode, floor)
      this.scene.add(floor.group)
    }
    this.floor = floor
    for (const f of this.floors.values()) f.group.visible = f === floor
    this.under.scale.set(cols * 0.47, 1, 1.1)
    this.under.position.set(cols / 2, -1.6, rows + 0.6)
  }

  /** Tải và vẽ sẵn mọi hình trước khi vào game, để lần đầu ra chiêu không bị khựng. */
  static async create(canvas: HTMLCanvasElement): Promise<View> {
    const view = new View(canvas)
    await Promise.all(Object.entries(urls).filter(([p]) => !/face|crowd|cloud/.test(p)).map(async ([path, url]) => {
      const image = new Image()
      image.src = url
      await image.decode()
      const texture = new THREE.CanvasTexture(rasterize(image, path.includes('arm-') ? 1024 : 512))
      texture.colorSpace = THREE.SRGBColorSpace
      texture.anisotropy = 4
      view.renderer.initTexture(texture)
      view.textures.set(path.slice(9, -4), texture)
    }))
    view.renderer.compile(view.wake, view.camera)
    return view
  }

  /** Mũi tên hướng nằm trên mặt sàn, mũi chỉ về +x. hollow: chỉ có viền, để phân biệt mà không cần nhìn màu. */
  private arrow(color: string, hollow: boolean): THREE.Group {
    const tip = (k: number) => [[0.24, 0], [-0.17, -0.25], [-0.07, 0], [-0.17, 0.25]].map(([x, y]) => new THREE.Vector2(x! * k, y! * k))
    const layer = (k: number) => {
      const shape = new THREE.Shape(tip(k))
      if (hollow) shape.holes.push(new THREE.Path(tip(0.5)))
      return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2)
    }
    const group = new THREE.Group()
    // Lớp dưới nằm trên sàn; lớp trên mờ hơn, để vẫn thấy khi mũi tên khuất sau thân nhân vật
    for (const [order, opacity] of [[9, 1], [70, 0.75]] as const) group.add(this.flat(layer(1.65), '#ffffff', order - 0.1, opacity), this.flat(layer(1.35), '#2b2a33', order, opacity), this.flat(layer(1), color, order + 0.1, opacity))
    this.scene.add(group)
    return group
  }

  private flat(geometry: THREE.BufferGeometry, color: string, order: number, opacity: number): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
    // Dùng lại chất liệu đã thả: tạo mới mỗi khung hình thì máy yếu giật
    const material = this.spare.pop() ?? new THREE.MeshBasicMaterial({ ...overlay, userData: { flat: true } })
    material.color.set(color)
    material.opacity = opacity
    const m = new THREE.Mesh(geometry, material)
    m.renderOrder = order
    return m
  }

  private actor(): Actor {
    const sprite = (g: THREE.BufferGeometry): Sprite => new THREE.Mesh(g, new THREE.MeshBasicMaterial({ ...overlay, side: THREE.DoubleSide }))
    const mesh = sprite(this.plane)
    const arm = sprite(this.armPlane)
    const shadow = this.flat(this.disc, '#2b2a33', 8, 0.32)
    this.scene.add(mesh, arm, shadow)
    const own = OWN[this.actors.length]
    const halo = !own ? [] : [[mesh, this.plane], [arm, this.armPlane]].flatMap(([to, g]) => [[0.115, '#ffffff'], [0.075, own]].map(([w, c]) => {
      const m = haloMesh(g as THREE.PlaneGeometry, w as number, c as string)
      ;(to as Sprite).add(m)
      return m
    }))
    return { mesh, arm, halo, shadow, pose: null, poseLeft: 0, dir: [0, 1], length: 0, since: 9, rush: 0, trail: 0, trailColor: '#f5b82e', toss: 0, tossLeft: 0, from: [0, 0], pit: null, zap: false, shock: 0 }
  }

  /** Bắt đầu trận mới. duo: người thứ hai cũng là người chơi, nên mang màu tím. */
  reset(s: State, duo: boolean): void {
    const count = s.f.length
    this.setArena(s.mode)
    this.floor.lay(s.arena.tiles)
    while (this.actors.length < count) {
      const n = this.actors.length
      this.arrows.push(this.arrow(COLORS[n]!, n > 0))
      this.rings.push(this.footRing(new THREE.MeshBasicMaterial({ color: COLORS[n]!, ...overlay })))
      this.actors.push(this.actor())
    }
    this.actors.forEach((a, i) => { for (const m of [a.mesh, a.arm, a.shadow, this.arrows[i]!]) m.visible = i < count })
    if (count > 1) for (const n of [2, 5]) (this.arrows[1]!.children[n] as Sprite).material.color.set(duo ? TWO : COLORS[1])
    this.focus = null
    this.beacon = true
    this.shake = 0
    for (const f of this.fx.splice(0)) this.drop(f)
    this.actors.forEach((_, i) => this.spawn(i))
  }

  /** Vòng sáng thu nhỏ dần vào chân: "bạn ở đây". */
  private spot(p: { x: number; z: number }, color: string): void {
    for (const [from, to, tint, order] of [[0.78, 1, '#ffffff', 58], [0.83, 0.95, color, 58.1]] as const) this.add(this.flat(new THREE.RingGeometry(from, to, 48).rotateX(-Math.PI / 2), tint, order, 1), 0.9, (k, m) => {
      m.position.set(p.x, 0, p.z)
      m.scale.setScalar(this.reduced ? 1.4 : 0.8 + 4.2 * (1 - k) ** 2)
    })
  }

  /** Người này vừa hiện ra ở chỗ mới. */
  spawn(i: number): void {
    const a = this.actors[i]!
    a.poseLeft = 0
    a.since = 9
    a.pit = null
    a.shock = 0
    if (i === 0) this.beacon = true
  }

  /** Đồ họa nhẹ: vẽ ít điểm ảnh hơn, bớt bụi, vệt bay và vệt gió. Không bớt cảnh báo nào. */
  get light(): boolean { return this.lite }
  set light(on: boolean) {
    if (on === this.lite) return
    this.lite = on
    this.resize(this.size.x, this.size.y)
  }

  resize(width: number, height: number): void {
    this.size.set(width, height)
    this.renderer.setPixelRatio(Math.min(this.lite ? 1 : 2, window.devicePixelRatio))
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
  }

  /** Lia tới người chắc chắn sắp rơi. */
  focusFall(who: number): void {
    if (this.focusOn && !this.reduced) this.focus = { who, left: 2.5 }
  }
  get focusing(): boolean { return this.focus !== null }

  handle(e: SimEvent, s: State): void {
    const f = s.f[e.who]!
    const a = this.actors[e.who]!
    if (e.type === 'fall') {
      if (this.focus) this.focus.left = Math.max(this.focus.left, 1.2)
      const inside = f.x >= 0 && f.z >= 0 && f.x < s.arena.cols && f.z < s.arena.rows
      a.pit = inside ? [Math.floor(f.x) + 0.5, Math.floor(f.z) + 0.5] : null
      return
    }
    const c = CHARACTERS[f.char]
    if (e.type === 'land') {
      a.since = 0
      this.floor.dent(e.x, e.z, this.depth(c.dent), c.dwell)
      if (c.dust === 3 && !this.reduced) {
        for (const x of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || z) this.floor.dent(e.x + x, e.z + z, x && z ? 0.06 : 0.12, c.dwell)
      }
      this.shake = Math.max(this.shake, FEEL[c.id].jolt)
      this.dust(e.x, e.z, c.dust, tileAt(s.arena, e.x, e.z) === 'i')
    } else if (e.type === 'bump') {
      this.burst(f, false)
      this.shake = Math.max(this.shake, 0.4)
    } else if (e.type === 'smash') {
      this.rubble(e.x, e.z)
      this.shake = Math.max(this.shake, 1)
    } else if (e.type === 'timed') {
      this.blast(e.x, e.z, 0.9)
    } else if (e.type === 'stick') {
      this.stuck(e)
    } else if (e.type === 'strike') {
      const skill = skillOf(f, e.slot)
      if (skill.kind === 'dance') { this.ink(e.x, e.z, skill.splash!.range); return } // múa xong rồi, chỉ còn cú đáp
      a.zap = e.zap === true
      a.pose = e.slot
      a.dir = [e.dx, e.dz]
      a.length = e.length ?? 0
      a.poseLeft = Math.max(0.24, skill.kind === 'dash' ? skill.active + 0.1 : 0, skill.kind === 'throw' ? TOSS : 0, c.id === 'bong' && e.slot ? 0.4 : 0)
      if (skill.kind === 'flag') for (const g of s.flags) if (g.owner === e.who) this.dust(g.x, g.z, 2, false, THROW)
      if (skill.kind === 'guard') this.blast(e.x, e.z, 1.2)
      if (skill.kind === 'drag') { this.blast(e.x, e.z, QUAKE.ring + 0.8); this.dust(e.x, e.z, 3, false); this.shake = 1.6 }
      if (skill.recoil) { this.airRings(e, f.y, sight(s.arena, e.x, e.z, e.dx, e.dz, skill.range)); this.shake = Math.max(this.shake, 0.6) }
      if (skill.kind === 'channel' || skill.kind === 'leap') this.blast(e.x, e.z, skill.range)
      if (skill.kind === 'spin') this.crash(e, e.length!, s.arena)
      if (skill.kind === 'leap') { this.dust(e.x, e.z, 3, false); this.shake = 1 }
    } else if (e.type === 'hit') {
      this.burst(f, e.timed > 0)
      if (skillOf(s.f[e.by]!, e.slot).kind === 'throw') {
        a.toss = a.tossLeft = landIn(f)
        a.from = [a.mesh.position.x - f.x, a.mesh.position.z - f.z]
      }
      if (skillOf(s.f[e.by]!, e.slot).kind === 'empower') a.shock = f.stun
      a.trailColor = e.slot === 3 ? '#cf3527' : '#f5b82e'
      if (e.slot === 3) this.shake = 1
    }
  }

  /** players: mấy người đầu danh sách là người chơi; 0 là máy đấu với nhau ở màn hình chính. */
  render(s: State, prev: State, alpha: number, dt: number, players: number): void {
    for (const m of [...this.live.children] as THREE.Mesh[]) this.free(m)
    this.live.clear()
    const at = s.f.map((f, i) => {
      const p = prev.f[i]!
      return { x: p.x + (f.x - p.x) * alpha, y: p.y + (f.y - p.y) * alpha, z: p.z + (f.z - p.z) * alpha }
    })
    s.f.forEach((f, i) => this.drawActor(s, f, this.actors[i]!, at[i]!, i, dt))
    this.actors.forEach((a, i) => a.halo.forEach((m, n) => {
      m.visible = i < players
      const owner = n < 2 ? a.mesh : a.arm
      const material = m.material as THREE.MeshBasicMaterial
      if (!material.map) material.needsUpdate = true
      material.map = owner.material.map
      // Viền nằm dưới cả thân lẫn vũ khí, trắng dưới xanh
      m.renderOrder = a.mesh.renderOrder - 0.08 + (n % 2) * 0.01
    }))
    if (players && this.beacon) { this.beacon = false; at.slice(0, players).forEach((p, i) => this.spot(p, OWN[i]!)) }
    s.f.forEach((f, i) => {
      const g = this.arrows[i]!
      g.visible = !f.falling && !f.stun && (i < players || !hidden(s.arena, f.x, f.z))
      const [dx, dz] = aimOf(f)
      const far = Math.max(1, 0.8 / this.look.zoom) // nhìn xa thì phóng to để còn thấy
      const size = far * (f.act?.phase === 'windup' ? 1.45 : 1)
      const r = 0.88 + 0.25 * (size - 1) + (dz < 0 ? dz * dz : 0) // chỉ lên thì đẩy ra xa, kẻo khuất sau người
      g.position.set(at[i]!.x + dx * r, 0, at[i]!.z + dz * r)
      g.rotation.y = Math.atan2(-dz, dx)
      g.scale.setScalar(size)
      // Đấu nhiều người thì ai cũng có vòng chân màu riêng; người chơi đã có vòng báo nhịp
      const ring = this.rings[i]!
      ring.visible = this.mode === 'deathmatch' && !f.falling && i >= players
      ring.position.set(at[i]!.x, 0, at[i]!.z)
    })
    for (let i = s.f.length; i < this.rings.length; i++) this.rings[i]!.visible = false
    this.telegraphs(s, at, players)
    this.slams(s)
    this.darts(s, prev, alpha, players)
    this.flags(s, at, players)
    this.wind(s.arena, dt)
    this.drawWalls(s.arena)
    this.drawCloud(s, players)

    const doomed = doomedTiles(s)
    const spots: { x: number; z: number }[] = []
    this.feet.forEach(({ ring, beats, beat, cross, ink }, i) => {
      const me = s.f[i]!
      ring.visible = i < players && !me.falling
      this.danger[i] = cross.visible = false
      beats.forEach((m, n) => { m.visible = ring.visible && n < me.streak; m.position.set(at[i]!.x, 0, at[i]!.z) })
      if (!ring.visible) return
      ring.position.set(at[i]!.x, 0, at[i]!.z)
      const air = landIn(me)
      const left = me.rest + air
      // Đường đi tới lúc đáp: phần tự lái cộng phần bị đẩy; lúc lún vào bạt thì phần bị đẩy tạm dừng
      const drift = (n: 'x' | 'z') => {
        const k = n === 'x' ? me.kx : me.kz
        const v = s.t > prev.t && s.t - prev.t < 0.05 ? (me[n] - prev.f[i]![n]) / (s.t - prev.t) - (me.rest > 0 ? 0 : k) : 0
        return v * left + k * air
      }
      const hauled = hauledTo(s, i)
      const perch = landingOf(me) ?? hauled
      const x = perch?.x ?? me.x + drift('x')
      const z = perch?.z ?? me.z + drift('z')
      const danger = this.danger[i] = !hauled && (isTrap(s.arena, x, z, me.char) || (tileAt(s.arena, x, z) !== undefined && doomed.has(indexOf(s.arena, x, z))))
      // Vòng chân sáng lên đúng lúc bấm nhún được, để quen nhịp; sắp đáp vào chỗ rơi thì đỏ
      beat.color.set(!me.stun && !perch && (left <= TIMED.window || me.since <= TIMED.window) ? '#f5b82e' : danger ? '#cf3527' : OWN[i]!)
      if (me.act?.phase === 'active' && !perch) return
      spots.push({ x, z })
      cross.visible = true
      cross.position.set(x, 0, z)
      const out = x < 0 || z < 0 || x >= s.arena.cols || z >= s.arena.rows
      ink.color.set(danger || out ? '#cf3527' : OWN[i]!)
    })
    this.floor.setTargets(spots)

    for (const tile of this.floor.sync(s.arena, doomed)) this.crumble(tile % s.arena.cols + 0.5, Math.floor(tile / s.arena.cols) + 0.5)
    if (dt && s.arena.on.some(h => h.kind === 'quake' && h.warn <= 0)) this.shake = Math.max(this.shake, 0.6 + Math.random() * 0.7)
    this.floor.update(dt, this.reduced)
    for (let n = this.fx.length - 1; n >= 0; n--) {
      const f = this.fx[n]!
      f.t += dt
      if (f.t >= f.life) { this.drop(f); this.fx.splice(n, 1) } else f.tick(f.t / f.life, f.mesh)
    }
    this.moveCamera(at, players, s.f[0].falling, dt)
    this.renderer.render(this.scene, this.camera)
  }

  /** Vị trí trên màn hình (điểm ảnh CSS), để đặt chữ và nhãn. */
  project(x: number, y: number, z: number): { x: number; y: number } {
    const v = new THREE.Vector3(x, y, z).project(this.camera)
    const { x: w, y: h } = this.size
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h }
  }

  get info() { return this.renderer.info }

  /** Giảm chuyển động: ai cũng chỉ lõm nhẹ. */
  private depth(dent: number): number { return this.reduced ? 0.05 : dent }

  private drawActor(s: State, f: Fighter, a: Actor, at: { x: number; y: number; z: number }, i: number, dt: number): void {
    const slam = s.slams.find(w => w.owner === i)
    a.poseLeft = Math.max(0, a.poseLeft - dt)
    a.tossLeft = f.falling ? 0 : Math.max(0, a.tossLeft - dt)
    a.shock = Math.max(0, a.shock - dt)
    let p = at
    if (a.tossLeft) { // luật nhấc ngay và ném thấp; hình thì kéo từ chỗ bị tóm lên, vòng hẳn qua đầu Tạ
      if (Math.hypot(at.x - f.x, at.z - f.z) > 0.4) p = f // đừng nội suy qua lúc bị nhấc
      const k = 1 - a.tossLeft / a.toss
      const left = Math.max(0, 1 - k * 2.5)
      p = { x: p.x + a.from[0] * left, y: p.y + 1.3 * Math.sin(Math.PI * k), z: p.z + a.from[1] * left }
    }
    a.since += dt
    const c = CHARACTERS[f.char]
    const feel = FEEL[f.char]
    const low = f.rest > 0 ? sink(a.since / c.dwell) : 0
    const up = Math.max(0, 1 - (a.since - c.dwell) / feel.time)
    const act = f.act
    const active = act?.phase === 'active'
    // Lúc diễn: rút vũ khí ra trước, to dần và rung, rồi mới ra đòn
    const windup = act?.phase === 'windup'
    const k = windup ? Math.min(1, act.t / skillOf(f, act.slot).windup) : 0
    const drawn = windup && !['lines', null].includes(POSES[f.char].moves[act.slot]![1])
    const slot = active || drawn ? act!.slot : a.poseLeft > 0 && !windup ? a.pose : null
    const calling = !act && !f.stun && !f.falling && slam ? slam : null // vừa thả phím, búa khổng lồ đang đổ
    // Bông và Mực có hoạt cảnh riêng cho K, L, I, Tạ có cho L và I, Lò Xo có cho K; các chiêu khác dùng dáng chung
    const shown = windup ? act.slot : slot
    const [dx, dz] = act ? aimOf(f) : calling ? [calling.dx, calling.dz] : slot !== null ? a.dir : [f.fx, f.fz]
    const phase = windup ? 'windup' : active ? 'active' : 'after'
    const t = active ? act!.t : 0
    const pulling = act !== null && isDrag(f) && (windup || t < pullTime(f, act)) // giáo đang nối với cờ
    const show: Pose | null = f.char === 'bong' && shown ? bongPose(shown, phase, k, t)
      : f.char === 'muc' && shown ? mucPose(shown, phase, k, t, this.reduced)
      : f.char === 'prince' && shown ? princePose(shown, phase, k, pulling)
      : f.char === 'loxo' && shown === 1 ? springPose(phase, k, t, act ? chargeOf(skillOf(f, 1), act) : 0, a.length)
      : f.char === 'ta' && shown === 2 ? sumoPose(phase, k, TOSS - a.poseLeft)
      : f.char === 'ta' && (shown === 3 || calling) ? taPose(phase, k, t, Math.atan2(dz, dx), calling && 1 - calling.left / skillOf(f, 3).drop!, this.reduced) : null
    const [bare, arm] = show ? [show.body, show.arm ?? null] : slot === null ? [f.stun || f.falling || isDragged(s, i) ? 'hurt' : 'idle', null] : POSES[f.char].moves[slot]!
    const body = f.guard > 0 && f.char === 'prince' ? ({ idle: 'armor', lunge: 'guard' }[bare] ?? bare) : bare
    const [lx, lz] = show?.look ?? [dx, dz]
    const view = viewOf(lx, lz)
    const flip = lx < 0 ? -1 : 1
    a.mesh.material.map = this.textures.get(`${f.char}-${body}-${view}`)!
    const wind = windup && !show ? (act.slot === 0 ? 0.1 : drawn ? 0.12 * k : 0.3 * k) : 0 // lấy đà
    // Dương là bẹp, âm là dài người
    const q = (feel.squash * low - (f.rest > 0 ? 0 : feel.stretch * up * Math.min(1, p.y * 4))) * (this.reduced ? 0.4 : 1) + wind
    a.mesh.scale.set(flip * (1 + q * 0.7) * (show?.sx ?? 1), (1 - q) * (show?.sy ?? 1), 1)
    a.mesh.position.set(p.x, p.y - this.depth(c.dent) * low, p.z)
    a.mesh.quaternion.copy(this.camera.quaternion)
    // Càng gần đỉnh càng lắc, như cục bông trôi trong gió
    if (feel.sway && !this.reduced && !f.falling) a.mesh.rotateZ(Math.sin(a.since * 9) * feel.sway * Math.min(1, p.y / c.h))
    if (show?.tilt) a.mesh.rotateZ(-show.tilt * (show.turn === undefined && !show.look ? dx : 1) * (this.reduced ? 0.4 : 1))
    if (f.launched && !this.reduced && f.falling) a.mesh.rotateZ(-p.y * 0.5 * flip)
    // Rơi phía sau hoặc hai bên thì bị sàn che
    a.mesh.renderOrder = f.falling && p.z < MODES[this.mode].rows ? 0.5 : 20 + p.z * 2 + i * 0.1 + (a.tossLeft ? 3 : isDrag(f) ? 1 : 0) // người kéo cờ nổi trên người bị kéo
    a.mesh.visible = p.y > -14
    if (a.pit) { // rơi qua hố: nhỏ dần giữa hố, không đè lên các ô phía trước
      const sunk = Math.min(1, Math.max(0, -p.y / 5))
      const pull = Math.min(1, sunk * 4)
      a.mesh.position.set(p.x + (a.pit[0] - p.x) * pull, p.y * (1 - pull), p.z + (a.pit[1] - p.z) * pull)
      a.mesh.scale.multiplyScalar(1 - sunk)
      a.mesh.renderOrder = 18.9
      a.mesh.visible = sunk < 1
    }
    a.arm.visible = arm !== null && a.mesh.visible
    if (arm) {
      a.arm.material.map = this.textures.get(`arm-${arm === 'trident' && (act ? act.zap : a.zap) ? 'zap' : arm}`)!
      // Hướng trên màn hình: sàn nghiêng nên chiều sâu ngắn lại. Siêu nảy giáng thẳng xuống.
      const down = f.char === 'loxo' && slot === 3
      const turn = show?.turn
      const swing = show?.swing ?? 0
      const sx = down ? 0 : turn === undefined ? dx * Math.cos(swing) : Math.cos(turn)
      const sy = down ? -1 : Math.sin(swing) - Math.cos(swing) * (turn === undefined ? dz : Math.sin(turn)) * Math.sin(PITCH)
      const behind = turn === undefined ? (swing > Math.PI / 2 ? dz > 0 : view > 2) : Math.sin(turn) < 0
      const lift = turn === undefined && !show?.swing && view > 2 ? sy * (show?.lift ?? { bong: 30, loxo: 0, ta: 40, muc: 20, prince: 30 }[f.char]) : 0 // đánh lên thì vũ khí phải ló ra khỏi thân
      a.arm.quaternion.copy(this.camera.quaternion)
      a.arm.position.copy(a.mesh.position)
      a.arm.translateY((((show?.mid ?? POSES[f.char].mid) + lift) / ART.tile) * (1 - q))
      a.arm.translateX(((show?.reach ?? 0) / ART.tile) * sx)
      a.arm.rotateZ(Math.atan2(sy, sx) + (show?.aim ?? 0) * dx)
      const grow = show ? (show.grow ?? 1) : windup ? (0.3 + 0.35 * Math.sqrt(k)) * (1 + (this.reduced ? 0 : 0.06 * k * Math.sin(act.t * 90))) : 1
      a.arm.scale.set(Math.hypot(sx, sy) * grow, flip * (show ? grow : windup ? Math.min(1, grow * 1.35) : 1), 1)
      a.arm.renderOrder = a.mesh.renderOrder + (behind ? -0.05 : 0.05)
      if (turn !== undefined && phase === 'active') {
        this.streaks(p, turn, t)
        if (t > DIZZY) this.stars(p, a.mesh.renderOrder)
      }
    }
    if (pulling) this.hook(p, act, windup ? 1 - (1 - k) ** 2 : 1, a.mesh.renderOrder + (view > 2 ? -0.05 : 0.05))
    a.shadow.visible = !f.falling
    const r = 0.38 * (1 - 0.12 * Math.min(2, p.y))
    a.shadow.position.set(p.x, 0, p.z)
    a.shadow.scale.set(r, 1, r)

    if (f.stun && !f.falling) this.stars(p, a.mesh.renderOrder)
    if (f.shield > 0 && !f.falling) this.bubble(p, a.mesh.renderOrder, f.shield > RULES.shield)
    const perch = perchOf(f)
    if (perch) {
      const drop = this.reduced ? 0 : 1.4 * Math.max(0, 1 - t / 0.08) // cắm phập xuống
      const m = this.trident(0, 1, 20 + perch.z * 2 - 0.05)
      m.position.set(perch.x, 0, perch.z)
      m.translateX(HILT + drop)
      this.live.add(m)
      this.bubble({ ...p, y: p.y + 0.14 }, a.mesh.renderOrder - 0.5, false, 1.25) // nằm sau lưng, kẻo che mờ người đang múa
    }
    if ((f.zaps > 0 || act?.zap || a.shock > 0) && !f.falling) this.sparks(p, a.mesh.renderOrder)
    if (f.haste > 0 && !f.falling && !this.reduced) { // vệt gió nằm ngang sau lưng
      a.rush -= dt
      if (a.rush <= 0) {
        a.rush = this.lite ? 0.12 : 0.05
        const line = this.flat(new THREE.PlaneGeometry(0.86, 0.15).rotateX(-Math.PI / 2), '#2b2a33', 14.9, 1)
        line.add(this.flat(new THREE.PlaneGeometry(0.8, 0.09).rotateX(-Math.PI / 2), '#ffffff', 15, 1))
        line.position.set(p.x - f.fx * 0.7 - f.fz * (Math.random() - 0.5) * 0.9, p.y + 0.15 + Math.random() * 0.8, p.z - f.fz * 0.7 + f.fx * (Math.random() - 0.5) * 0.9)
        line.rotation.y = Math.atan2(-f.fz, f.fx)
        this.add(line, 0.28, (k, m) => m.scale.set(1 - k, 1, 1))
      }
    }
    const hot = f.streak === MAX_STREAK && !f.falling && !this.reduced // đang ở bậc nhịp cao nhất: để lại vệt vàng
    if ((f.launched || hot) && !a.pit) {
      a.trail -= dt
      if (a.trail <= 0) {
        a.trail = this.lite || !f.launched ? 0.06 : 0.025
        const dot = this.flat(new THREE.CircleGeometry(f.launched ? 0.11 : 0.16, 14), f.launched ? a.trailColor : '#f5b82e', 15, 1)
        dot.position.set(p.x, p.y + 0.5, p.z)
        this.add(dot, 0.45, (k, m) => { m.quaternion.copy(this.camera.quaternion); m.scale.setScalar(1 - k) })
      }
    }
  }

  /** Bong bóng miễn đẩy của người vừa hồi sinh. dropping: còn đang rơi xuống, vẽ thêm vòng báo chỗ đáp. */
  private bubble(p: { x: number; y: number; z: number }, order: number, dropping: boolean, size = 1): void {
    for (const [g, tint, shift, opacity] of [[new THREE.CircleGeometry(0.92, 40), '#ffffff', 0.2, 0.3], [new THREE.RingGeometry(0.92, 1.04, 40), '#2b2a33', 0.21, 1], [new THREE.RingGeometry(0.92, 1, 40), '#ffffff', 0.22, 1]] as const) {
      const m = this.flat(g, tint, order + shift, opacity)
      m.quaternion.copy(this.camera.quaternion)
      m.position.set(p.x, p.y + 0.62, p.z)
      m.scale.setScalar(size)
      this.live.add(m)
    }
    if (dropping) for (let n = 0; n < 8; n++) {
      const dash = this.flat(new THREE.RingGeometry(0.95, 1.1, 8, 1, (n * Math.PI) / 4, 0.5).rotateX(-Math.PI / 2), '#ffffff', 5.5, 1)
      dash.position.set(p.x, 0, p.z)
      this.live.add(dash)
    }
  }

  /** Vùng sắp trúng hiện trên sàn lúc diễn và đầy dần tới khi ra đòn: của bạn màu xanh dương, của máy màu đỏ. */
  private telegraphs(s: State, at: { x: number; y: number; z: number }[], players: number): void {
    s.f.forEach((f, i) => {
      const act = f.act
      if (!act) return
      const skill = moveOf(f, act)
      const channel = isChanneling(f)
      const perch = landingOf(f)
      const waiting = skill.kind === 'leap' || perch // đã xong phần diễn nhưng chưa nện xuống
      if (act.phase === 'active' && !channel && !waiting) return
      const color = i < Math.max(1, players) ? OWN[i]! : '#cf3527'
      if (['haste', 'empower', 'flag', 'guard'].includes(skill.kind) || (skill.kind === 'dance' && !perch)) return
      const k = perch ? act.t / skill.active : act.phase === 'windup' ? Math.min(1, act.t / skill.windup) : 1
      const p = perch ?? (skill.kind === 'leap' ? { x: act.tx, z: act.tz } : at[i]!)
      // Đấu nhiều người: chỉ vẽ vùng của người khác khi nó với tới gần bạn, cho đỡ rối
      if (this.mode === 'deathmatch' && players && i && Math.hypot(p.x - at[0]!.x, p.z - at[0]!.z) > skill.range + 3) return
      const [dx, dz] = aimOf(f)
      const put = (g: THREE.BufferGeometry, tint: string, order: number, opacity: number, size: number) => {
        const m = this.flat(g, tint, order, opacity)
        m.position.set(p.x, 0, p.z)
        m.rotation.y = Math.atan2(-dz, dx)
        m.scale.set(size, 1, size)
        this.live.add(m)
      }
      if (skill.half !== undefined) {
        const long = skill.kind === 'drag' ? Math.hypot(act.tx - p.x, act.tz - p.z) + 0.5 : skill.kind === 'spin' ? this.onFloor(p.x, p.z, act.dx, act.dz, laneOf(skill, act)) : sight(s.arena, p.x, p.z, act.dx, act.dz, skill.kind === 'punch' ? laneOf(skill, act) : skill.kind === 'toss' ? this.onFloor(p.x, p.z, act.dx, act.dz, skill.range) : skill.range + (skill.kind === 'dash' ? skill.half : 0))
        const strip = (length: number, grow: number) => new THREE.PlaneGeometry(length + grow, skill.half! * 2 + grow).rotateX(-Math.PI / 2).translate(length / 2, 0, 0)
        put(strip(long, 0.14), '#ffffff', 4.8, 0.7, 1)
        put(strip(long, 0), color, 5, 0.3, 1)
        if (skill.sweep && channel) put(new THREE.RingGeometry(skill.sweep!.range - 0.12, skill.sweep!.range, 48).rotateX(-Math.PI / 2), color, 5.2, 0.9, 1)
        else put(strip(long * k, 0), color, 5.1, 0.4, 1)
        return
      }
      const [from, angle] = skill.kind === 'melee' || skill.kind === 'throw' ? [-Math.PI / 3, (Math.PI * 2) / 3] : [0, Math.PI * 2]
      const area = (r: number) => new THREE.CircleGeometry(r, 40, from, angle).rotateX(-Math.PI / 2)
      const r = perch ? skill.splash!.range : skill.range
      put(area(r + 0.07), '#ffffff', 4.8, 0.7, 1)
      put(area(r), color, 5, 0.3, 1)
      if (skill.kind === 'throw') { // mũi tên chỉ ra sau lưng, nơi đối thủ sẽ bay tới
        const arrow = (grow: number) => new THREE.ShapeGeometry(new THREE.Shape([[-0.6, 0.16], [-1.5, 0.16], [-1.5, 0.42], [-2.2, 0], [-1.5, -0.42], [-1.5, -0.16], [-0.6, -0.16]].map(([x, z]) => new THREE.Vector2(-1.35 + (x! + 1.35) * (1 + grow), z! * (1 + grow * 2.5))))).rotateX(-Math.PI / 2)
        put(arrow(0.12), '#ffffff', 4.8, 0.9, 1)
        put(arrow(0), color, 5.1, 0.85, 1)
      }
      if (skill.kind === 'channel') this.vortex(at[i]!, r, channel ? 1 + act.t * 0.35 : k)
      if (!channel) { put(area(r), color, 5.1, 0.4, k); return }
      const pull = 1 - ((s.t * 1.4) % 1)
      for (const q of [pull, (pull + 0.5) % 1]) put(new THREE.RingGeometry(r * q, r * q + 0.12, 48).rotateX(-Math.PI / 2), color, 5.2, 0.9, 1)
    })
  }

  /** Vệt gió đuổi theo đầu búa đang xoay; càng nhanh càng nhiều vệt. */
  private streaks(p: { x: number; y: number; z: number }, turn: number, t: number): void {
    if (this.reduced) return
    for (const s of this.streakParts) {
      if (t < s.after) continue
      const m = s.mesh.clone()
      m.position.set(p.x, p.y + 0.4, p.z)
      m.rotation.y = -turn
      m.renderOrder = Math.sin(s.mid - turn) > 0 ? 19 + p.z * 2 : 21 + p.z * 2 // nửa xa nằm sau người
      this.live.add(m)
    }
  }

  /** Đinh ba chĩa theo hướng (sx, sy) trên màn hình; đặt vị trí sau. */
  private trident(sx: number, sy: number, order: number): Sprite {
    const m = this.piece(this.armPlane, 'arm-dart', order)
    m.rotateZ(Math.atan2(sy, sx))
    m.scale.set(Math.hypot(sx, sy), 1, 1)
    return m
  }

  /** Một tấm hình quay mặt về máy quay, chất liệu dùng chung nên không phải dọn. */
  private piece(geometry: THREE.BufferGeometry, name: string, order: number): Sprite {
    if (!this.paints.has(name)) this.paints.set(name, new THREE.MeshBasicMaterial({ map: this.textures.get(name)!, ...overlay, side: THREE.DoubleSide }))
    const m: Sprite = new THREE.Mesh(geometry, this.paints.get(name)!)
    m.userData.shared = true
    m.quaternion.copy(this.camera.quaternion)
    m.renderOrder = order
    return m
  }

  /** Giáo kéo dài từ tay Prince tới cờ. out: mũi giáo đã đi được mấy phần đường. */
  private hook(p: { x: number; y: number; z: number }, to: { tx: number; tz: number }, out: number, order: number): void {
    const up = new THREE.Vector3(0, Math.cos(PITCH), -Math.sin(PITCH))
    const back = new THREE.Vector3(0, Math.sin(PITCH), Math.cos(PITCH))
    const hand = new THREE.Vector3(p.x, p.y, p.z).addScaledVector(up, POSES.prince.mid / ART.tile)
    const way = new THREE.Vector3(to.tx, 0, to.tz).addScaledVector(up, HOOK).sub(hand)
    const [sx, sy] = [way.x, way.dot(up)]
    const long = Math.max(0.01, Math.hypot(sx, sy))
    const tip = Math.max(SPEAR_HOOK / ARM_ART.tile, long * out)
    way.divideScalar(long) // đi một ô trên màn hình
    const bar = tip - 1 // cán nối giữa hai nửa giáo
    if (bar > 0) for (const [w, tint, shift] of [[17, '#2b2a33', 0], [8, '#8a5a3b', 0.001]] as const) {
      const m = this.flat(new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0), tint, order + shift, 1)
      m.matrixAutoUpdate = false
      m.matrix.makeBasis(way.clone().multiplyScalar(bar), back.clone().cross(way).setLength(w / ART.tile), back).setPosition(hand.clone().addScaledVector(way, 0.5))
      this.live.add(m)
    }
    for (const [geometry, d] of [[this.spear.hand, 0], [this.spear.head, tip]] as const) {
      const m = this.piece(geometry, 'arm-spear', order + 0.002)
      m.position.copy(hand).addScaledVector(way, d)
      m.rotateZ(Math.atan2(sy, sx))
      if (sx < 0) m.scale.y = -1
      this.live.add(m)
    }
  }

  /** Hình tròn (from 0) hoặc vòng quanh một điểm trên sàn, cắt theo mép sàn. */
  private around(p: { x: number; z: number }, from: number, to: number, dashed = false): THREE.BufferGeometry {
    const { cols, rows } = MODES[this.mode]
    const g = (from ? new THREE.RingGeometry(from, to, 96) : new THREE.CircleGeometry(to, 96)).rotateX(-Math.PI / 2)
    const v = g.getAttribute('position') as THREE.BufferAttribute
    const inside = (x: number, at: number, max: number) => Math.min(max, Math.max(0, at + x)) - at
    for (let n = 0; n < v.count; n++) v.setXYZ(n, inside(v.getX(n), p.x, cols), 0, inside(v.getZ(n), p.z, rows))
    if (dashed) g.setIndex([...g.getIndex()!.array].filter((_, n) => Math.floor(n / 6) % 4 < 2))
    return g
  }

  /** Cờ của Prince và vòng được tăng sức quanh nó. Sắp hết giờ thì nhấp nháy. */
  private flags(s: State, at: { x: number; y: number; z: number }[], players: number): void {
    for (const g of s.flags) {
      const own = g.owner < Math.max(1, players)
      const color = own ? OWN[g.owner]! : COLORS[g.owner]!
      const since = FLAG.time - g.left
      const k = Math.min(1, since / THROW)
      const t = Math.max(0, FADING - g.left)
      const show = !t ? 1 : this.reduced ? 0.55 : 0.65 + 0.35 * Math.cos(2 * Math.PI * (1.2 * t + 0.3 * t * t))
      const lay = (from: number, to: number, tint: string, order: number, opacity: number, dashed = false) => {
        const id = `${g.owner} ${order} ${dashed}`
        const spot = [this.mode, g.x, g.z, from, to].join()
        let ring = this.zones.get(id)
        if (ring?.at !== spot) {
          ring?.geometry.dispose()
          this.zones.set(id, ring = { at: spot, geometry: this.around(g, from, to, dashed) })
          ring.geometry.userData.kept = true
        }
        const m = this.flat(ring.geometry, tint, order, opacity * show)
        m.position.set(g.x, 0, g.z)
        this.live.add(m)
      }
      if (k === 1) {
        const r = FLAG.range * Math.min(1, 0.3 + (since - THROW) * 4) // vòng loang ra lúc cờ chạm sàn
        lay(0, r, '#f5b82e', 4.3, isRallied(s, g.owner) ? 0.38 : own ? 0.2 : 0.12)
        lay(r - 0.18, r, '#2b2a33', 4.31, 0.9)
        lay(r - 0.14, r - 0.04, color, 4.32, 1)
        // Ult đã hồi mà còn xa: chỉ ra phải lại gần tới đâu
        const { range } = skillOf(s.f[g.owner]!, 3)
        if (own && s.f[g.owner]!.cds[3] <= 0 && !inReach(s, g.owner, 3)) {
          lay(range - 0.2, range, '#ffffff', 4.31, 0.9, true)
          lay(range - 0.16, range - 0.04, color, 4.32, 1, true)
        }
      }
      const m = this.flagArt[g.owner] ??= Object.assign(new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ map: this.textures.get('flag')!, ...overlay, side: THREE.DoubleSide })), { userData: { shared: true } }) as Sprite
      const from = at[g.owner]!
      m.quaternion.copy(this.camera.quaternion)
      m.position.set(from.x + (g.x - from.x) * k, (from.y + 0.6) * (1 - k) + 5 * k * (1 - k), from.z + (g.z - from.z) * k)
      if (!this.reduced) m.rotateZ(-0.6 * Math.sin(Math.PI * k) * Math.sign(g.x - from.x))
      m.scale.setScalar(0.6 + 0.4 * k)
      m.material.opacity = show
      m.renderOrder = 19.8 + m.position.z * 2
      const shadow = this.flat(this.disc, '#2b2a33', 8, 0.32 * show)
      shadow.position.set(m.position.x, 0, m.position.z)
      shadow.scale.set(0.2, 1, 0.2)
      this.live.add(m, shadow)
    }
  }

  /** Đinh ba đang bay, và phần đường nó còn bay tới. */
  private darts(s: State, prev: State, alpha: number, players: number): void {
    for (const d of s.darts) {
      const { half, range } = skillOf(s.f[d.owner]!, 1)
      const old = prev.darts.find(o => o.owner === d.owner) ?? d
      const x = old.x + (d.x - old.x) * alpha
      const z = old.z + (d.z - old.z) * alpha
      const long = sight(s.arena, x, z, d.dx, d.dz, this.onFloor(x, z, d.dx, d.dz, d.left))
      for (const [grow, tint, order, opacity] of [[0.14, '#ffffff', 4.8, 0.7], [0, d.owner < Math.max(1, players) ? OWN[d.owner]! : '#cf3527', 5, 0.5]] as const) {
        const lane = this.flat(new THREE.PlaneGeometry(long + grow, half! * 2 + grow).rotateX(-Math.PI / 2).translate(long / 2, 0, 0), tint, order, opacity)
        lane.position.set(x, 0, z)
        lane.rotation.y = Math.atan2(-d.dz, d.dx)
        this.live.add(lane)
      }
      // Luật tính trúng ở gốc, còn mũi hình vươn trước 1,5 ô: lùi hình dần kẻo thấy xuyên qua người mới trúng
      const out = range - d.left
      const back = Math.min(1, out * 0.6)
      const m = this.trident(d.dx, -d.dz * Math.sin(PITCH), 20.5 + z * 2)
      m.position.set(x - d.dx * back, 0.55 + s.f[d.owner]!.y * Math.max(0, 1 - out / 1.5), z - d.dz * back) // rời tay rồi hạ dần xuống sát sàn
      m.scale.multiplyScalar(Math.min(1, 0.3 + d.left)) // hết tầm thì nhỏ dần
      const shadow = this.flat(this.disc, '#2b2a33', 8, 0.22)
      shadow.position.set(m.position.x, 0, m.position.z)
      shadow.rotation.y = Math.atan2(-d.dz, d.dx)
      shadow.scale.set(0.8, 1, 0.2)
      this.live.add(m, shadow)
      if (this.reduced || out < 1.8) continue // vệt gió chỉ hiện khi đã rời hẳn người quăng
      const wake = this.wake.clone()
      wake.position.copy(m.position)
      wake.quaternion.copy(m.quaternion)
      wake.scale.copy(m.scale)
      wake.renderOrder = m.renderOrder - 0.01
      this.live.add(wake)
    }
  }

  /** Đinh ba cắm vào tường, rung một chút rồi biến mất. */
  private stuck(e: { x: number; z: number; dx: number; dz: number }): void {
    const m = this.trident(e.dx, -e.dz * Math.sin(PITCH), 20.5 + e.z * 2)
    const turn = m.quaternion.clone()
    const size = m.scale.clone()
    m.position.set(e.x - e.dx * 1.2, 0.55, e.z - e.dz * 1.2)
    this.add(m, 0.6, k => {
      m.quaternion.copy(turn)
      if (!this.reduced) m.rotateZ(0.16 * Math.sin(k * 50) * (1 - k) ** 2)
      m.scale.copy(size).multiplyScalar(Math.min(1, (1 - k) * 3))
    })
    this.dust(e.x, e.z, 2, false)
  }

  /** Tia điện chạy quanh người còn đòn cường hóa hoặc đang bị giật. */
  private sparks(p: { x: number; y: number; z: number }, order: number): void {
    const beat = this.reduced ? 0 : Math.floor(performance.now() / 80)
    SPARKS.forEach(([x, y, turn], n) => {
      if (!this.reduced && (beat + n * 2) % 5 > 2) return // chớp tắt lệch nhau, lúc nào cũng còn ba tia
      const m = this.spark.clone()
      m.quaternion.copy(this.camera.quaternion)
      m.position.set(p.x, p.y, p.z)
      m.translateX((x + (beat * 7 + n * 5) % 9) / ART.tile)
      m.translateY((62 - y) / ART.tile)
      m.rotateZ((-turn * Math.PI) / 180 + (beat % 2) * 0.5)
      m.scale.setScalar(1.35)
      m.renderOrder = order + 0.1
      this.live.add(m)
    })
  }

  /** Vết mực loang lúc đáp. Tan nhanh, vì chỉ lúc đáp mới làm chậm. */
  private ink(x: number, z: number, range: number): void {
    const at = (n: number) => {
      const r = n % 2 ? 0.84 + 0.05 * (n % 3) : 1
      return new THREE.Vector2(r * Math.cos((n * Math.PI) / 14), r * Math.sin((n * Math.PI) / 14))
    }
    const mid = (n: number) => at(n).add(at(n + 1)).multiplyScalar(0.5)
    const shape = new THREE.Shape()
    shape.moveTo(mid(-1).x, mid(-1).y)
    for (let n = 0; n < 28; n++) shape.quadraticCurveTo(at(n).x, at(n).y, mid(n).x, mid(n).y)
    this.add(this.flat(new THREE.ShapeGeometry(shape, 4).rotateX(-Math.PI / 2), '#3a2350', 4.7, 1), 0.7, (k, m) => {
      const r = range * (this.reduced ? 1 : 1 - 0.7 * (1 - Math.min(1, k * 4)) ** 2)
      m.position.set(x, 0, z)
      m.scale.set(r, 1, r)
      ;(m.material as THREE.MeshBasicMaterial).opacity = 0.86 * (1 - k * k)
    })
    if (this.reduced) return
    for (let n = 0; n < 7; n++) {
      const a = n * 0.9 + 0.3
      this.add(this.flat(new THREE.CircleGeometry(0.14, 14), '#3a2350', 57, 1), 0.45, (k, m) => {
        m.quaternion.copy(this.camera.quaternion)
        const far = 0.6 + (range - 0.6) * k
        m.position.set(x + Math.cos(a) * far, 0.2 + 3.4 * k * (1 - k), z + Math.sin(a) * far)
        m.scale.setScalar(1 - k * k)
      })
    }
  }

  /** Búa vàng khổng lồ: gốc cán ở x, z; fall 0 là dựng đứng, 1 là nằm dọc dải. */
  private giant(w: { x: number; z: number; dx: number; dz: number }, fall: number, size: number): Sprite {
    const m: Sprite = new THREE.Mesh(this.armPlane, new THREE.MeshBasicMaterial({ map: this.textures.get('arm-gold')!, ...overlay, side: THREE.DoubleSide }))
    const a = (1 - fall) * (Math.PI / 2)
    // Chiếu cán búa lên màn hình: đứng thì chỉ lên, nằm thì theo hướng dải (chiều sâu ngắn lại)
    const sx = Math.cos(a) * w.dx
    const sy = Math.sin(a) - Math.cos(a) * w.dz * Math.sin(PITCH)
    m.quaternion.copy(this.camera.quaternion)
    m.rotateZ(Math.atan2(sy, sx))
    m.scale.set(Math.max(0.35, Math.hypot(sx, sy)) * GIANT * size, GIANT * size, 1)
    m.position.set(w.x + w.dx * 0.5, 0.25, w.z + w.dz * 0.5)
    m.renderOrder = (w.dz < 0 ? 18.5 : 21) + w.z * 2 // bổ ra xa thì nằm sau lưng Tạ
    return m
  }

  /** Búa chạm sàn: sàn lõm theo, bụi chạy dọc hết dải, búa nằm lại một chút rồi biến mất. */
  private crash(e: { x: number; z: number; dx: number; dz: number }, length: number, arena: Arena): void {
    this.shake = 1.6
    const tiles = new Set<string>()
    for (let d = 0.5; d < length; d += 0.5) for (const side of [-1, 0, 1]) {
      const x = e.x + e.dx * d - e.dz * side
      const z = e.z + e.dz * d + e.dx * side
      const tile = `${Math.floor(x)},${Math.floor(z)}`
      if (tiles.has(tile) || tileAt(arena, x, z) === undefined) continue
      tiles.add(tile)
      this.floor.dent(x, z, this.depth(d < 4 ? (side ? 0.25 : 0.45) : 0.12), 0.16)
    }
    for (let d = 1.5; d < length; d += 1.3) for (const side of d < 4 ? [-1, 1] : [Math.round(d) % 2 ? 0.6 : -0.6]) {
      const x = e.x + e.dx * d - e.dz * side
      const z = e.z + e.dz * d + e.dx * side
      const tile = tileAt(arena, x, z)
      if (tile !== undefined) this.dust(x, z, 3, tile === 'i', d * 0.03)
    }
    this.add(this.giant(e, 1, 1), 0.4, (k, m) => { ;(m.material as THREE.MeshBasicMaterial).opacity = Math.min(1, (1 - k) * 2.5) })
  }

  /** Cắt dải ở mép sàn, để không vẽ lố ra ngoài. */
  private onFloor(x: number, z: number, dx: number, dz: number, length: number): number {
    const { cols, rows } = MODES[this.mode]
    const to = (p: number, d: number, max: number) => (d === 0 ? Infinity : ((d > 0 ? max : 0) - p) / d)
    return Math.max(0.1, Math.min(length, to(x, dx, cols), to(z, dz, rows)))
  }

  /** Búa khổng lồ đang đổ xuống, và dải sắp trúng đầy dần theo. */
  private slams(s: State): void {
    for (const w of s.slams) {
      const skill = skillOf(s.f[w.owner]!, 3)
      const color = w.owner === 0 ? YOU : '#cf3527'
      const long = this.onFloor(w.x, w.z, w.dx, w.dz, w.length)
      for (const [length, opacity, order] of [[long, 0.3, 5], [long * (1 - w.left / skill.drop!), 0.7, 5.1]] as const) {
        const m = this.flat(new THREE.PlaneGeometry(length, skill.half! * 2).rotateX(-Math.PI / 2).translate(length / 2, 0, 0), color, order, opacity)
        m.position.set(w.x, 0, w.z)
        m.rotation.y = Math.atan2(-w.dz, w.dx)
        this.live.add(m)
      }
      const k = 1 - w.left / skill.drop!
      const grow = Math.min(1, k / (FALL * 0.6))
      const fall = Math.max(0, (k - FALL) / (1 - FALL))
      this.live.add(this.giant(w, fall * fall, grow * (1 + 0.25 * Math.sin(Math.PI * grow)))) // to quá một chút rồi về đúng cỡ
    }
  }

  private drawWalls(a: Arena): void {
    const now = wallsOf(a)
    for (const [tile, w] of this.walls) if (!now.includes(tile)) {
      this.scene.remove(w.group)
      for (const m of w.group.children as THREE.Mesh[]) this.free(m)
      this.walls.delete(tile)
    }
    const h = a.on.find(o => o.kind === 'wall')
    if (h && h.warn > 0) for (const tile of h.tiles) { // bóng khối tường nhấp nhô, cao dần
      const t = WARN - h.warn
      const high = WALL * (this.reduced ? 0.5 : 0.2 + 0.2 * t + 0.16 * Math.sin(2 * Math.PI * (1.2 * t + 0.9 * t * t)))
      const [x, z] = [tile % a.cols + 0.5, Math.floor(tile / a.cols) + 0.5]
      for (const [size, tint, shift] of [[0.92, '#2b2a33', 0], [0.84, '#c98b52', 0.002]] as const) {
        const front = this.flat(new THREE.PlaneGeometry(size, high), tint, 20 + z * 2 + shift, 0.45)
        front.position.set(x, high / 2, z + 0.46)
        const top = this.flat(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), shift ? '#e2ad74' : tint, 20 + z * 2 + shift + 0.001, 0.45)
        top.position.set(x, high, z)
        this.live.add(front, top)
      }
    }
    for (const tile of now) {
      let w = this.walls.get(tile)
      if (!w) {
        const face = (g: THREE.BufferGeometry, color: string, shift: number, map: THREE.Texture | null = null) => {
          const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, map, ...overlay, side: THREE.DoubleSide }))
          m.renderOrder = 20 + (Math.floor(tile / a.cols) + 0.5) * 2 + shift
          return m
        }
        // Mặt bên và mặt trên: lớp viền đen nằm dưới, lớp màu nhỏ hơn nằm trên
        const side = (x: number) => [['#2b2a33', 0, 0.001], ['#9a6534', 0.035, 0.002]].map(([c, inset, shift]) => {
          const k = inset as number
          return face(new THREE.PlaneGeometry(1 - 2 * k, WALL - 2 * k).rotateY(Math.PI / 2).translate(x, WALL / 2, 0), c as string, shift as number)
        })
        const sides = [...side(-0.5), ...side(0.5)]
        const group = new THREE.Group()
        group.add(...sides, face(new THREE.PlaneGeometry(1, WALL).translate(0, WALL / 2, 0.5), '#ffffff', 0.003, this.bricks))
        for (const [c, size, shift] of [['#2b2a33', 1, 0.004], ['#e2ad74', 0.93, 0.005]] as const) group.add(face(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2).translate(0, WALL, 0), c, shift))
        group.position.set(tile % a.cols + 0.5, 0, Math.floor(tile / a.cols) + 0.5)
        this.scene.add(group)
        this.walls.set(tile, w = { group, sides })
        this.dust(group.position.x, group.position.z + 0.5, 3, false)
      }
      // Trồi lên lúc đầu, lún xuống lúc hết giờ
      w.group.scale.y = Math.max(0.02, Math.min(1, (EVENTS.wall.time - h!.left) / 0.22, h!.left / 0.22))
      w.sides.forEach((m, n) => { m.visible = (n < 2) === this.look.x < w.group.position.x })
    }
  }

  /** Tường vỡ: gạch văng tung tóe. */
  private rubble(x: number, z: number): void {
    this.dust(x, z, 3, false)
    for (let n = 0; n < 9; n++) {
      const a = (n / 9) * Math.PI * 2
      const far = 0.8 + (n % 3) * 0.5
      for (const [size, tint, order] of [[0.34, '#2b2a33', 57], [0.25, n % 2 ? '#c98b52' : '#e2ad74', 57.1]] as const) {
        this.add(this.flat(new THREE.PlaneGeometry(size, size * 0.7), tint, order, 1), 0.6, (k, m) => {
          m.quaternion.copy(this.camera.quaternion)
          m.position.set(x + Math.cos(a) * far * k, 0.6 + 2.6 * k * (1 - k) - 0.6 * k, z + Math.sin(a) * far * k)
          m.rotateZ(a + (this.reduced ? 0 : k * 6))
          m.scale.setScalar(1 - k * k * k)
        })
      }
    }
  }

  /** Dựng đám mây một lần, trong hệ (−1..1) theo chiều ngang màn hình và chiều sâu của sàn. */
  private buildCloud(): void {
    for (const [grow, tint, order] of [[0.1, '#2b2a33', 64], [0, '#ffffff', 65]] as const)
      for (const u of [-0.64, -0.24, 0.2, 0.62]) for (const v of [-0.34, 0.32]) {
        const m = this.flat(this.disc.clone().rotateX(Math.PI / 2), tint, order, 1)
        m.userData = { u: u + (v > 0 ? 0.06 : -0.03), v, grow, r: Math.abs(u) > 0.5 ? 0.54 : 0.66 }
        this.cloud.add(m)
      }
    for (const [u, v] of [[-0.45, -0.3], [0.15, -0.42], [0.5, 0.05], [-0.1, 0.3]] as const) {
      const arc = this.flat(new THREE.RingGeometry(0.26, 0.32, 20, 1, 0.5, 2), '#c3cfdb', 65.1, 1)
      arc.userData = { u, v, grow: 0, r: 0 }
      this.cloud.add(arc)
    }
    this.cloud.visible = this.rim.visible = false
    for (const [tint, order] of [['#2b2a33', 66], ['#25a39c', 66.1]] as const) for (let n = 0; n < 4; n++) this.rim.add(this.flat(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), tint, order, 1))
    this.scene.add(this.cloud, this.rim)
  }

  /** Mây che kín người bên trong; vòng chân, mũi tên của bạn và mép sàn vẫn hiện trên mây. */
  private drawCloud(s: State, players: number): void {
    const c = cloudOf(s.arena)
    this.cloud.visible = this.rim.visible = c !== null
    this.feet.slice(0, players).forEach(({ ring }, i) => {
      const over = c && hidden(s.arena, s.f[i]!.x, s.f[i]!.z) ? 60 : 0
      ring.renderOrder = 6 + over
      ring.children[0]!.renderOrder = 7 + over
    })
    if (!c) return
    const size = Math.min(1, c.left / 0.5) // tan dần
    this.cloud.quaternion.copy(this.camera.quaternion)
    this.cloud.position.set(c.x, 0.7, c.z)
    for (const m of this.cloud.children) {
      const { u, v, grow, r } = m.userData as { u: number; v: number; grow: number; r: number }
      m.position.set(u * c.rx * size, -v * c.rz * Math.sin(PITCH) * size, 0)
      m.scale.setScalar(Math.max(0.01, (r ? r * c.rz + grow : c.rz * 0.45) * size))
    }
    const { cols, rows } = s.arena
    this.rim.children.forEach((m, n) => {
      const wide = n < 4 ? 0.2 : 0.1
      const flat = n % 4 < 2
      m.position.set(flat ? cols / 2 : n % 2 ? cols + 0.05 : -0.05, 0, flat ? (n % 2 ? rows + 0.05 : -0.05) : rows / 2)
      m.scale.set(flat ? cols + wide : wide, 1, flat ? wide : rows + wide)
    })
    const h = s.arena.on.find(o => o.kind === 'storm')!
    const shade = this.flat(this.disc, '#2b2a33', 5.4, h.warn > 0 ? 0.42 : 0.22)
    shade.position.set(c.x + (h.dx >= 0 ? 1 : -1) * c.rx * 0.8 * (h.warn / WARN), 0, c.z + 0.4) // lúc báo trước, bóng đi trước mây
    shade.scale.set(c.rx * size, 1, c.rz * size)
    this.live.add(shade)
  }

  /** Một ô vừa rơi: tấm bạt nhỏ dần xuống hố, bụi bung lên. */
  private crumble(x: number, z: number): void {
    for (const [size, tint, order] of [[0.96, '#2b2a33', 4.5], [0.86, '#fff8ea', 4.6]] as const) {
      const m = this.flat(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), tint, order, 1)
      this.add(m, 0.45, (k, part) => {
        part.position.set(x, 0, z + 0.1 * k)
        part.scale.setScalar(1 - k * k)
        part.rotation.y = this.reduced ? 0 : k * 0.7
      })
    }
    this.dust(x, z, 3, false)
  }

  /** Sắp có gió: mũi tên trắng trên khắp sàn. Đang thổi: các vệt gió bay ngang; giảm chuyển động thì giữ mũi tên. */
  private wind(a: Arena, dt: number): void {
    const h = a.on.find(o => o.kind === 'wind')
    if (!h) return
    const turn = Math.atan2(-h.dz, h.dx)
    if (h.warn > 0 || this.reduced) {
      const slide = this.reduced ? 0 : (h.warn * 1.2) % 1
      for (let x = a.cols / 2 % 4; x < a.cols; x += 4) for (let z = a.rows / 2 % 3; z < a.rows; z += 3) {
        for (const [k, tint, order] of [[3.5, '#2b2a33', 5.6], [2.7, '#ffffff', 5.7]] as const) {
          const shape = new THREE.Shape([[0.24, 0], [-0.17, -0.25], [-0.07, 0], [-0.17, 0.25]].map(([u, v]) => new THREE.Vector2(u! * k, v! * k)))
          const m = this.flat(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), tint, order, h.warn > 0 ? 1 : 0.5)
          m.position.set(x + h.dx * (0.5 - slide), 0, z + h.dz * (0.5 - slide))
          m.rotation.y = turn
          this.live.add(m)
        }
      }
      if (this.reduced) return
    }
    this.gust -= dt
    if (this.gust > 0 || dt === 0) return
    this.gust = h.warn > 0 ? 0.05 + 0.1 * h.warn : this.lite ? 0.12 : 0.05 // vài vệt gió tới trước, dày dần
    const x = Math.random() * (a.cols + 4) - 2
    const z = Math.random() * (a.rows + 4) - 2
    const front = Math.random() < 0.4 // số ít bay trước mặt mọi người
    this.gustParts.forEach((g, n) => {
      const m = this.flat(g, n ? '#ffffff' : '#2b2a33', (front ? 56 : 17) + n * 0.1, 1)
      m.rotation.y = turn
      this.add(m, 0.8, (k, part) => {
        part.position.set(x + h.dx * (k * 5 - 3.5), 0.7, z + h.dz * (k * 5 - 3.5))
        ;(part.material as THREE.MeshBasicMaterial).opacity = Math.min(1, 2.5 * Math.sin(Math.PI * k)) * (n ? 1 : 0.8)
      })
    })
  }

  private add(mesh: THREE.Mesh, life: number, tick: Fx['tick']): void {
    this.scene.add(mesh)
    tick(0, mesh)
    this.fx.push({ mesh, t: 0, life, tick })
  }

  private drop(f: Fx): void {
    this.scene.remove(f.mesh)
    this.free(f.mesh)
  }

  private free(m: THREE.Mesh): void {
    if (m.userData.shared) return
    if (!m.geometry.userData.kept && m.geometry !== this.dustPlane && m.geometry !== this.armPlane && m.geometry !== this.disc && !this.gustParts.includes(m.geometry)) m.geometry.dispose()
    const material = m.material as THREE.MeshBasicMaterial
    if (material.userData.flat) this.spare.push(material)
    else material.dispose()
  }

  private dust(x: number, z: number, level: 1 | 2 | 3, ice: boolean, delay = 0): void {
    if ((this.reduced || this.lite) && level < 3) return
    const mesh = new THREE.Mesh(this.dustPlane, new THREE.MeshBasicMaterial({ map: this.textures.get(`dust-${ice ? 'ice-' : ''}${level}`)!, ...overlay }))
    mesh.position.set(x, 0, z)
    mesh.renderOrder = 19 + z * 2
    this.add(mesh, 0.35 + delay, (all, m) => {
      const k = Math.max(0, (all * (0.35 + delay) - delay) / 0.35)
      m.visible = all * (0.35 + delay) >= delay
      m.quaternion.copy(this.camera.quaternion)
      m.scale.setScalar(0.55 + 0.5 * k)
      ;(m.material as THREE.MeshBasicMaterial).opacity = 1 - k * k
    })
  }

  /** Ba ngôi sao quay trên đầu lúc choáng. */
  private stars(p: { x: number; y: number; z: number }, order: number): void {
    const turn = this.reduced ? 0 : performance.now() / 140
    for (let n = 0; n < 3; n++) {
      const a = turn + (n * Math.PI * 2) / 3
      for (const [r, tint, shift] of [[0.2, '#2b2a33', 0], [0.13, '#f5b82e', 0.01]] as const) {
        const points = Array.from({ length: 10 }, (_, k) => new THREE.Vector2(Math.sin(k * Math.PI / 5), Math.cos(k * Math.PI / 5)).multiplyScalar(k % 2 ? r * 0.5 : r))
        const star = this.flat(new THREE.ShapeGeometry(new THREE.Shape(points)), tint, order + (Math.sin(a) > 0 ? 0.03 : -0.03) + shift, 1)
        star.quaternion.copy(this.camera.quaternion)
        star.position.set(p.x + Math.cos(a) * 0.5, p.y + 1.7, p.z + Math.sin(a) * 0.3)
        this.live.add(star)
      }
    }
  }

  /** Không khí xoáy tụ vào: các vệt cong quay quanh người, nhỏ dần vào tâm. power càng lớn quay càng nhanh. */
  private vortex(p: { x: number; y: number; z: number }, range: number, power: number): void {
    if (this.reduced) return
    const time = performance.now() / 1000
    for (let n = 0; n < 9; n++) {
      const life = (time * (0.7 + 0.25 * power) + n / 9) % 1 // 0 ở rìa, 1 ở tâm
      const r = range * (1 - life) * 0.95 + 0.45
      const turn = n * 2.4 - life * 5
      const alpha = Math.min(1, power) * Math.sin(Math.PI * life)
      // Nửa xa nằm sau người, nửa gần nằm trước
      const order = Math.sin(turn + 0.35) > 0 ? 19 + p.z * 2 : 21 + p.z * 2
      for (const [w, tint, shift] of [[0.24, '#2b2a33', 0], [0.15, '#ffffff', 0.1]] as const) {
        const arc = this.flat(new THREE.RingGeometry(r - w / 2, r + w / 2, 14, 1, turn, 0.75).rotateX(-Math.PI / 2), tint, order + shift, alpha * (shift ? 1 : 0.55))
        arc.position.set(p.x, life * 0.7, p.z)
        this.live.add(arc)
      }
    }
  }

  /** Vòng khí của đại bác: ba vòng dựng đứng bay từ miệng súng xuống cuối cột khí, to dần. */
  private airRings(e: { x: number; z: number; dx: number; dz: number }, y: number, range: number): void {
    for (const [delay, size] of [[0, 1], [0.12, 0.8], [0.24, 0.6]] as const) for (const [w, tint, order] of [[0.26, '#2b2a33', 58], [0.15, '#ffffff', 58.1]] as const) {
      const ring = this.flat(new THREE.TorusGeometry(0.5, w / 2, 8, 28).rotateY(Math.PI / 2), tint, order, 1)
      ring.rotation.y = Math.atan2(-e.dz, e.dx)
      this.add(ring, 0.45, (k, m) => {
        const go = Math.max(0, k - delay) / (1 - delay)
        const d = 1.2 + go * (range - 1.2)
        m.visible = k >= delay
        m.position.set(e.x + e.dx * d, 0.5 + y * (1 - go), e.z + e.dz * d)
        m.scale.setScalar(size * (0.55 + 0.75 * go))
        ;(m.material as THREE.MeshBasicMaterial).opacity = 1 - go * go
      })
    }
    for (const [side, delay] of [[-0.35, 0], [0, 0.12], [0.35, 0.05]] as const) {
      const bar = this.flat(new THREE.PlaneGeometry(1.1, 0.1).rotateX(-Math.PI / 2), '#ffffff', 16, 1)
      bar.rotation.y = Math.atan2(-e.dz, e.dx)
      this.add(bar, 0.3, (k, m) => {
        const d = 0.8 + Math.max(0, k - delay) * (range - 0.8)
        m.position.set(e.x + e.dx * d - e.dz * side, 0.5, e.z + e.dz * d + e.dx * side)
        ;(m.material as THREE.MeshBasicMaterial).opacity = 1 - k * k
      })
    }
  }

  private blast(x: number, z: number, range: number): void {
    const ring = this.flat(new THREE.RingGeometry(0.86, 1, 56).rotateX(-Math.PI / 2), '#ffffff', 9, 1)
    ring.position.set(x, 0, z)
    this.add(ring, 0.35, (k, m) => {
      const r = range * (0.25 + 0.85 * Math.sqrt(k))
      m.scale.set(r, 1, r)
      ;(m.material as THREE.MeshBasicMaterial).opacity = 1 - k
    })
  }

  private burst(f: Fighter, timed: boolean): void {
    for (let n = 0; n < 6; n++) {
      const a = (n / 6) * Math.PI * 2 + 0.4
      const bar = this.flat(new THREE.PlaneGeometry(timed ? 0.5 : 0.32, timed ? 0.14 : 0.08), timed ? '#f5b82e' : '#2b2a33', 60, 1)
      const { x, y, z } = f
      this.add(bar, 0.18, (k, m) => {
        m.quaternion.copy(this.camera.quaternion)
        m.position.set(x, y + 0.6, z)
        m.rotateZ(a)
        m.translateX(0.55 + 0.35 * k)
        m.scale.setScalar(1 - k)
      })
    }
  }

  /** Một ô dài bao nhiêu điểm ảnh ở mức nhìn 1. 1 đấu 1 thì vừa cả sàn; Deathmatch và màn hình dọc thì chỉ thấy một phần rồi đi theo người chơi. */
  private unit(): number {
    const { x: w, y: h } = this.size
    if (w < h) return Math.min(w / 10, h / 14)
    const { cols, rows } = MODES.duel
    return this.mode === 'duel' ? Math.min(w / (cols + 4.3), h / (rows * Math.sin(PITCH) + 5.1)) : Math.min(w / 21.3, h / 12)
  }

  private moveCamera(at: { x: number; y: number; z: number }[], players: number, away: boolean, dt: number): void {
    const { cols, rows } = MODES[this.mode]
    const { x: w, y: h } = this.size
    let { zoom } = this
    // Dưới 1 lần thì nhìn giữa sàn; trên 1 lần thì đi theo người chơi
    let x = cols / 2
    let z = rows / 2 + 0.6
    const tall = w < h
    if (players === 1 && (this.mode === 'deathmatch' || tall)) {
      if (!tall) zoom *= 1.13
      // Sàn rộng hơn màn hình: đi theo người chơi nhưng không ra quá mép sàn; rơi rồi thì đứng yên chờ hồi sinh
      const tile = this.unit() * zoom
      const follow = (p: number, mid: number, half: number) => mid + Math.max(-1, Math.min(1, (p - mid) / Math.max(1e-6, half))) * Math.max(0, half)
      // 1 đấu 1 trên màn hình dọc: ngả một phần về phía đối thủ để thấy họ
      const lean = tall && this.mode === 'duel' ? Math.max(-2.5, Math.min(2.5, (at[1]!.x - at[0]!.x) * 0.5)) : 0
      x = away ? this.look.x : follow(at[0]!.x + lean, x, cols / 2 + 2.5 - w / 2 / tile)
      z = away ? this.look.z : follow(at[0]!.z, z, rows / 2 + 2.5 - h / 2 / tile / Math.sin(PITCH))
    } else if (players === 2 && zoom > 1) {
      // Chung màn hình: nhìn vào giữa hai người, phóng to tới mức cả hai còn trong khung
      const [a, b] = at as [(typeof at)[0], (typeof at)[0]]
      const unit = this.unit()
      zoom = Math.max(1, Math.min(zoom, w / unit / (Math.abs(a.x - b.x) + 6), h / unit / (Math.abs(a.z - b.z) * Math.sin(PITCH) + 7)))
      const k = Math.min(1, (zoom - 1) / 0.6)
      x += ((a.x + b.x) / 2 - x) * k
      z += ((a.z + b.z) / 2 - z) * k
    } else if (players && zoom > 1) {
      const k = Math.min(1, (zoom - 1) / 0.6)
      x += (at[0]!.x - x) * k
      z += (at[0]!.z - z) * k
    }
    if (this.focus) {
      this.focus.left -= dt
      const p = at[this.focus.who]!
      zoom = Math.max(1.8, zoom)
      x = p.x
      z = p.z - Math.max(-3, Math.min(0, p.y)) * 0.6
      if (this.focus.left <= 0) this.focus = null
    }
    const k = ease(this.focus ? 7 : this.mode === 'deathmatch' ? 5 : 10, dt)
    this.look.x += (x - this.look.x) * k
    this.look.z += (z - this.look.z) * k
    this.look.zoom += (zoom - this.look.zoom) * k

    this.shake = Math.max(0, this.shake - dt * 4)
    const jolt = this.reduced ? 0 : this.shake * 0.09 * Math.sin(this.shake * 40)
    // Đổi tiêu cự thay vì lùi máy quay, nên phối cảnh giống nhau ở mọi mức nhìn
    const px = this.unit() * this.look.zoom
    this.camera.fov = (2 * Math.atan(h / 2 / (px * DISTANCE)) * 180) / Math.PI
    this.camera.position.set(this.look.x, Math.sin(PITCH) * DISTANCE + jolt, this.look.z + Math.cos(PITCH) * DISTANCE)
    this.camera.rotation.set(-PITCH, 0, 0)
    if (this.shift) this.camera.setViewOffset(w, h, -this.shift * w, 0, w, h)
    else this.camera.clearViewOffset()
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()
  }
}

function rasterize(image: HTMLImageElement, width: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = width
  c.height = Math.round((width * image.naturalHeight) / image.naturalWidth)
  c.getContext('2d')!.drawImage(image, 0, 0, c.width, c.height)
  return c
}

