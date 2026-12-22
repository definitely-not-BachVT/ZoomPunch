// Máy đấu: thấy đối thủ trễ hơn thực tế, thỉnh thoảng đoán sai, và cố đẩy đối thủ ra phía mép gần nhất.
import { MODES, tileAt, type Mode, type Slot } from './data.ts'
import { escapes, falls, isChanneling, landIn, skillOf, snap8, type Fighter, type Input, type State } from './sim.ts'

/** Độ trễ phản ứng, số bước 1/60 giây (0,27 giây). */
const DELAY = 16

type Seen = { x: number; y: number; z: number; launched: boolean; falling: boolean; shield: boolean; act: Slot | null; wave: boolean }

/** Bộ sinh số ngẫu nhiên có hạt giống (mulberry32), để trận nào cũng chạy lại được. */
export function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const edge = (mode: Mode, x: number, z: number) => Math.min(x, MODES[mode].cols - x, z, MODES[mode].rows - z)

export function createBot(me: number, random: () => number): (s: State) => Input {
  const memory: Seen[][] = []
  let think = 0
  let mx = 0
  let mz = 0
  let press: Slot | null = null
  let miss = 0 // ngắm lệch chừng này radian
  let jump = false // cú đáp tới có canh nhịp không
  // Có nhiều đối thủ: mỗi máy tự thấy ghét người này hơn người kia, đổi ý sau vài giây, để không dồn hết vào một người
  let taste: number[] = []
  let moody = 0
  let saving = false // đang tự cứu: giữ hướng, đừng quay về đối thủ

  return s => {
    const f = s.f[me]!
    const wave = s.waves.some(w => w.owner !== me)
    memory.push(s.f.filter(foe => foe !== f).map(foe => ({
      x: foe.x, y: foe.y, z: foe.z, launched: foe.launched, falling: foe.falling, shield: foe.shield > 0, act: foe.act?.phase === 'windup' ? foe.act.slot : null, wave,
    })))
    const seen = memory.length > DELAY ? memory.shift()! : memory[0]!
    if (seen.length > 1 && --moody <= 0) {
      taste = seen.map(() => random() * 5)
      moody = 150 + Math.floor(random() * 150)
    }
    // Nhắm người gần, ưu tiên ai đang sát mép; bỏ qua người đã rơi hoặc vừa hồi sinh
    const cost = (foe: Seen, n: number) => (foe.falling ? 1e6 : 0)
      + (seen.length > 1 ? (taste[n] ?? 0) + (foe.shield ? 8 : 0) - (edge(s.mode, foe.x, foe.z) < 2.5 ? 2 : 0) : 0) + Math.hypot(foe.x - f.x, foe.z - f.z)
    const costs = seen.map(cost)
    const o = seen[costs.indexOf(Math.min(...costs))]!
    if (f.since <= 1 / 60) jump = random() < 0.4 // khoảng 4 trong 10 lần canh trúng nhịp
    const tap = jump && f.vy < 0 && landIn(f) < 0.05
    if (f.act?.phase === 'windup' && !saving) { // đang diễn thì vẫn ngắm theo đối thủ
      const a = Math.atan2(o.z - f.z, o.x - f.x) + miss
      mx = Math.cos(a)
      mz = Math.sin(a)
    }
    // Vận chiêu: giữ tới khi đủ mạnh, đối thủ sắp thoát ra hoặc sắp đánh trúng mình
    const far = Math.hypot(o.x - f.x, o.z - f.z)
    const t = isChanneling(f) ? f.act!.t : 0
    const hold = !(t > 1 && far > 3.4) && !(t > 1.8 && (o.act === 1 || o.act === 2)) && t < 4
    if (--think > 0) return { mx, mz, press: null, jump: tap, hold }
    think = 6 + Math.floor(random() * 9)

    press = null
    if (f.launched && !f.stun && !f.act && falls(s, me)) { // sắp rơi: lái ngược lại, thường nhớ dùng chiêu cứu
      const d = Math.hypot(f.kx, f.kz) || 1
      mx = -f.kx / d
      mz = -f.kz / d
      saving = true
      return { mx, mz, press: random() < 0.6 ? escapes(f)[0] ?? null : null, jump: tap, hold }
    }
    if (!f.act) saving = false
    if (f.act?.phase !== 'windup') [mx, mz] = steer(s.mode, f, o, random)
    const slot = choose(s.mode, f, o, random)
    if (slot !== null) {
      // Quay mặt về đối thủ rồi mới đánh; đoán lệch một chút. Luật làm tròn về 8 hướng như người chơi.
      miss = (random() - 0.5) * 0.4
      const a = Math.atan2(o.z - f.z, o.x - f.x) + miss
      mx = Math.cos(a)
      mz = Math.sin(a)
      press = slot
    }
    return { mx, mz, press, jump: tap, hold }
  }
}

