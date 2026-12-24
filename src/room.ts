// Phòng đấu online phía trình duyệt: vào phòng, sẵn sàng, gửi nhận gói của trận, mất mạng thì nối lại. Không biết gì về giao diện.
import { CHARACTERS, type CharId } from './data.ts'
import { Session } from './net.ts'
import { CLOSE, LETTERS } from './room-codes.ts'
import { createMatch } from './sim.ts'

/** Vắng quá chừng này mili giây giữa trận thì thua. */
const GRACE = 10_000
/** Hỏi máy chủ mà chừng này mili giây không thấy trả lời thì coi như đường truyền đã đứt. */
const DEAD = 4000
const RETRY = 500
/** Ngoài trận mà chừng này mili giây chưa vào được máy chủ thì báo, và thử lại thưa hơn: có khi máy chủ đã hết lượt trong ngày. */
const STUCK = 10_000
const RETRY_SLOW = 5000
/** Im lặng chừng này mili giây thì báo cho người chơi biết. */
const SILENT = 1000
/** Trận ngừng chạy chừng này mili giây là do mình chuyển thẻ hay khóa màn hình. */
const AWAY = 1000
/** Mỗi bước trận chạy được thì bớt chừng này mili giây chờ. */
const CREDIT = 200
/** Vắng ít nhất chừng này phần thời gian cho phép thì mới tin lời báo mình thua: hai máy đo lệch nhau một chút. */
const LONG = 0.7
/** Ngoài trận thì được vắng lâu hơn: chủ phòng dùng điện thoại hay rời trang để gửi link. */
const LOBBY = 600_000

/** Vì sao rời phòng. left: đối thủ bỏ đi hoặc vắng quá lâu; lost: chính mình vắng quá lâu; split: hai máy ra kết quả khác nhau; version: hai máy khác bản game. */
export type End = keyof typeof CLOSE | 'left' | 'lost' | 'split' | 'version'

export type RoomOptions = {
  /** ws://máy-chủ hoặc wss://máy-chủ. */
  url: string
  code: string
  /** 0: chủ phòng, 1: khách. */
  me: 0 | 1
  /** Khóa giữ chỗ ngồi, để nối lại đúng chỗ cũ. */
  key: string
  build: string
  grace?: number
  /** Gọi mỗi khi có gì đổi: đối thủ vào, ra, sẵn sàng. */
  onChange?: (room: Room) => void
  onStart: (session: Session) => void
  /** playing: đang giữa trận thì kết thúc. */
  onEnd: (why: End, playing: boolean) => void
}

/** Lời sẵn sàng cho ván thứ n. seed do chủ phòng chọn; null: sàn cố định. */
type Hello = { n: number; build: string; char: CharId; seed: number | null }

const random = (count: number, letters: string) => Array.from(crypto.getRandomValues(new Uint32Array(count)), v => letters[v % letters.length]).join('')
const isChar = (v: unknown): v is CharId => typeof v === 'string' && Object.hasOwn(CHARACTERS, v)
export const newCode = (): string => random(6, LETTERS)
export const newKey = (): string => random(24, LETTERS)

export class Room {
  /** Đối thủ đang nối mạng. */
  here = false
  /** Đường truyền của mình đang thông. */
  linked = false
  /** Nhân vật đối thủ đang chọn; null: chưa có ai ngồi ghế đó. */
  theirChar: CharId | null = null
  session: Session | null = null
  ended: End | null = null
  private readonly opts: RoomOptions
  private readonly grace: number
  private ws!: WebSocket
  /** Đang chờ ván thứ mấy, và lời sẵn sàng của hai người cho ván đó. */
  private round = 0
  private char: CharId | null = null
  private mine: Hello | null = null
  private theirs: Hello | null = null
  private down: number | null = Date.now()
  private asked = 0
  /** Lần cuối trận chạy được, tức là không phải đứng chờ đối thủ; và lần cuối chính máy này còn chơi. */
  private moved = 0
  private ticked = 0
  /** Lúc mình quay lại sau khi vắng đủ lâu để có thể bị xử thua. */
  private back = 0
  private ticks = 0
  private readonly timer: ReturnType<typeof setInterval>

