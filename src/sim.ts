// Luật trận đấu, không biết gì về hình ảnh. Cùng đầu vào thì luôn cùng kết quả.
import { blocked, clean, collapse, createArena, dist, EIGHTHS, hopOf, indexOf, mend, ringAt, runArena, smash, tileAt, tread, wallsOf, windOf, type Arena } from './arena.ts'
import { AIM_LOCK, BUFFER, CHANNEL_SPEED, CHARACTERS, COMBO, DIAGONAL_GRACE, DRIFT, EVENTS, FLAG, GRIP, GUARD, HASTE, HEAVY, LEAP_REACH, MAX_STREAK, MODES, QUAKE, RECOVER, RIM, SLOW, STUN, TIMED, type CharId, type Mode, type Skill, type Slot } from './data.ts'

export const DT = 1 / 60

export type Input = { mx: number; mz: number; press: Slot | null; jump?: boolean; /** Còn giữ phím của chiêu đang vận: thả ra mới tung. */ hold?: boolean }
export const IDLE: Input = { mx: 0, mz: 0, press: null }

export type Act = {
  slot: Slot
  phase: 'windup' | 'active'
  t: number
  dx: number
  dz: number
  /** Điểm xuất phát và điểm đến của cú nhảy (leap) hoặc cú kéo về cờ (drag). */
  x0: number
  y0: number
  z0: number
  tx: number
  tz: number
  /** Những người đã trúng chiêu này, mỗi người chỉ trúng một lần. drag: những người đang bị kéo theo. */
  hits: number[]
  /** Bấm trong cú nảy đúng nhịp: đẩy mạnh hơn. */
  /** Bậc chuỗi nhịp lúc bấm chiêu; 0: không trong cú nảy đúng nhịp. */
  timed: number
  /** Đánh thường này được Ult cường hóa. */
  zap: boolean
  /** Đòn đâm ra lúc đứng gần cờ: đẩy văng như một chiêu. */
  rally: boolean
}

export type Fighter = {
  char: CharId
  x: number
  y: number
  z: number
  vy: number
  /** Còn lún trên bạt bao lâu nữa. Lúc này vẫn đi và ra chiêu được, nhưng quãng văng tạm dừng. */
  rest: number
  /** Chạm sàn lần cuối cách đây bao lâu. */
  since: number
  /** Lần bấm nhún của cú nảy này cách đây bao lâu; null: chưa bấm. Mỗi cú nảy chỉ tính lần bấm đầu. */
  tap: number | null
  /** Đang trong cú nảy đúng nhịp. */
  boost: boolean
  /** Chuỗi nhịp, 0–3: nhún đúng thì lên một bậc, bỏ qua một cú đáp thì tụt một bậc, bấm lệch hoặc trúng kỹ năng thì mất hết. */
  streak: number
  /** Vận tốc ngang do bị đẩy. Độ bám chỉ hãm phần này, không hãm phần tự đi. */
  kx: number
  kz: number
  /** Hướng đang nhìn, luôn là một trong 8 hướng. Chiêu bay theo hướng này. */
  fx: number
  fz: number
  /** Đã nhả một trong hai phím chéo bao lâu. */
  turn: number
  /** Đang văng vì kỹ năng: mất điều khiển. */
  launched: boolean
  /** Còn mất điều khiển chừng này giây. */
  stun: number
  falling: boolean
  cds: [number, number, number, number]
  act: Act | null
  buf: { slot: Slot; t: number } | null
  unstoppable: number
  /** Vừa hồi sinh: miễn đẩy chừng này giây nữa, mất ngay khi ra chiêu. */
  shield: number
  heavy: number
  /** Còn bị chậm bao lâu vì trúng đánh thường hoặc cú đáp Tung tăng, và lúc đó còn đi được mấy phần. */
  slow: number
  slowTo: number
  /** Số kỹ năng đã trúng liên tiếp trong lần văng này. */
  combo: number
  /** Còn chạy nhanh chừng này giây. */
  haste: number
  /** Còn mặc giáp chừng này giây. */
  guard: number
  /** Còn mấy đòn đánh thường được cường hóa, và còn bao lâu nữa thì hết. */
  zaps: number
  zapFor: number
}

/** Búa khổng lồ đang đổ xuống: dải bắt đầu ở x, z, dài length; left: còn bao lâu nữa chạm sàn. */
export type Slam = { owner: number; x: number; z: number; dx: number; dz: number; length: number; scale: number; left: number; timed: number }
/** Đinh ba đang bay: left là còn bay được mấy ô nữa. */
export type Dart = { owner: number; x: number; z: number; dx: number; dz: number; left: number; timed: number }
/** Cờ của Prince, cắm giữa ô; mỗi người một lá. left: còn đứng bao lâu nữa. */
export type Flag = { owner: number; x: number; z: number; left: number }

export type SimEvent =
  | { type: 'land'; who: number; x: number; z: number }
  | { type: 'timed'; who: number; x: number; z: number; streak: number }
  /** Bấm nhún lệch nhịp. */
  | { type: 'offbeat'; who: number }
  | { type: 'cast'; who: number; slot: Slot }
  | { type: 'strike'; who: number; slot: Slot; x: number; z: number; dx: number; dz: number; /** Búa của Tạ và cú đấm lò xo: dài chừng nào. */ length?: number; /** Đánh thường được cường hóa. */ zap?: true }
  | { type: 'hit'; who: number; by: number; slot: Slot; speed: number; timed: number; combo: number }
  /** Đinh ba của người này cắm vào tường. */
  | { type: 'stick'; who: number; x: number; z: number; dx: number; dz: number }
  | { type: 'resist'; who: number }
  | { type: 'forced'; who: number }
  | { type: 'fall'; who: number }
  /** Ô nứt vỡ dưới chân người này. */
  | { type: 'break'; who: number; x: number; z: number }
  /** Văng vào tường rồi bật lại. */
  | { type: 'bump'; who: number; speed: number }
  /** Ult của người này phá một khối tường. */
  | { type: 'smash'; who: number; x: number; z: number }

export type State = {
  mode: Mode
  t: number
  /** Từ hai người trở lên, ai cũng là đối thủ của nhau. */
  f: [Fighter, Fighter, ...Fighter[]]
  slams: Slam[]
  darts: Dart[]
  flags: Flag[]
  arena: Arena
  events: SimEvent[]
  /** Người cuối cùng còn trên sàn. null: đang đấu. 'draw': những người cuối rơi cùng lúc. */
  winner: number | 'draw' | null
}

