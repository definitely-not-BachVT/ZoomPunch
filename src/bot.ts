// Máy đấu: thấy đối thủ trễ hơn thực tế, thỉnh thoảng đoán sai, và cố đẩy đối thủ ra phía mép gần nhất.
import { blocked, EIGHTHS, hidden, indexOf, isSafe, tileAt, windOf, type Arena } from './arena.ts'
import { CHARACTERS, FLAG, MODES, type Mode, type Slot } from './data.ts'
import { doomedBy, escapes, falls, flagNear, inReach, isChanneling, landIn, laneOf, paceOf, perchOf, skillOf, snap8, type Fighter, type Input, type State } from './sim.ts'

/** Độ trễ phản ứng, số bước 1/60 giây (0,27 giây). */
const DELAY = 16

type Lane = { x: number; z: number; dx: number; dz: number }
/** lane: dải búa của Tạ, đinh ba đang bay hoặc cú đấm lò xo sắp tới, đang đổ xuống thì ưu tiên hơn đang xoay. zap: đánh thường đang được cường hóa. */
type Seen = { x: number; y: number; z: number; launched: boolean; falling: boolean; shield: boolean; act: Slot | null; lane: Lane | null; zap: boolean }

const edge = (mode: Mode, x: number, z: number) => Math.min(x, MODES[mode].cols - x, z, MODES[mode].rows - z)
/** Còn cách chỗ rơi gần nhất bao xa, tính cả các hố. */
const brink = (mode: Mode, a: Arena, x: number, z: number) =>
  Math.min(edge(mode, x, z), ...a.holes.map(h => Math.hypot(x - (h.tile % a.cols) - 0.5, z - Math.floor(h.tile / a.cols) - 0.5) - 0.5))

/** Cú đáp tới rơi vào hố hoặc ô sắp vỡ thì lái sang chỗ an toàn gần hướng định đi nhất. */
function dodge(s: State, f: Fighter, input: Input): Input {
  const a = s.arena
  const doomed = s.f.flatMap((o, i) => (o.act?.phase === 'active' ? doomedBy(s, i) : [])) // vòng ô Prince sắp dậm sập
  if (f.stun || f.falling || (!doomed.length && !a.holes.length && !a.on.length && !a.tiles.some(row => row.includes('n')))) return input
  const air = landIn(f)
  const t = f.rest + air
  const [wx, wz] = windOf(a)
  const v = paceOf(f)
  const x = f.x + wx * t + f.kx * air
  const z = f.z + wz * t + f.kz * air
  // Đang ngắm thì quay mặt vào tường cũng được, còn không thì đi vòng
  const solid = (x: number, z: number) => isSafe(a, x, z, f.char) && !doomed.includes(indexOf(a, x, z))
  const safe = (mx: number, mz: number) => solid(x + mx * v * t, z + mz * v * t) && (f.act !== null || !blocked(a, f.x, f.z, f.x + mx * 0.9, f.z + mz * 0.9))
  if (safe(input.mx, input.mz)) return input
  const want = Math.hypot(input.mx, input.mz) > 0.1 ? Math.atan2(input.mz, input.mx) : 0
  for (const turn of [0.5, -0.5, 1, -1, 1.6, -1.6, 2.3, -2.3, Math.PI]) {
    const mx = Math.cos(want + turn)
    const mz = Math.sin(want + turn)
    if (safe(mx, mz)) return { ...input, mx, mz }
  }
  if (safe(0, 0)) return { ...input, mx: 0, mz: 0 }
  // Không kịp trong một nhịp: chạy về ô an toàn gần nhất
  let best = { d: Infinity, x: a.cols / 2, z: a.rows / 2 }
  for (let gx = 0.5; gx < a.cols; gx++) for (let gz = 0.5; gz < a.rows; gz++) {
    const d = Math.hypot(gx - x, gz - z)
    if (d < best.d && solid(gx, gz)) best = { d, x: gx, z: gz }
  }
  const d = Math.hypot(best.x - x, best.z - z) || 1
  return { ...input, mx: (best.x - x) / d, mz: (best.z - z) / d }
}

/** rhythm: phần cú đáp máy canh trúng nhịp. */
export function createBot(me: number, random: () => number, rhythm = 0.4): (s: State) => Input {
  const play = createPlayer(me, random, rhythm)
  return s => dodge(s, s.f[me]!, play(s))
}

