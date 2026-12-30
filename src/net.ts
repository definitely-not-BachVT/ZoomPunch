// Đấu online: hai máy cùng chạy một trận và chỉ gửi phím bấm cho nhau. Phím của đối thủ chưa tới thì đoán;
// đoán sai thì quay lại đúng bước đó rồi chạy lại (rollback). Không biết gì về đường truyền hay hình ảnh.
import { DT, step, type Fighter, type Input, type SimEvent, type State } from './sim.ts'
import type { Slot } from './data.ts'

/** Phím của mình có tác dụng sau chừng này bước, để đỡ phải đoán. Nhún chỉ cho lệch 0,1 giây nên không được dài. */
export const DELAY = 2
/** Đoán xa nhất chừng này bước, quá thì đứng chờ đối thủ. */
export const MAX_GUESS = 12
/** Cứ chừng này bước thì so kết quả hai máy một lần. */
const CHECK = Math.round(1 / DT)
/** Hai máy không bao giờ cách nhau tới chừng này bước; gói nào vượt quá là gói hỏng. */
const FAR = 64
/** Cùng một tiếng hay hiệu ứng mà cách nhau dưới chừng này bước là do chạy lại, không phát nữa. Mọi nhịp lặp trong luật đều dài hơn. */
const ECHO = 10

export type Keys = { mx: number; mz: number; press: Slot | null; jump: boolean; /** Mọi chiêu đang giữ phím. */ hold: ReadonlySet<Slot> }

/** Phím của một bước, gói trong một số nguyên 22 bit: mx 7, mz 7, chiêu 3, nhún 1, bốn phím đang giữ 4. */
export type Bits = number
const FULL = 63
export function pack({ mx, mz, press, jump, hold }: Keys): Bits {
  const axis = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * FULL) + FULL
  let held = 0
  for (const slot of hold) held |= 1 << slot
  return axis(mx) | (axis(mz) << 7) | ((press === null ? 0 : press + 1) << 14) | (Number(jump) << 17) | (held << 18)
}
export const NONE: Bits = pack({ mx: 0, mz: 0, press: null, jump: false, hold: new Set() })
/** Đoán bước kế tiếp: vẫn đi và giữ phím như cũ, nhưng không bấm lại chiêu hay nhún. */
const guess = (bits: Bits): Bits => bits & ~(0b1111 << 14)

/** Giữ phím chiêu nào chỉ có nghĩa với chiêu đang vận, nên phải xét theo trận ở đúng bước đó. */
export function unpack(bits: Bits, s: State, i: number): Input {
  const press = (bits >> 14) & 7
  return {
    mx: ((bits & 127) - FULL) / FULL, mz: (((bits >> 7) & 127) - FULL) / FULL,
    press: press ? (press - 1) as Slot : null, jump: ((bits >> 17) & 1) === 1,
    hold: ((bits >> (18 + (s.f[i]!.act?.slot ?? 0))) & 1) === 1,
  }
}

/** Dấu vân tay của trận (FNV-1a), để hai máy so với nhau. */
export function hashOf(s: State): number {
  let h = 0x811c9dc5
  for (const c of JSON.stringify(s)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193)
  return h >>> 0
}

export type Packet = {
  /** Phím từ bước from trở đi: mọi bước bên kia chưa báo nhận, nên mất gói hay nối lại đều không sao. */
  from: number
  bits: Bits[]
  /** Đã nhận phím của bên kia tới trước bước này. */
  have: number
  /** Đang ở bước nào và đang đi trước bên kia bao nhiêu bước, để hai máy chạy đều nhau. */
  frame: number
  lead: number
  check: { frame: number; hash: number } | null
  /** Chủ phòng gửi khi hai máy lệch nhau: trận đúng ở bước check.frame. */
  state?: State
}