type Hit = { by: number; to: number; slot: Slot; skill: Skill; dx: number; dz: number; scale: number; timed: number }

export const skillOf = (f: Fighter, slot: Slot): Skill => CHARACTERS[f.char].skills[slot]
/** Thời gian hồi của chiêu trong chế độ này. */
export const cooldownOf = (s: State, f: Fighter, slot: Slot): number => skillOf(f, slot).cd * (slot === 0 ? 1 : MODES[s.mode].cd)
/** Cờ của người này, nếu họ đang đứng cách nó không quá range ô. */
export const flagNear = (s: State, i: number, range: number): Flag | undefined => s.flags.find(g => g.owner === i && dist(g.x - s.f[i]!.x, g.z - s.f[i]!.z) <= range)
/** Đang đứng gần cờ của mình nên đánh thường nhanh hơn. */
export const isRallied = (s: State, i: number): boolean => flagNear(s, i, FLAG.range) !== undefined
/** Chiêu này đủ điều kiện dùng chưa, không tính hồi chiêu: chiêu kéo về cờ thì phải có cờ trong tầm. */
export const inReach = (s: State, i: number, slot: Slot): boolean => {
  const skill = skillOf(s.f[i]!, slot)
  return skill.kind !== 'drag' || flagNear(s, i, skill.range) !== undefined
}
/** Đòn đang đánh: đánh thường được cường hóa thì lấy lực, tầm và cách ngắt của Ult; đâm gần cờ thì lấy lực của cờ. */
export const moveOf = (f: Fighter, act: Act): Skill => {
  const skill = skillOf(f, act.slot)
  if (act.rally) return { ...skill, interrupt: 'force', power: FLAG.power, angle: FLAG.angle }
  if (!act.zap) return skill
  const { interrupt, power, angle, range } = skillOf(f, 3)
  return { ...skill, interrupt, power, angle, range }
}
const isImmune = (f: Fighter) => f.unstoppable > 0 || f.shield > 0
export const isChanneling = (f: Fighter): boolean => f.act?.phase === 'active' && ['channel', 'spin', 'punch'].includes(skillOf(f, f.act.slot).kind)
/** Đã nén, xoay hoặc hút được bao nhiêu, 0–1. */
export const chargeOf = (skill: Skill, act: Act): number => (act.phase === 'active' ? Math.min(1, act.t / (skill.full ?? skill.active)) : 0)
/** Dải búa hoặc cú đấm sẽ dài chừng nào nếu thả lúc này. */
export const laneOf = (skill: Skill, act: Act): number => skill.short! + (skill.range - skill.short!) * chargeOf(skill, act)
/** Tốc độ đi lúc này, tính cả mọi hiệu ứng. */
export const paceOf = (f: Fighter): number =>
  CHARACTERS[f.char].speed * (isChanneling(f) ? CHANNEL_SPEED : 1) * (f.boost ? TIMED.speed : 1) * (f.haste > 0 ? HASTE.speed : 1) * (f.slow > 0 ? f.slowTo : 1) * (f.launched ? DRIFT : 1)
/** Một nhịp nảy: thời gian bay cộng thời gian lún. */
export const bounceTime = (id: CharId): number => Math.sqrt((8 * CHARACTERS[id].h) / CHARACTERS[id].g) + CHARACTERS[id].dwell
export const massOf = (f: Fighter): number => CHARACTERS[f.char].m * (f.heavy > 0 ? HEAVY.m : 1) * (f.guard > 0 ? GUARD.m : 1)
/** Còn bao lâu nữa chân chạm mặt sàn, không tính lúc đang lún. */
export const landIn = (f: Fighter): number => {
  const { g } = CHARACTERS[f.char]
  return (f.vy + Math.sqrt(f.vy * f.vy + 2 * g * Math.max(0, f.y))) / g
}
const bounceSpeed = (id: CharId, hop = 1) => Math.sqrt(2 * CHARACTERS[id].g * CHARACTERS[id].h * hop)
/** Số thứ tự các đối thủ còn trên sàn. */
const foesOf = (s: State, i: number): number[] => s.f.flatMap((o, n) => (n !== i && !o.falling ? [n] : []))
/** Đối thủ gần nhất còn trên sàn. */
export function nearestFoe(s: State, i: number): Fighter | undefined {
  const f = s.f[i]!
  const d = (o: Fighter) => dist(o.x - f.x, o.z - f.z)
  return foesOf(s, i).map(n => s.f[n]!).reduce<Fighter | undefined>((best, o) => (best && d(best) <= d(o) ? best : o), undefined)
}

export function createFighter(char: CharId, x: number, z: number, fx: number): Fighter {
  return {
    char, x, y: 0, z, vy: bounceSpeed(char), rest: 0, since: 9, tap: null, boost: false, streak: 0, kx: 0, kz: 0, fx, fz: 0, turn: 0,
    launched: false, stun: 0, falling: false,
    cds: [0, 0, 0, CHARACTERS[char].skills[3].cd], // Ult phải chờ hồi ngay từ đầu trận
    act: null, buf: null, unstoppable: 0, shield: 0, heavy: 0, slow: 0, slowTo: SLOW.speed, combo: 0, haste: 0, guard: 0, zaps: 0, zapFor: 0,
  }
}

/** Mọi người đứng đều trên một vòng tròn giữa sàn, nhìn vào giữa. Có seed thì sàn ngẫu nhiên và có biến cố. */
export const createState = (...chars: [CharId, CharId, ...CharId[]]): State => createMatch('duel', chars)
export function createMatch(mode: Mode, chars: readonly CharId[], seed?: number): State {
  const { cols, rows, ring, cd } = MODES[mode]
  const f = chars.map((char, n) => {
    const a = Math.PI + (n * 2 * Math.PI) / chars.length
    const fighter = createFighter(char, cols / 2 + clean(ring * Math.cos(a)), rows / 2 + clean(ring * Math.sin(a)), 1)
    fighter.cds[3] *= cd
    ;[fighter.fx, fighter.fz] = snap8(-Math.cos(a), -Math.sin(a))
    return fighter
  }) as State['f']
  return { mode, t: 0, f, slams: [], darts: [], flags: [], arena: createArena(mode, seed), events: [], winner: null }
}