  constructor(opts: RoomOptions) {
    this.opts = opts
    this.grace = opts.grace ?? GRACE
    this.connect()
    this.timer = setInterval(() => this.watch(), Math.min(1000, this.grace / 5))
  }

  get mineReady(): boolean { return this.mine?.n === this.round }
  get theirsReady(): boolean { return this.theirs !== null }
  private get playing(): boolean { return this.session !== null && this.session.final.winner === null }

  /** Mãi không vào được máy chủ. */
  get stuck(): boolean { return this.down !== null && Date.now() - this.down > STUCK }

  /** Giữa trận mà có người vắng: me là chính mình, left là còn mấy giây thì xử thua. */
  get away(): { me: boolean; left: number } | null {
    if (!this.playing || this.ended) return null
    const now = Date.now()
    const down = this.down ?? (this.asked && now - this.asked > SILENT ? this.asked : null)
    const gone = now - (down ?? this.moved)
    return gone < SILENT ? null : { me: down !== null, left: Math.max(0, Math.ceil((this.grace - gone) / 1000)) }
  }

  /** Báo cho đối thủ biết mình đang chọn ai. */
  pick(char: CharId): void {
    this.char = char
    this.send({ pick: char, round: this.round })
  }

  /** Sẵn sàng cho ván kế tiếp. Cả hai sẵn sàng thì trận bắt đầu. */
  ready(char: CharId, seed: number | null): void {
    this.mine = { n: this.round, build: this.opts.build, char, seed }
    this.send({ hello: this.mine })
    this.begin()
  }

  /** Gọi sau mỗi bước của trận: cứ hai bước gửi một gói. Đường truyền đang nghẽn thì khỏi gửi, gói sau đã gồm cả gói này. */
  pump(): void {
    const now = Date.now()
    if (now - this.ticked > AWAY) this.returned(this.ticked)
    this.ticked = now
    // Mỗi bước chỉ bù lại một ít, để đối thủ không câu giờ bằng cách nhỏ giọt từng phím
    if (this.session && !this.session.waiting) this.moved = Math.min(now, this.moved + CREDIT)
    if (this.session?.split) { this.send({ split: true }); this.finish('split'); return }
    if (this.session && ++this.ticks % 2 === 0 && this.ws.bufferedAmount < 4096) this.send({ n: this.round, packet: this.session.packet() })
  }

  /** Chủ động rời phòng. */
  leave(): void { this.finish('leave') }

  private connect(): void {
    const { url, code, me, key } = this.opts
    const ws = this.ws = new WebSocket(`${url}/room/${code}?me=${me}&key=${key}`)
    ws.onopen = () => {
      this.linked = true
      this.returned(this.down ?? Date.now())
      this.down = null
      this.asked = 0
      this.changed()
    }
    ws.onmessage = e => { if (ws === this.ws && typeof e.data === 'string') this.hear(e.data) }
    ws.onclose = e => {
      if (ws !== this.ws || this.ended) return
      const why = (Object.keys(CLOSE) as (keyof typeof CLOSE)[]).find(k => CLOSE[k] === e.code)
      if (why) this.finish(why)
      else this.dropped()
    }
  }

  /** Mình vừa vắng mặt từ lúc since, nên tính giờ chờ đối thủ lại từ đầu. */
  private returned(since: number): void {
    this.moved = Date.now()
    if (this.moved - since > this.grace * LONG) this.back = this.moved
  }

  /** Đường truyền của mình vừa đứt: thử nối lại. */
  private dropped(): void {
    this.linked = this.here = false
    this.down ??= Date.now()
    this.changed()
    setTimeout(() => { if (!this.ended) this.connect() }, this.stuck ? RETRY_SLOW : RETRY)
  }