/** Người đang trúng chiêu cũng ghi bằng số thứ tự, nên phải đổi theo. */
const turned = (f: Fighter): Fighter => (f.act?.hits.length ? { ...f, act: { ...f.act, hits: f.act.hits.map(n => 1 - n) } } : f)
/** Trận dưới mắt người me: giao diện luôn coi người chơi là số 0, nên với khách thì đổi chỗ hai người. Chỉ để vẽ, đừng chạy tiếp từ đây. */
export function seenBy(s: State, me: 0 | 1): State {
  if (me === 0) return s
  const winner = typeof s.winner === 'number' ? 1 - s.winner : s.winner
  return { ...s, winner, f: [turned(s.f[1]!), turned(s.f[0])], slams: s.slams.map(w => ({ ...w, owner: 1 - w.owner })), darts: s.darts.map(d => ({ ...d, owner: 1 - d.owner })), flags: s.flags.map(g => ({ ...g, owner: 1 - g.owner })), events: s.events.map(swap) }
}
/** Những số nguyên dùng để tra bảng hay đếm: phải bằng đúng, lệch một chút là hỏng trận. */
const EXACT = new Set(['slot', 'timed', 'hits', 'streak', 'combo', 'zaps', 'owner', 'who', 'by', 'winner', 'seed', 'tile', 'tiles', 'blew', 'cols', 'rows', 'wear'])
/** Hai trận gần như một: cùng cấu trúc, cùng chữ, số chỉ lệch chút xíu do trình duyệt tính khác nhau. b tới từ máy khác, nên có thể là bất cứ thứ gì. */
function close(a: unknown, b: unknown, name = ''): boolean {
  if (typeof a === 'number' && typeof b === 'number') return EXACT.has(name) ? a === b : Math.abs(a - b) < 1e-4
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b
  const keys = Object.keys(a)
  return Array.isArray(a) === Array.isArray(b) && keys.length === Object.keys(b).length
    && keys.every(k => Object.hasOwn(b, k) && close((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], Array.isArray(a) || name === 'wear' ? name : k)) // wear: khóa là số ô
}
const swap = (e: SimEvent): SimEvent => ({ ...e, who: 1 - e.who, ...('by' in e && { by: 1 - e.by }) })

const whole = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0
const isBits = (v: unknown): boolean => whole(v) && v < 1 << 22 && (v & 127) <= 2 * FULL && ((v >> 7) & 127) <= 2 * FULL && ((v >> 14) & 7) <= 4
/** Gói từ máy khác gửi tới có đúng dạng không: gói hỏng không được làm treo hay sập máy này. */
export function isPacket(v: unknown): v is Packet {
  const p = v as Packet | null
  return typeof p === 'object' && p !== null && whole(p.from) && whole(p.have) && whole(p.frame) && Number.isSafeInteger(p.lead)
    && Array.isArray(p.bits) && p.bits.length <= FAR && p.bits.every(isBits)
    && (p.check === null || (typeof p.check === 'object' && whole(p.check.frame) && whole(p.check.hash)))
}

export class Session {
  /** Trận đang vẽ, có thể còn phần đoán, và trận ở bước ngay trước. */
  state: State
  before: State
  /** Trận ở bước gần nhất đã đủ phím của cả hai: thắng thua chỉ xét ở đây. */
  final: State
  frame = 0
  /** Hai máy ra kết quả khác hẳn nhau: không đấu tiếp được. */
  split = false
  /** Đang đứng chờ phím của đối thủ. */
  waiting = false
  readonly me: 0 | 1
  /** Phím từng bước của hai người; used: phím đối thủ đã dùng khi chạy, có thể là đoán. */
  private readonly keys: [Bits[], Bits[]]
  private readonly used: Bits[] = []
  /** Trận ở đầu mỗi bước chưa chốt. */
  private readonly saved = new Map<number, State>()
  private sure = 0
  private dirty = Infinity
  private acked = 0
  private lead = 0
  private theirLead = 0
  private rested = 0
  /** Bước vừa lấy trận của chủ phòng: mỗi lần so chỉ được sửa một lần, không thì nhích dần được. */
  private repaired = -1
  private mine: { frame: number; hash: number; state: State } | null = null
  private theirs: Packet['check'] = null
  private readonly played = new Map<string, number>()

  /** me: 0 là chủ phòng, 1 là khách. Hai máy phải bắt đầu từ cùng một trận. */
  constructor(start: State, me: 0 | 1) {
    this.me = me
    this.state = structuredClone(start)
    this.before = this.final = structuredClone(start)
    this.saved.set(0, this.final)
    const empty = () => Array<Bits>(DELAY).fill(NONE) // những bước đầu chưa ai kịp bấm
    this.keys = [empty(), empty()]
    this.acked = DELAY
  }

  private get foe() { return this.keys[1 - this.me]! }

  /** Chạy một bước với phím vừa đọc. Trả về những việc mới xảy ra cần phát tiếng và hiệu ứng. Khi waiting thì phím chưa được dùng. */
  tick(bits: Bits): SimEvent[] {
    const news = this.settle()
    // Đi trước đối thủ thì thỉnh thoảng nghỉ một bước cho họ theo kịp
    const ahead = (this.lead - this.theirLead) / 2 >= 1 && this.rested >= ECHO
    this.waiting = this.frame - this.foe.length >= MAX_GUESS || ahead
    if (ahead) { this.lead--; this.theirLead++; this.rested = 0 }
    if (this.waiting) return news
    this.rested++
    const own = this.keys[this.me]!
    while (own.length <= this.frame + DELAY) own.push(bits)
    this.run(news)
    this.confirm(news)
    return news
  }