export function step(s: State, inputs: readonly Input[]): void {
  s.events = []
  s.t += DT
  runArena(s.arena, s.mode, s.t, DT)
  // Tính lực hút trước khi ai đó di chuyển, để kết quả không phụ thuộc thứ tự người chơi.
  const pulls = s.f.map((_, i) => pullOn(s, i))
  s.f.forEach((_, i) => control(s, i, inputs[i]!)) // tất cả cùng ngắm theo vị trí cũ
  s.f.forEach((_, i) => move(s, i, inputs[i]!, pulls[i]!))
  s.f.forEach((_, i) => collide(s, i))
  const hits: Hit[] = []
  s.f.forEach((_, i) => runAct(s, i, inputs[i]!.hold ?? false, hits))
  runDrags(s, hits)
  runSlams(s, hits)
  runDarts(s, hits)
  resolve(s, hits)
  runFlags(s)

  if (s.winner !== null || s.mode !== 'duel') return // Deathmatch tính thắng thua theo điểm
  const left = s.f.flatMap((f, i) => (f.falling ? [] : [i]))
  if (left.length < 2) s.winner = left[0] ?? 'draw'
}

function control(s: State, i: number, input: Input): void {
  const f = s.f[i]!
  for (const k of [0, 1, 2, 3] as const) f.cds[k] = Math.max(0, f.cds[k] - DT)
  f.unstoppable = Math.max(0, f.unstoppable - DT)
  f.shield = Math.max(0, f.shield - DT)
  f.heavy = Math.max(0, f.heavy - DT)
  f.slow = Math.max(0, f.slow - DT)
  if (!f.slow) f.slowTo = SLOW.speed
  f.haste = Math.max(0, f.haste - DT)
  f.guard = Math.max(0, f.guard - DT)
  f.zapFor = Math.max(0, f.zapFor - DT)
  if (!f.zapFor) f.zaps = 0
  f.stun = f.launched ? Math.max(0, f.stun - DT) : 0
  if (f.stun < 1e-9) f.stun = 0
  if (f.buf && (f.buf.t -= DT) <= 0) f.buf = null
  if (input.press !== null) f.buf = { slot: input.press, t: BUFFER }
  if (f.falling || isDragged(s, i)) return
  timing(s, i, input)
  if (!f.stun) face(f, input)
  if (!f.buf || f.act || f.stun || f.cds[f.buf.slot] > 1e-9 || !inReach(s, i, f.buf.slot)) return

  const { slot } = f.buf
  const skill = skillOf(f, slot)
  f.buf = null
  const rally = slot === 0 && isRallied(s, i)
  const rate = rally ? FLAG.rate : 1
  f.cds[slot] = cooldownOf(s, f, slot) / rate
  f.shield = 0
  const o = nearestFoe(s, i) ?? f
  f.act = { slot, phase: 'windup', t: skill.windup * (1 - 1 / rate), dx: f.fx, dz: f.fz, x0: 0, y0: 0, z0: 0, ...leapTarget(s, f, o), hits: [], timed: f.boost ? f.streak : 0, zap: slot === 0 && f.zaps > 0, rally }
  if (f.act.zap) f.zaps--
  if (skill.kind === 'drag') { // khóa vào cờ từ lúc bấm
    const { x, z } = flagNear(s, i, skill.range)!
    Object.assign(f.act, { tx: x, tz: z })
  }
  if (skill.self === 'heavy') f.heavy = skill.windup + DT
  s.events.push({ type: 'cast', who: i, slot })
}

/** Hướng gần nhất trong 8 hướng. */
export function snap8(x: number, z: number): [number, number] {
  const flat = Math.SQRT2 - 1 // tan 22,5°: ranh giới giữa hướng thẳng và hướng chéo
  const east = Math.abs(x) >= flat * Math.abs(z) ? (x < 0 ? -1 : 1) : 0
  const south = Math.abs(z) > flat * Math.abs(x) ? Math.sign(z) : 0
  const [dx, dz] = EIGHTHS.find(([a, b]) => Math.sign(a) === east && Math.sign(b) === south)!
  return [dx, dz]
}

/** Mỗi cú nảy một lần bấm, tính cho cú chạm sàn gần nhất: sớm hoặc trễ trong khoảng cho phép là đúng. Bấm bừa thì mất lượt. */
function timing(s: State, i: number, input: Input): void {
  const f = s.f[i]!
  const was = f.since
  f.since += DT
  if (f.tap !== null) f.tap += DT
  if (was <= TIMED.window && f.since > TIMED.window + 1e-9) { // hết khoảng của cú đáp trước, bắt đầu lượt mới
    if (!f.boost) {
      if (f.tap !== null) s.events.push({ type: 'offbeat', who: i })
      f.streak = f.tap === null ? Math.max(0, f.streak - 1) : 0
    }
    f.tap = null
  }
  if (!input.jump || f.tap !== null) return
  f.tap = 0
  if (f.since <= TIMED.window + 1e-9 && !f.stun) boost(s, i)
}

function boost(s: State, i: number): void {
  const f = s.f[i]!
  const c = CHARACTERS[f.char]
  f.boost = true
  f.streak = Math.min(MAX_STREAK, f.streak + 1)
  for (const slot of [1, 2] as const) f.cds[slot] = Math.max(0, f.cds[slot] - TIMED.refund[f.streak]!)
  f.vy = Math.sqrt(2 * c.g * Math.max(0, c.h * TIMED.h * hopOf(s.arena) - f.y)) // bấm trễ, đã rời sàn một chút: vẫn lên đúng độ cao mới
  s.events.push({ type: 'timed', who: i, x: f.x, z: f.z, streak: f.streak })
}

function face(f: Fighter, input: Input): void {
  if (dist(input.mx, input.mz) < 1e-9) return // không giữ phím nào: giữ hướng cũ
  const [x, z] = snap8(input.mx, input.mz)
  // Hai ngón hiếm khi nhả phím chéo cùng lúc: chờ một chút rồi mới đổi sang hướng thẳng
  const easing = f.fx !== 0 && f.fz !== 0 && (x === 0 || z === 0) && x * f.fx + z * f.fz > 0.5
  f.turn = easing ? f.turn + DT : 0
  if (easing && f.turn < DIAGONAL_GRACE) return
  f.turn = 0
  f.fx = x
  f.fz = z
}