function steer(mode: Mode, f: Fighter, o: Seen, random: () => number): [number, number] {
  const { cols, rows } = MODES[mode]
  // Đang có Ult nhắm vào mình: phần lớn là né, đôi khi quên.
  const danger = o.act === 3 || o.wave
  const d = Math.hypot(o.x - f.x, o.z - f.z)
  let x: number
  let z: number
  if (danger && random() < 0.75) {
    x = -(o.z - f.z) || 1
    z = o.x - f.x
    if (edge(mode, f.x + (x / d) * 2, f.z + (z / d) * 2) < 1) { x = -x; z = -z }
  } else {
    // Đứng phía giữa sàn so với đối thủ, để đòn đẩy họ ra ngoài.
    const cx = cols / 2 - o.x
    const cz = (rows / 2 - o.z) * (cols / rows)
    const c = Math.hypot(cx, cz) || 1
    x = o.x + (cx / c) * 1.1 - f.x
    z = o.z + (cz / c) * 1.1 - f.z
  }
  // Gần mép thì ưu tiên quay vào giữa.
  if (edge(mode, f.x, f.z) < 1) { x = cols / 2 - f.x; z = rows / 2 - f.z }
  const len = Math.hypot(x, z)
  return len < 0.15 ? [0, 0] : [x / len, z / len]
}

function choose(mode: Mode, f: Fighter, o: Seen, random: () => number): Slot | null {
  if (f.act || f.stun || o.launched && random() < 0.7) return null
  const dx = o.x - f.x
  const dz = o.z - f.z
  const d = Math.hypot(dx, dz) || 1
  const ready = (slot: Slot) => f.cds[slot] <= 0
  // Chỉ có 8 hướng: đứng lệch quá thì phần lớn là chờ, đôi khi vẫn đánh liều
  const [ax, az] = snap8(dx, dz)
  const lined = (slot: Slot) => Math.abs(dx * az - dz * ax) <= (skillOf(f, slot).half ?? 1) || random() < 0.2
  const outward = edge(mode, o.x + (dx / d) * 2, o.z + (dz / d) * 2) < edge(mode, o.x, o.z)

  const ult = skillOf(f, 3)
  if (ready(3) && random() < 0.35) {
    if (ult.kind === 'channel' && d < 2.6) return 3
    if (ult.kind === 'leap' && d < 5) return 3
    if (ult.kind === 'wave' && d < 7 && lined(3)) return 3
  }
  for (const slot of random() < 0.5 ? ([1, 2] as const) : ([2, 1] as const)) {
    const k = skillOf(f, slot)
    if (!ready(slot) || !lined(slot) || random() > (outward ? 0.6 : 0.2)) continue
    if (k.kind === 'dash') {
      const end = k.range + 0.8
      if (d < k.range + 0.3 && tileAt(f.x + (dx / d) * end, f.z + (dz / d) * end, mode) !== undefined) return slot
    } else if (d < k.range * 0.95) return slot
  }
  return ready(0) && d < skillOf(f, 0).range && random() < 0.7 ? 0 : null
}