  /** Chạy bước hiện tại, dùng phím thật nếu đã có. */
  private run(news: SimEvent[]): void {
    const n = this.frame
    const { foe, me } = this
    const theirs = foe[n] ?? guess(foe.at(-1)!)
    this.used[n] = theirs
    const own = this.keys[me]![n]!
    this.before = structuredClone(this.state)
    this.saved.set(n, this.before)
    step(this.state, (me ? [theirs, own] : [own, theirs]).map((bits, i) => unpack(bits, this.state, i)))
    this.frame++
    for (const e of this.state.events) if (e.type !== 'fall' && this.fresh(e, n)) news.push(e)
  }

  /** Việc này đã phát ở gần bước n chưa. */
  private fresh(e: SimEvent, n: number): boolean {
    const id = [e.type, e.who, 'slot' in e ? e.slot : '', 'by' in e ? e.by : '', ...(e.type === 'smash' ? [e.x, e.z] : [])].join()
    const at = this.played.get(id)
    if (at !== undefined && Math.abs(n - at) < ECHO) return false
    this.played.set(id, n)
    return true
  }

  /** Quay lại bước đầu tiên đã đoán sai rồi chạy lại tới hiện tại. */
  private settle(): SimEvent[] {
    const news: SimEvent[] = []
    if (this.dirty <= this.frame) {
      const now = this.frame
      this.frame = this.dirty
      this.state = structuredClone(this.saved.get(this.dirty)!)
      while (this.frame < now) this.run(news)
    }
    this.dirty = Infinity
    this.confirm(news)
    return news
  }

  /** Chốt các bước đã đủ phím. Rơi khỏi sàn chỉ báo ở đây, vì đoán nhầm thì không rút lại được. */
  private confirm(news: SimEvent[]): void {
    const end = Math.min(this.foe.length, this.frame)
    while (this.sure < end) {
      this.saved.delete(this.sure++)
      this.final = this.saved.get(this.sure) ?? structuredClone(this.state)
      news.push(...this.final.events.filter(e => e.type === 'fall' && this.fresh(e, this.sure)))
      if (this.sure % CHECK === 0) this.mine = { frame: this.sure, hash: hashOf(this.final), state: this.final }
    }
  }

  packet(): Packet {
    const { mine, theirs } = this
    const split = this.me === 0 && mine && theirs && mine.frame === theirs.frame && mine.hash !== theirs.hash
    return {
      from: this.acked, bits: this.keys[this.me]!.slice(this.acked, this.acked + FAR), have: this.foe.length, frame: this.frame, lead: this.lead,
      check: mine && { frame: mine.frame, hash: mine.hash }, ...(split && { state: mine.state }),
    }
  }

  /** Nhận gói của đối thủ, gói hỏng thì bỏ, gói cũ hay trùng thì bỏ qua phần đã biết. */
  receive(p: unknown): void {
    if (!isPacket(p) || Math.abs(p.frame - this.frame) > FAR) return
    this.acked = Math.max(this.acked, Math.min(p.have, this.keys[this.me]!.length))
    this.theirLead = p.lead
    this.lead = this.frame - p.frame
    this.theirs = p.check
    for (let n = this.foe.length; n >= p.from && n < p.from + p.bits.length && n < this.frame + FAR; n++) {
      const bits = p.bits[n - p.from]!
      this.foe.push(bits)
      if (n < this.frame && this.used[n] !== bits) this.dirty = Math.min(this.dirty, n)
    }
    if (p.state && p.check && this.me === 1) this.repair(p.state, p.check.frame)
  }

  /** Hai máy lệch nhau một chút: lấy trận của chủ phòng ở bước đó rồi chạy lại tới hiện tại. Lệch nhiều thì không tin, dừng trận. */
  private repair(state: State, frame: number): void {
    if (this.mine?.frame !== frame || this.repaired === frame) return // đã sang lần so khác, hoặc đã sửa rồi
    if (!close(JSON.parse(JSON.stringify(this.mine.state)), state)) { this.split = true; return }
    const hash = hashOf(state)
    if (this.mine.hash === hash) return
    this.repaired = frame
    state.arena.next ??= Infinity // JSON không ghi được vô cực
    this.mine = { frame, hash, state }
    this.saved.clear()
    this.saved.set(frame, state)
    this.sure = this.dirty = frame
  }
}