function leapTarget(s: State, f: Fighter, o: Fighter): { tx: number; tz: number } {
  const x = o.x - f.x
  const z = o.z - f.z
  const k = Math.min(1, LEAP_REACH / Math.max(0.01, dist(x, z)))
  const inside = (v: number, max: number) => Math.min(max - 0.5, Math.max(0.5, v))
  return { tx: inside(f.x + x * k, MODES[s.mode].cols), tz: inside(f.z + z * k, MODES[s.mode].rows) }
}

function pullOn(s: State, i: number): [number, number] {
  const f = s.f[i]!
  const sum: [number, number] = [0, 0]
  if (isImmune(f) || f.falling) return sum
  for (const n of foesOf(s, i)) {
    const c = s.f[n]!
    if (!isChanneling(c)) continue
    const skill = skillOf(c, c.act!.slot)
    if (skill.kind !== 'channel') continue
    const x = c.x - f.x
    const z = c.z - f.z
    const d = dist(x, z)
    if (d > skill.range || d < 0.5) continue
    const v = (skill.speed! + (skill.core! - skill.speed!) * (1 - d / skill.range)) / massOf(f)
    sum[0] += (x / d) * v
    sum[1] += (z / d) * v
  }
  return sum
}

function move(s: State, i: number, input: Input, pull: readonly [number, number]): void {
  const f = s.f[i]!
  const c = CHARACTERS[f.char]
  const act = f.act
  const skill = act && skillOf(f, act.slot)

  if (act?.phase === 'active' && skill!.kind === 'leap') {
    f.rest = 0
    const k = Math.min(1, (act.t + DT) / skill!.active)
    f.x = act.x0 + (act.tx - act.x0) * k
    f.z = act.z0 + (act.tz - act.z0) * k
    f.y = act.y0 * (1 - k) + 4 * 2.6 * k * (1 - k)
    return
  }

  if (act?.phase === 'active' && skill!.kind === 'dance') {
    f.rest = 0
    const t = act.t + DT
    const k = Math.min(1, t / PERCH.up)
    const off = skill!.active - PERCH.down
    const down = Math.max(0, (t - off) / PERCH.down)
    // Chọn chỗ đáp bằng phím đang giữ, tới lúc rời ngọn thì khóa
    if (t <= off + 1e-9) [act.tx, act.tz] = input.mx || input.mz ? [f.fx, f.fz] : [0, 0]
    f.x = act.x0 + act.dx * skill!.range * k + act.tx * skill!.side! * down
    f.z = act.z0 + act.dz * skill!.range * k + act.tz * skill!.side! * down
    f.y = Math.max(0, (act.y0 + (PERCH.y - act.y0) * k + PERCH.y * k * (1 - k)) * (1 - down * down))
    return
  }

  if (act?.phase === 'active' && skill!.kind === 'drag') { // bay là là tới cờ, rồi nhảy tại chỗ
    f.rest = 0
    const t = act.t + DT
    const pull = pullTime(f, act)
    const k = pull > 0 ? Math.min(1, t / pull) : 1
    const up = Math.max(0, t - pull) / QUAKE.jump
    f.x = act.x0 + (act.tx - act.x0) * k
    f.z = act.z0 + (act.tz - act.z0) * k
    f.y = act.y0 * (1 - k) + 4 * 0.3 * k * (1 - k) + Math.max(0, 4 * QUAKE.h * up * (1 - up))
    return
  }
  if (isDragged(s, i)) return // runDrags dời đi cùng Prince

  const wind = isImmune(f) || f.falling ? [0, 0] as const : windOf(s.arena)
  let vx = f.kx + pull[0] + wind[0]
  let vz = f.kz + pull[1] + wind[1]
  if (act?.phase === 'active' && skill!.recoil) {
    vx -= (act.dx * skill!.recoil) / skill!.active
    vz -= (act.dz * skill!.recoil) / skill!.active
  }
  const dashing = act?.phase === 'active' && skill!.kind === 'dash'
  if (dashing) {
    vx += (act.dx * skill!.range) / skill!.active
    vz += (act.dz * skill!.range) / skill!.active
  } else if (!f.stun && !f.falling) {
    const len = Math.max(1, dist(input.mx, input.mz))
    const v = paceOf(f) / len
    vx += input.mx * v
    vz += input.mz * v
  }
  if (dashing) { // lướt ngang, giữ nguyên độ cao
    f.rest = 0
    f.x += vx * DT
    f.z += vz * DT
    return
  }

  // Tính đúng thời điểm chạm sàn trong bước, để nhịp nảy và quãng văng khớp công thức.
  let left = DT
  while (left > 0) {
    if (f.rest > 0) {
      const t = Math.min(left, f.rest)
      f.x += (vx - f.kx) * t
      f.z += (vz - f.kz) * t
      f.rest -= t
      left -= t
      continue
    }
    const tl = f.falling ? Infinity : landIn(f)
    const t = Math.min(left, tl)
    f.x += vx * t
    f.z += vz * t
    f.y += f.vy * t - (c.g * t * t) / 2
    f.vy -= c.g * t
    left -= t
    if (t < tl) break
    f.y = 0
    let tile = tileAt(s.arena, f.x, f.z)
    if (tile === 'n' && tread(s.arena, f.x, f.z, f.char)) {
      s.events.push({ type: 'break', who: i, x: f.x, z: f.z })
      tile = undefined
    }
    if (tile === undefined) {
      f.falling = true
      f.launched = true
      f.act = null
      s.events.push({ type: 'fall', who: i })
      continue
    }
    f.vy = bounceSpeed(f.char, hopOf(s.arena))
    f.rest = c.dwell
    const mu = Math.min(1, Math.max(0.05, c.mu * GRIP[tile]! * (f.heavy > 0 ? HEAVY.mu : 1) * (f.guard > 0 ? GUARD.mu : 1)))
    vx -= f.kx * mu
    vz -= f.kz * mu
    f.kx *= 1 - mu
    f.kz *= 1 - mu
    if (dist(f.kx, f.kz) < RECOVER) f.launched = false
    s.events.push({ type: 'land', who: i, x: f.x, z: f.z })
    f.since = 0
    f.boost = false
    if (f.tap !== null && f.tap <= TIMED.window + 1e-9 && !f.stun) boost(s, i)
  }
}