function createPlayer(me: number, random: () => number, rhythm: number): (s: State) => Input {
  const memory: Seen[][] = []
  const spotted: Seen[] = [] // lần cuối nhìn thấy từng đối thủ
  let think = 0
  let mx = 0
  let mz = 0
  let press: Slot | null = null
  let miss = 0 // ngắm lệch chừng này radian
  let patience = 0 // định giữ chiêu bao lâu
  let jump = false // cú đáp tới có canh nhịp không
  // Có nhiều đối thủ: mỗi máy tự thấy ghét người này hơn người kia, đổi ý sau vài giây, để không dồn hết vào một người
  let taste: number[] = []
  let moody = 0
  let saving = false // đang tự cứu: giữ hướng, đừng quay về đối thủ

  return s => {
    const f = s.f[me]!
    const slam = s.slams.find(w => w.owner !== me && Math.hypot(w.x - f.x, w.z - f.z) < w.length + 1)
      ?? s.darts.find(d => d.owner !== me && (f.x - d.x) * d.dx + (f.z - d.z) * d.dz > 0 && Math.abs((f.x - d.x) * d.dz - (f.z - d.z) * d.dx) < 1)
    memory.push(s.f.filter(foe => foe !== f).map((foe, n) => {
      // Người trong mây thì không thấy, chỉ nhớ chỗ cũ; đứng sát thì vẫn nhận ra
      if (spotted[n] && !foe.falling && hidden(s.arena, foe.x, foe.z) && Math.hypot(foe.x - f.x, foe.z - f.z) > 1.6) return { ...spotted[n], act: null, lane: null }
      return spotted[n] = {
      x: foe.x, y: foe.y, z: foe.z, launched: foe.launched, falling: foe.falling, shield: foe.shield > 0, act: foe.act?.phase === 'windup' ? foe.act.slot : null, zap: foe.zaps > 0,
      lane: slam ? { x: slam.x, z: slam.z, dx: slam.dx, dz: slam.dz } : isAiming(foe) && Math.hypot(foe.x - f.x, foe.z - f.z) < skillOf(foe, foe.act!.slot).range + 1 ? { x: foe.x, z: foe.z, dx: foe.act!.dx, dz: foe.act!.dz } : null,
      }
    }))
    const seen = memory.length > DELAY ? memory.shift()! : memory[0]!
    if (seen.length > 1 && --moody <= 0) {
      taste = seen.map(() => random() * 5)
      moody = 150 + Math.floor(random() * 150)
    }
    // Nhắm người gần, ưu tiên ai đang sát mép; bỏ qua người đã rơi hoặc vừa hồi sinh
    const cost = (foe: Seen, n: number) => (foe.falling ? 1e6 : 0)
      + (seen.length > 1 ? (taste[n] ?? 0) + (foe.shield ? 8 : 0) - (brink(s.mode, s.arena, foe.x, foe.z) < 2.5 ? 2 : 0) : 0) + Math.hypot(foe.x - f.x, foe.z - f.z)
    const costs = seen.map(cost)
    const o = seen[costs.indexOf(Math.min(...costs))]!
    if (f.since <= 1 / 60) jump = random() < rhythm
    const tap = jump && f.vy < 0 && landIn(f) < 0.05
    const aiming = isAiming(f)
    if ((f.act?.phase === 'windup' || aiming) && !saving) { // đang diễn thì vẫn ngắm theo đối thủ
      const a = Math.atan2(o.z - f.z, o.x - f.x) + miss
      mx = Math.cos(a)
      mz = Math.sin(a)
      // Đang giữ chiêu mà gần đối thủ hoặc gần mép thì chỉ nhích để xoay hướng, đừng đi quá đà
      if (aiming && (Math.hypot(o.x - f.x, o.z - f.z) < 1.5 || edge(s.mode, f.x + mx, f.z + mz) < 1)) { mx *= 0.1; mz *= 0.1 }
    }
    // Vận chiêu: giữ tới khi đủ mạnh, đối thủ sắp thoát ra hoặc sắp đánh trúng mình
    const far = Math.hypot(o.x - f.x, o.z - f.z)
    const t = isChanneling(f) ? f.act!.t : 0
    const hold = aiming ? !(aimed(f, o) && (t > patience || o.act === 1 || o.act === 2)) : !(t > 1 && far > 3.4) && !(t > 1.8 && (o.act === 1 || o.act === 2)) && t < 4
    const perch = perchOf(f)
    if (perch) { // đang múa: chọn chỗ đáp an toàn gần đối thủ nhất
      const { side } = skillOf(f, f.act!.slot)
      let best = Infinity
      for (const [dx, dz] of [[0, 0] as const, ...EIGHTHS]) {
        const x = perch.x + dx * side!
        const z = perch.z + dz * side!
        const d = Math.hypot(o.x - x, o.z - z)
        if (d < best && isSafe(s.arena, x, z, f.char)) { best = d; mx = dx; mz = dz }
      }
      return { mx, mz, press: null, jump: tap, hold }
    }
    if (--think > 0) return { mx, mz, press: null, jump: tap, hold }
    think = 6 + Math.floor(random() * 9)

    press = null
    if (f.launched && !f.stun && !f.act && falls(s, me)) { // sắp rơi: lái ngược lại, thường nhớ dùng chiêu cứu
      const d = Math.hypot(f.kx, f.kz) || 1
      mx = -f.kx / d
      mz = -f.kz / d
      saving = true
      return { mx, mz, press: random() < 0.6 ? escapes(s, me)[0] ?? null : null, jump: tap, hold }
    }
    if (!f.act) saving = false
    if (f.act?.phase !== 'windup' && !aiming) [mx, mz] = against(windOf(s.arena), f, steer(s, me, o, random))
    const slot = choose(s, me, o, random)
    if (slot !== null) {
      // Quay mặt về đối thủ rồi mới đánh; đoán lệch một chút. Luật làm tròn về 8 hướng như người chơi.
      miss = (random() - 0.5) * 0.4
      const a = Math.atan2(o.z - f.z, o.x - f.x) + miss
      mx = Math.cos(a)
      mz = Math.sin(a)
      press = slot
      const { kind } = skillOf(f, slot)
      if (kind === 'spin') patience = 0.5 + random() * 2
      if (kind === 'punch') patience = random()
    }
    return { mx, mz, press, jump: tap, hold }
  }
}