  private hear(text: string): void {
    if (text === 'pong') { this.asked = 0; return }
    if (text === '+') {
      this.here = true
      if (this.char) this.pick(this.char)
      if (this.mine) this.send({ hello: this.mine }) // người vừa vào có thể chưa nhận được
      this.changed()
    } else if (text === '-') {
      this.here = false
      this.changed()
    } else if (text === '!') {
      if (this.playing || this.opts.me === 1) this.finish('left')
      else { // khách đi rồi: chủ phòng chờ người khác, bắt đầu lại từ ván đầu
        this.here = false
        this.mine = this.theirs = this.session = this.theirChar = null
        this.round = 0
        this.changed()
      }
    } else this.peer(text)
  }

  /** Tin của đối thủ: có thể là bất cứ thứ gì, nên phần nào cũng phải kiểm tra. */
  private peer(text: string): void {
    let m: Record<string, unknown>
    try { m = JSON.parse(text) as Record<string, unknown> } catch { return }
    const now = Date.now()
    if (m.n === this.round && this.session) this.session.receive(m.packet)
    else if (m.hello) this.greet(m.hello)
    else if (isChar(m.pick)) {
      // Mình vừa tải lại trang: theo số ván của đối thủ, không thì lời sẵn sàng của ván cũ làm mình vào trận một mình
      if (!this.session && !this.mine && Number.isSafeInteger(m.round)) this.round = Math.max(this.round, m.round as number)
      this.theirChar = m.pick
      this.changed()
    }
    else if (m.split && this.playing) this.finish('split')
    // Chỉ nhận là mình thua khi đúng là mình vừa vắng lâu
    else if (m.out && this.playing && (now - this.ticked > this.grace * LONG || now - this.back < 2000)) this.finish('lost')
  }

  private greet(v: unknown): void {
    const h = v as Hello
    if (!Number.isSafeInteger(h.n) || typeof h.build !== 'string') return
    if (h.build !== this.opts.build) { this.send({ hello: { n: h.n, build: this.opts.build } }); this.finish('version'); return }
    if (!isChar(h.char) || !(h.seed === null || Number.isSafeInteger(h.seed))) return
    if (h.n < this.round || (this.playing && h.n > this.round)) return // lời cũ gửi lại
    if (h.n > this.round) { // mình vừa tải lại trang, theo số ván của đối thủ
      this.round = h.n
      if (this.mine) this.send({ hello: this.mine = { ...this.mine, n: h.n } })
    }
    this.theirs = h
    this.theirChar = h.char
    this.changed()
    this.begin()
  }

  private begin(): void {
    const { mine, theirs } = this
    if (!mine || !theirs || mine.n !== this.round || theirs.n !== this.round) return
    const [host, guest] = this.opts.me ? [theirs, mine] : [mine, theirs]
    this.theirs = null // giữ lại mine, để gửi lại nếu đối thủ mất mạng đúng lúc này
    this.round++
    this.moved = this.ticked = Date.now()
    this.back = 0
    this.session = new Session(createMatch('duel', [host.char, guest.char], host.seed ?? undefined), this.opts.me)
    this.opts.onStart(this.session)
  }

  private watch(): void {
    const now = Date.now()
    if (this.down !== null) { if (now - this.down > (this.playing ? this.grace : LOBBY)) this.finish('lost'); else this.changed(); return }
    if (this.ws.readyState !== WebSocket.OPEN || (this.asked && now - this.asked > DEAD)) { // không đợi onclose: đường đứt ngầm có khi vài phút mới báo
      const dead = this.ws
      this.down = this.asked || now
      this.asked = 0
      this.dropped()
      dead.onclose = null
      dead.close()
      return
    }
    if (!this.asked) { this.asked = now; this.ws.send('ping') }
    // Chỉ trách đối thủ khi mình vẫn đang chơi mà phải đứng chờ. Gói rỗng không kéo dài được thời gian
    if (this.playing && now - this.ticked < AWAY && now - this.moved > this.grace) { this.send({ out: true }); this.finish('left') }
  }

  private send(message: object): void { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message)) }
  private changed(): void { if (!this.ended) this.opts.onChange?.(this) }

  private finish(why: End): void {
    if (this.ended) return
    const { playing } = this
    this.ended = why
    clearInterval(this.timer)
    this.linked = this.here = false
    this.ws.close(CLOSE.leave)
    this.opts.onEnd(why, playing)
  }
}