/** Tung tăng: lên tới ngọn đinh ba (cao y ô) lúc up giây, down giây cuối là nhảy xuống. */
const PERCH = { y: 1.75, up: 0.3, down: 0.3 }
/** Đang nhảy múa thì đây là chỗ cắm đinh ba. */
export function perchOf(f: Fighter): { x: number; z: number } | null {
  const act = f.act
  if (act?.phase !== 'active') return null
  const { kind, range } = skillOf(f, act.slot)
  return kind === 'dance' ? { x: act.x0 + act.dx * range, z: act.z0 + act.dz * range } : null
}
/** Đang nhảy múa thì sẽ đáp ở đây: chỗ cắm, lệch theo hướng đang chọn. */
export function landingOf(f: Fighter): { x: number; z: number } | null {
  const perch = perchOf(f)
  if (!perch) return null
  const { side } = skillOf(f, f.act!.slot)
  return { x: perch.x + f.act!.tx * side!, z: perch.z + f.act!.tz * side! }
}
/** Nửa bề ngang của người khi chạm tường. */
const BODY = 0.3
/** Kéo về cờ mất bao lâu, chưa tính cú nhảy. */
export const pullTime = (f: Fighter, act: Act): number => dist(act.tx - act.x0, act.tz - act.z0) / skillOf(f, act.slot).speed!
/** Đang bị ai đó kéo về cờ: không đi, không ra chiêu được, tới nơi thì thôi. */
export const isDragged = (s: State, i: number): boolean =>
  s.f.some(({ act }, n) => act?.phase === 'active' && skillOf(s.f[n]!, act.slot).kind === 'drag' && act.hits.includes(i) && act.t < pullTime(s.f[n]!, act) - 1e-9)
/** Đang diễn hoặc đang nhảy ở cờ thì đây là các ô sắp sập. */
export function doomedBy(s: State, i: number): number[] {
  const { act } = s.f[i]!
  return act && skillOf(s.f[i]!, act.slot).kind === 'drag' ? ringAt(s.arena, act.tx, act.tz, QUAKE.ring) : []
}
/** Tường chặn người ở mọi độ cao, trừ lúc đang phóng Siêu nảy, đứng trên đinh ba hoặc đang kéo về cờ. */
function collide(s: State, i: number): void {
  const f = s.f[i]!
  if (f.falling || isDragged(s, i) || (f.act?.phase === 'active' && ['leap', 'dance', 'drag'].includes(skillOf(f, f.act.slot).kind))) return
  for (const tile of wallsOf(s.arena)) {
    const x = f.x - (tile % s.arena.cols) - 0.5
    const z = f.z - Math.floor(tile / s.arena.cols) - 0.5
    const inX = 0.5 + BODY - Math.abs(x)
    const inZ = 0.5 + BODY - Math.abs(z)
    if (inX <= 0 || inZ <= 0) continue
    // Đẩy ra theo mặt gần nhất; đang văng vào mặt đó thì bật ngược lại
    const [axis, k, out] = inX < inZ ? ['x', 'kx', Math.sign(x) || 1] as const : ['z', 'kz', Math.sign(z) || 1] as const
    f[axis] += out * Math.min(inX, inZ)
    if (f[k] * out >= 0) continue
    if (Math.abs(f[k]) > RECOVER) s.events.push({ type: 'bump', who: i, speed: Math.abs(f[k]) })
    f[k] *= -EVENTS.wall.bounce
  }
}

/** Ult phá tường trong vùng trúng. */
function breakWalls(s: State, who: number, hit: (x: number, z: number) => boolean): void {
  for (const [x, z] of smash(s.arena, hit)) s.events.push({ type: 'smash', who, x, z })
}

function runAct(s: State, i: number, hold: boolean, hits: Hit[]): void {
  const f = s.f[i]!
  const act = f.act
  if (!act) return
  const skill = moveOf(f, act)
  act.t += DT
  if (act.phase === 'windup') {
    if (act.t <= skill.windup - AIM_LOCK) { act.dx = f.fx; act.dz = f.fz }
    if (act.t < skill.windup - 1e-9) return
    act.phase = 'active'
    act.t = 0
    act.x0 = f.x
    act.y0 = f.y
    act.z0 = f.z
    if (skill.self === 'unstoppable') f.unstoppable = (skill.immune ?? skill.active) + DT
    if (skill.kind === 'haste') f.haste = HASTE.time
    if (skill.kind === 'toss') s.darts.push({ owner: i, x: f.x, z: f.z, dx: act.dx, dz: act.dz, left: skill.range, timed: act.timed })
    if (skill.kind === 'guard') f.guard = GUARD.time
    if (skill.kind === 'flag') plant(s, i, act, skill.range)
    if (skill.kind === 'empower') { f.zaps = skill.blows!.count; f.zapFor = skill.blows!.time }
    if (skill.kind === 'dance') {
      Object.assign(f, { kx: 0, kz: 0, launched: false, slow: 0 }) // bám vào đinh ba nên thôi văng
      act.tx = act.tz = 0
    }
    if (skill.kind === 'drag') {
      Object.assign(f, { kx: 0, kz: 0, launched: false })
      const length = dist(act.tx - f.x, act.tz - f.z)
      if (length > 1e-9) { act.dx = (act.tx - f.x) / length; act.dz = (act.tz - f.z) / length }
      breakWalls(s, i, (x, z) => alongLane(x - f.x, z - f.z, act, length + 0.5, skill.half! + 0.5))
    }
    if (act.zap) breakWalls(s, i, (x, z) => inFront(x - f.x, z - f.z, act, skill.range))
    if (!['leap', 'dance', 'drag'].includes(skill.kind) && !isChanneling(f)) strike(s, i, act) // các loại này tự báo lúc giáng, bung, bổ
  }

  if (skill.kind === 'drag') return // runDrags lo phần còn lại

  const done = act.t >= skill.active - 1e-9 || (isChanneling(f) && !hold)
  let grab: (() => void) | null = null // chỉ tóm được một người, gần nhất
  let reach = Infinity
  for (const to of foesOf(s, i)) {
    if (act.hits.includes(to)) continue
    const o = s.f[to]!
    if (!act.zap && blocked(s.arena, f.x, f.z, o.x, o.z)) continue // nấp sau tường; Ult thì tính riêng, xuyên qua được
    const x = o.x - f.x
    const z = o.z - f.z
    const along = x * act.dx + z * act.dz
    const across = Math.abs(x * act.dz - z * act.dx)
    const d = dist(x, z)
    const push = (dx: number, dz: number) => {
      act.hits.push(to)
      hits.push({ by: i, to, slot: act.zap ? 3 : act.slot, skill, dx, dz, scale: 1, timed: act.timed })
    }
    const front = inFront(x, z, act, skill.range)
    if (skill.kind === 'melee' && front) push(act.dx, act.dz)
    if (skill.kind === 'throw' && front && d < reach && !act.hits.length) { reach = d; grab = () => push(-act.dx, -act.dz) }
    if (skill.kind === 'line' && along > -0.3 && along <= skill.range && across <= skill.half!) push(act.dx, act.dz)
    if (skill.kind === 'dash' && d <= skill.half!) {
      const side = x * -act.dz + z * act.dx >= -1e-9 ? 1 : -1 // trúng ngay tâm: luôn hất về cùng một bên
      if (skill.sideways) push(-act.dz * side, act.dx * side)
      else push(act.dx, act.dz)
    }
  }
  grab?.()

  switch (skill.kind) {
    case 'leap':
      if (done) {
        slamDown(s, i, act)
        radial(s, i, hits, 1)
      }
      break
    case 'dance':
      if (done) { // thả rơi từ mặt sàn: bước sau tự đáp như một cú nảy thường, dưới chân không có ô thì rơi
        f.y = 0
        f.vy = 0
        if (tileAt(s.arena, f.x, f.z) !== undefined) splash(s, i)
      }
      break
    case 'spin':
      act.dx = f.fx
      act.dz = f.fz
      f.heavy = 2 * DT // nặng tới khi thôi xoay
      if (done) release(s, i, hits)
      else sweep(s, i, hits)
      break
    case 'punch':
      act.dx = f.fx
      act.dz = f.fz
      if (done) release(s, i, hits)
      break
    case 'channel':
      if (done) release(s, i, hits)
      break
  }
  if (done) f.act = null
}