/** Đang giữ chiêu đánh theo một dải: phải ngắm rồi mới thả. */
const isAiming = (f: Fighter) => isChanneling(f) && skillOf(f, f.act!.slot).kind !== 'channel'

/** Đối thủ đang nằm trong dải sắp đánh, chừa một ít để họ bước ngang không kịp. */
function aimed(f: Fighter, o: Seen): boolean {
  const act = f.act!
  const x = o.x - f.x
  const z = o.z - f.z
  const along = x * act.dx + z * act.dz
  const skill = skillOf(f, act.slot)
  return along > 0 && along < laneOf(skill, act) - 0.5 && Math.abs(x * act.dz - z * act.dx) < skill.half! * 0.6
}

/** Lái bù lại phần bị gió đẩy. */
function against([wx, wz]: readonly [number, number], f: Fighter, [x, z]: [number, number]): [number, number] {
  const { speed } = CHARACTERS[f.char]
  const mx = x - wx / speed
  const mz = z - wz / speed
  const len = Math.max(1, Math.hypot(mx, mz))
  return [mx / len, mz / len]
}

function steer(s: State, me: number, o: Seen, random: () => number): [number, number] {
  const { mode } = s
  const f = s.f[me]!
  const { cols, rows } = MODES[mode]
  const flag = s.flags.find(g => g.owner === me)
  // Đang có Ult nhắm vào mình: phần lớn là né, đôi khi quên.
  const d = Math.hypot(o.x - f.x, o.z - f.z)
  const danger = o.act === 3 || o.lane || (o.zap && d < 2.6)
  let x: number
  let z: number
  if (danger && random() < 0.75) {
    const w = o.lane
    if (w) { // bước ngang ra khỏi dải, về phía đang lệch sẵn
      const side = (f.x - w.x) * -w.dz + (f.z - w.z) * w.dx >= 0 ? 1 : -1
      x = -w.dz * side * d
      z = w.dx * side * d
    } else {
      x = -(o.z - f.z) || 1
      z = o.x - f.x
    }
    if (edge(mode, f.x + (x / d) * 2, f.z + (z / d) * 2) < 1) { x = -x; z = -z }
  } else if (flag && !flagNear(s, me, FLAG.range - 0.3) && random() < 0.6) { // về đứng gần cờ để đánh nhanh
    x = flag.x - f.x
    z = flag.z - f.z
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

function choose(s: State, me: number, o: Seen, random: () => number): Slot | null {
  const { mode, arena } = s
  const f = s.f[me]!
  if (f.act || f.stun || o.launched && random() < 0.7) return null
  const dx = o.x - f.x
  const dz = o.z - f.z
  const d = Math.hypot(dx, dz) || 1
  const wall = blocked(arena, f.x, f.z, o.x, o.z)
  const ready = (slot: Slot) => f.cds[slot] <= 0 && inReach(s, me, slot) && !(wall && slot !== 3)
  // Chỉ có 8 hướng: đứng lệch quá thì phần lớn là chờ, đôi khi vẫn đánh liều
  const [ax, az] = snap8(dx, dz)
  const lined = (slot: Slot) => Math.abs(dx * az - dz * ax) <= (skillOf(f, slot).half ?? 1) || random() < 0.2
  const outward = brink(mode, arena, o.x + (dx / d) * 2, o.z + (dz / d) * 2) < brink(mode, arena, o.x, o.z)

  const ult = skillOf(f, 3)
  if (ready(3) && random() < 0.35) {
    if (ult.kind === 'channel' && d < 2.6) return 3
    if (ult.kind === 'leap' && d < 5) return 3
    if (ult.kind === 'spin' && d < 5) return 3
    if (ult.kind === 'empower' && d < 4) return 3
    if (ult.kind === 'drag') { // đối thủ nằm trên đường kéo, hoặc đang đứng quanh cờ
      const flag = flagNear(s, me, ult.range)!
      const [x, z] = [flag.x - f.x, flag.z - f.z]
      const long = Math.hypot(x, z) || 1
      const along = (dx * x + dz * z) / long
      if ((along > 0 && along < long && Math.abs(dx * z - dz * x) / long < ult.half!) || Math.hypot(o.x - flag.x, o.z - flag.z) < 2.5) return 3
    }
  }
  if (f.zaps && ready(0)) return d < ult.range * 0.95 ? 0 : null // đang có điện thì chỉ lo áp sát mà đâm
  for (const slot of random() < 0.5 ? ([1, 2] as const) : ([2, 1] as const)) {
    const k = skillOf(f, slot)
    if (k.kind === 'haste') { if (f.cds[slot] <= 0 && random() < 0.25) return slot; continue }
    if (k.kind === 'flag') { if (f.cds[slot] <= 0 && random() < 0.3) return slot; continue }
    if (k.kind === 'guard') { // sắp ăn đòn, hoặc đang giằng co gần mép
      const danger = o.act !== null || o.lane !== null || o.zap
      if (f.cds[slot] <= 0 && random() < (danger && d < 4 ? 0.6 : d < 2.2 && brink(mode, arena, f.x, f.z) < 3 ? 0.4 : 0)) return slot
      continue
    }
    if (k.kind === 'dance') { // né đòn sắp tới, hoặc nhảy tới làm chậm để áp sát
      const danger = o.act !== null && o.act !== 0 || o.lane !== null || (o.zap && d < 2.2)
      if (f.cds[slot] <= 0 && random() < (danger ? 0.7 : d > 1.5 && d < 4 ? 0.12 : 0) && isSafe(arena, f.x + ax * k.range, f.z + az * k.range, f.char)) return slot
      continue
    }
    // Quăng thì ngược lại: chỉ đáng khi mép sàn ở sau lưng mình
    const chance = k.kind !== 'throw' ? (outward ? 0.6 : 0.2) : brink(mode, arena, f.x - (dx / d) * 2, f.z - (dz / d) * 2) < 1.5 ? 0.8 : 0.05
    if (!ready(slot) || !lined(slot) || random() > chance) continue
    if (k.kind === 'dash') {
      const end = k.range + 0.8
      if (d < k.range + 0.3 && tileAt(arena, f.x + (dx / d) * end, f.z + (dz / d) * end) !== undefined) return slot
    } else if (d < k.range * 0.95) return slot
  }
  return ready(0) && d < skillOf(f, 0).range && random() < 0.7 ? 0 : null
}