/** Giáng xuống sàn rồi bật lên như thường. */
function slamDown(s: State, i: number, act: Act): void {
  const f = s.f[i]!
  f.y = 0
  f.vy = bounceSpeed(f.char) // giáng đúng vào hố thì vẫn bật lên được một lần
  f.rest = CHARACTERS[f.char].dwell
  f.since = 0
  f.tap = null
  f.boost = false
  s.events.push({ type: 'land', who: i, x: f.x, z: f.z })
  strike(s, i, act)
}

/** Nằm trong dải thẳng trước mặt, dài length ô. */
const alongLane = (x: number, z: number, act: Act, length: number, half: number): boolean => {
  const along = x * act.dx + z * act.dz
  return along > -0.3 && along <= length && Math.abs(x * act.dz - z * act.dx) <= half
}

/** Cắm cờ giữa ô xa nhất còn đứng được theo hướng này; hố thì ném qua, tường thì dừng trước mặt. */
function plant(s: State, i: number, act: Act, range: number): void {
  const f = s.f[i]!
  s.flags = s.flags.filter(g => g.owner !== i)
  for (let d = range; d >= 0; d -= 0.25) {
    const x = Math.floor(f.x + act.dx * d) + 0.5
    const z = Math.floor(f.z + act.dz * d) + 0.5
    if (tileAt(s.arena, x, z) === undefined || wallsOf(s.arena).includes(indexOf(s.arena, x, z)) || blocked(s.arena, f.x, f.z, x, z)) continue
    s.flags.push({ owner: i, x, z, left: FLAG.time })
    return
  }
}

/** Cờ hết giờ, chủ rơi hoặc ô bên dưới sập thì mất; đang có người kéo về thì còn đứng. */
function runFlags(s: State): void {
  s.flags = s.flags.filter(g => {
    const { act, falling } = s.f[g.owner]!
    if (falling) return false
    if (act && skillOf(s.f[g.owner]!, act.slot).kind === 'drag') return true
    g.left -= DT
    return g.left > 1e-9 && tileAt(s.arena, g.x, g.z) !== undefined
  })
}

/**
 * Prince bay về cờ, gom ai chạm phải, rồi nhảy dậm sập vòng ô quanh cờ.
 * Làm lần lượt từng việc cho mọi người, để hai người cùng kéo một lúc thì không ai được tính trước.
 */
function runDrags(s: State, hits: Hit[]): void {
  const all = s.f.flatMap((f, i) => (f.act?.phase === 'active' && skillOf(f, f.act.slot).kind === 'drag' ? [{ f, i, act: f.act }] : []))
  for (const { f } of all) f.unstoppable = 2 * DT // tới khi dậm xong
  for (const { f, i, act } of all) {
    const pull = pullTime(f, act)
    if (act.t - DT >= pull - 1e-9) continue // đã tới cờ
    const { half, speed } = skillOf(f, act.slot)
    const go = (Math.min(act.t, pull) - Math.max(0, act.t - DT)) * speed!
    const last = act.t >= pull - 1e-9
    for (const n of foesOf(s, i)) {
      const o = s.f[n]!
      const held = act.hits.includes(n)
      if (isImmune(o)) { if (held) act.hits.splice(act.hits.indexOf(n), 1); continue } // vừa ra chiêu miễn đẩy thì tuột khỏi giáo
      if (held) { o.x += act.dx * go; o.z += act.dz * go }
      else {
        if (isDragged(s, n) || !alongLane(o.x - f.x, o.z - f.z, act, 0.5, half!)) continue
        if (isChanneling(o)) force(s, n, hits)
        act.hits.push(n)
        Object.assign(o, { kx: 0, kz: 0, vy: 0, rest: 0, launched: false })
        s.events.push({ type: 'hit', who: n, by: i, slot: act.slot, speed: 0, timed: act.timed, combo: 0 })
      }
      // Kéo dần sát vào Prince, tới nơi thì chắc chắn đứng trong ô cờ
      const d = dist(o.x - f.x, o.z - f.z)
      const k = d <= 0.4 ? 1 : last ? 0.4 / d : Math.max(0.85, 0.4 / d)
      o.x = f.x + (o.x - f.x) * k
      o.z = f.z + (o.z - f.z) * k
    }
  }
  const slams = all.filter(({ f, act }) => act.t >= pullTime(f, act) + QUAKE.jump - 1e-9)
  for (const { f, i, act } of slams) {
    slamDown(s, i, act)
    const ring = ringAt(s.arena, act.tx, act.tz, QUAKE.ring)
    breakWalls(s, i, (x, z) => ring.includes(indexOf(s.arena, x, z)))
    collapse(s.arena, ring, QUAKE.time)
    s.flags = s.flags.filter(g => g.owner !== i)
    f.act = null
  }
  for (const { act } of all) mend(s.arena, indexOf(s.arena, act.tx, act.tz)) // ô cờ luôn còn để đáp
}

/** Đánh thường: hình quạt 120 độ; đứng chồng lên nhau thì hướng nào cũng trúng. */
function inFront(x: number, z: number, act: Act, range: number): boolean {
  const d = dist(x, z)
  return d <= range && (d < 0.5 || (x * act.dx + z * act.dz) / d > 0.5)
}

function strike(s: State, i: number, act: Act): void {
  const f = s.f[i]!
  s.events.push({ type: 'strike', who: i, slot: act.slot, x: f.x, z: f.z, dx: act.dx, dz: act.dz, ...(act.zap && { zap: true }) })
}

/** Cú đáp của Tung tăng: làm chậm mọi người đứng gần, không đẩy. */
function splash(s: State, i: number): void {
  const f = s.f[i]!
  const { range, time, speed } = skillOf(f, f.act!.slot).splash!
  strike(s, i, f.act!)
  for (const n of foesOf(s, i)) {
    const o = s.f[n]!
    if (dist(o.x - f.x, o.z - f.z) > range || isImmune(o)) continue
    o.slow = Math.max(o.slow, time)
    o.slowTo = speed
  }
}

/** Ép tung sớm chiêu đang vận. */
function force(s: State, i: number, hits: Hit[]): void {
  s.events.push({ type: 'forced', who: i })
  release(s, i, hits)
  s.f[i]!.act = null
}

/** Tung chiêu đang vận với lực đang có: thả phím, hết giờ hoặc bị ép. */
function release(s: State, i: number, hits: Hit[]): void {
  const f = s.f[i]!
  const act = f.act!
  const skill = skillOf(f, act.slot)
  const scale = skill.early!(chargeOf(skill, act))
  if (skill.kind === 'spin') {
    s.slams.push({ owner: i, x: f.x, z: f.z, dx: act.dx, dz: act.dz, length: laneOf(skill, act), scale, left: skill.drop!, timed: act.timed })
  } else if (skill.kind === 'punch') punch(s, i, act, scale, hits)
  else {
    strike(s, i, act)
    radial(s, i, hits, scale)
  }
}

/** Cú đấm lò xo: trúng mọi người trên đường thẳng, đứng càng gần càng mạnh. */
function punch(s: State, i: number, act: Act, scale: number, hits: Hit[]): void {
  const f = s.f[i]!
  const skill = skillOf(f, act.slot)
  const length = laneOf(skill, act)
  s.events.push({ type: 'strike', who: i, slot: act.slot, x: f.x, z: f.z, dx: act.dx, dz: act.dz, length })
  for (const to of foesOf(s, i)) {
    const o = s.f[to]!
    const x = o.x - f.x
    const z = o.z - f.z
    const along = x * act.dx + z * act.dz
    if (along <= -0.3 || along > length || Math.abs(x * act.dz - z * act.dx) > skill.half! || blocked(s.arena, f.x, f.z, o.x, o.z)) continue
    hits.push({ by: i, to, slot: act.slot, skill, dx: act.dx, dz: act.dz, scale: scale * (1 - (1 - skill.rim!) * Math.max(0, along / skill.range)), timed: act.timed })
  }
}

/** Búa quét quanh người: gạt nhẹ ra xa và làm chậm, không gây văng. */
function sweep(s: State, i: number, hits: Hit[]): void {
  const f = s.f[i]!
  const act = f.act!
  const skill = skillOf(f, act.slot)
  const { range, power, every } = skill.sweep!
  if (Math.floor(act.t / every) !== Math.floor((act.t - DT) / every)) act.hits = [] // sang vòng mới
  for (const to of foesOf(s, i)) {
    const o = s.f[to]!
    const x = o.x - f.x
    const z = o.z - f.z
    const d = dist(x, z)
    if (d > range || act.hits.includes(to)) continue
    act.hits.push(to)
    const [dx, dz] = d < 0.05 ? [act.dx, act.dz] : [x / d, z / d]
    hits.push({ by: i, to, slot: 0, skill: { ...skill, interrupt: 'none', power, angle: 0 }, dx, dz, scale: 1, timed: 0 })
  }
}

/** Đẩy ra mọi phía quanh người dùng chiêu. */
function radial(s: State, i: number, hits: Hit[], scale: number): void {
  const f = s.f[i]!
  const act = f.act!
  const skill = skillOf(f, act.slot)
  breakWalls(s, i, (x, z) => dist(x - f.x, z - f.z) <= skill.range)
  for (const to of foesOf(s, i)) {
    const o = s.f[to]!
    const x = o.x - f.x
    const z = o.z - f.z
    const d = dist(x, z)
    if (d > skill.range) continue
    const [dx, dz] = d < 0.05 ? [act.dx, act.dz] : [x / d, z / d]
    const fall = skill.rim === undefined ? (1 - RIM) * Math.max(0, d / skill.range - 0.5) * 2 : ((1 - skill.rim) * d) / skill.range
    hits.push({ by: i, to, slot: act.slot, skill, dx, dz, scale: scale * (1 - fall), timed: act.timed })
  }
}

function runSlams(s: State, hits: Hit[]): void {
  s.slams = s.slams.filter(w => {
    w.left -= DT
    if (w.left > 1e-9) return true
    s.events.push({ type: 'strike', who: w.owner, slot: 3, x: w.x, z: w.z, dx: w.dx, dz: w.dz, length: w.length })
    const skill = skillOf(s.f[w.owner]!, 3)
    const inLane = (px: number, pz: number) => {
      const x = px - w.x
      const z = pz - w.z
      const along = x * w.dx + z * w.dz
      return along > -0.3 && along <= w.length && Math.abs(x * w.dz - z * w.dx) <= skill.half!
    }
    breakWalls(s, w.owner, inLane)
    for (const to of foesOf(s, w.owner)) {
      if (!inLane(s.f[to]!.x, s.f[to]!.z)) continue
      hits.push({ by: w.owner, to, slot: 3, skill, dx: w.dx, dz: w.dz, scale: w.scale, timed: w.timed })
    }
    return false
  })
}

/** Đinh ba bay từng bước: trúng người gần nhất trên đường bay, gặp tường hoặc hết tầm thì thôi. */
function runDarts(s: State, hits: Hit[]): void {
  s.darts = s.darts.filter(d => {
    const skill = skillOf(s.f[d.owner]!, 1)
    const reach = Math.min(d.left, skill.speed! * DT)
    let to = -1
    let near = Infinity
    for (const n of foesOf(s, d.owner)) {
      const o = s.f[n]!
      const x = o.x - d.x
      const z = o.z - d.z
      const along = x * d.dx + z * d.dz
      if (along < -0.3 || along > reach + 0.3 || along >= near || Math.abs(x * d.dz - z * d.dx) > skill.half! || blocked(s.arena, d.x, d.z, o.x, o.z)) continue
      near = along
      to = n
    }
    if (to >= 0) {
      hits.push({ by: d.owner, to, slot: 1, skill, dx: d.dx, dz: d.dz, scale: 1, timed: d.timed })
      return false
    }
    const x = d.x + d.dx * reach
    const z = d.z + d.dz * reach
    const { cols, rows } = MODES[s.mode]
    if (x < -1 || z < -1 || x > cols + 1 || z > rows + 1) return false // bay khỏi sàn thì thôi
    if (blocked(s.arena, d.x, d.z, x, z)) {
      s.events.push({ type: 'stick', who: d.owner, x: d.x, z: d.z, dx: d.dx, dz: d.dz })
      return false
    }
    d.x = x
    d.z = z
    d.left -= reach
    return d.left > 1e-9
  })
}

/** Gom mọi đòn của bước này: ép tung chiêu trước, rồi hiệu ứng, cuối cùng mới tính lực đẩy. */
function resolve(s: State, hits: Hit[]): void {
  const immune = s.f.map(isImmune)
  for (let n = 0; n < hits.length; n++) { // chiêu bị ép có thể thêm đòn mới vào cuối danh sách
    const h = hits[n]!
    const f = s.f[h.to]!
    if (immune[h.to] || !f.act) continue
    if (h.skill.interrupt === 'cancel') f.act = null
    else if (h.skill.interrupt === 'force' && isChanneling(f)) force(s, h.to, hits)
  }
  const wasLaunched = s.f.map(f => f.launched)
  const spots = s.f.map(({ x, z }) => ({ x, z })) // hai người quăng nhau cùng lúc thì đổi chỗ, không ai được tính trước
  for (const h of hits) {
    const f = s.f[h.to]!
    if (f.falling) continue
    if (immune[h.to]) { s.events.push({ type: 'resist', who: h.to }); continue }
    const basic = h.skill.interrupt === 'none'
    if (basic && wasLaunched[h.to]) continue // đánh thường không cộng lực vào người đang văng
    if (!basic) f.combo = f.launched ? f.combo + 1 : 1
    const chain = basic ? 1 : 1 + COMBO.step * Math.min(COMBO.max, f.combo - 1)
    const v = (h.skill.power * (basic ? 1 : MODES[s.mode].power[s.f[h.by]!.char]) * h.scale * chain * TIMED.power[h.timed]!) / massOf(f)
    const a = (h.skill.angle * Math.PI) / 180
    const flat = clean(Math.cos(a))
    f.kx += h.dx * v * flat
    f.kz += h.dz * v * flat
    if (h.skill.kind === 'throw') { // nhấc lên ngay trên đầu người quăng rồi mới ném, nên luôn ra tới sau lưng
      Object.assign(f, spots[h.by])
      f.vy = Math.max(0, f.vy)
    }
    if (basic) f.slow = Math.max(f.slow, SLOW.time) // đang bị chậm lâu hơn thì giữ nguyên
    else {
      f.rest = 0 // trúng kỹ năng thì bật khỏi bạt ngay
      f.boost = false
      f.streak = 0
      f.vy += v * clean(Math.sin(a))
      f.launched = true
      f.stun = h.slot === 3 ? STUN.ult : STUN.skill
    }
    s.events.push({ type: 'hit', who: h.to, by: h.by, slot: h.slot, speed: v, timed: h.timed, combo: basic ? 0 : f.combo })
  }
}

/** Người đang văng có rơi không, nếu cứ lái hướng này (và bấm chiêu này) còn mọi đối thủ đứng yên? */
export function falls(s: State, i: number, input: Input = IDLE): boolean {
  if (!s.f[i]!.launched) return false
  const c = structuredClone(s)
  c.slams = []
  c.darts = []
  c.f.forEach((o, n) => { if (n !== i) o.act = null })
  const inputs = c.f.map((_, n) => (n === i ? input : IDLE))
  const me = c.f[i]!
  // Lên đinh ba hay bay về cờ thì hết văng nhưng chưa chắc có chỗ đáp: chờ tới lúc chạm sàn
  for (let n = 0; n < 600 && (me.launched || me.act?.phase === 'active' && ['dance', 'drag'].includes(skillOf(me, me.act.slot).kind)) && !me.falling; n++) step(c, inputs)
  if (!me.launched && !me.falling && me.y === 0 && me.vy === 0) step(c, inputs)
  return me.falling
}

/** Chiêu kéo được mình về: lướt, phóng, nhảy lên đinh ba, bay về cờ hoặc tăng tốc, đã dùng được. */
export const escapes = (s: State, i: number): Slot[] =>
  ([1, 2, 3] as const).filter(slot => s.f[i]!.cds[slot] <= 0 && inReach(s, i, slot) && ['dash', 'leap', 'dance', 'drag', 'haste'].includes(skillOf(s.f[i]!, slot).kind))

/** Chắc chắn rơi: lái ngược hướng văng hay lái vào giữa, kèm chiêu cứu nào cũng không kịp. */
export function willFall(s: State, i: number): boolean {
  const f = s.f[i]!
  if (!falls(s, i)) return false
  const { cols, rows } = MODES[s.mode]
  const ways = [[-f.kx, -f.kz], [cols / 2 - f.x, rows / 2 - f.z]].map(([x, z]) => {
    const d = dist(x!, z!) || 1
    return { mx: x! / d, mz: z! / d }
  })
  return ways.every(way => [null, ...escapes(s, i)].every(press => falls(s, i, { ...way, press })))
}
