// Máy chủ phòng đấu: chỉ chuyển tin giữa hai người trong phòng, không biết gì về luật chơi.
import { DurableObject } from 'cloudflare:workers'
import { CLOSE, CODE } from '../src/room-codes.ts'

/** Trận đầy đủ khoảng 2,4 KB. Mỗi máy gửi 30 tin mỗi giây; mạng khựng rồi dồn lại thì có thể tới vài trăm. */
const MAX_SIZE = 8192
const MAX_RATE = 300
/** Phòng trống chừng này thì xóa. Chủ phòng dùng điện thoại có thể rời trang vài phút để gửi link. */
const IDLE = 600_000
/** Khách vắng chừng này thì người khác ngồi vào được: hay gặp khi mở link trong Messenger rồi mở lại bằng trình duyệt. */
const AWAY = 10_000

type Seat = 0 | 1

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url)
    const code = url.pathname.match(/^\/room\/([^/]+)$/)?.[1]
    if (!code || !CODE.test(code)) return new Response('Không có trang này', { status: 404 })
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Cần WebSocket', { status: 426 })
    // Trang web khác không được dùng ké máy chủ này
    const origin = request.headers.get('Origin')
    if (origin && URL.parse(origin)?.host !== (request.headers.get('Host') ?? url.host)) return new Response('Sai nguồn', { status: 403 })
    return env.ROOMS.getByName(code).fetch(request)
  },
} satisfies ExportedHandler<Env>

export class Room extends DurableObject<Env> {
  private readonly rate = new WeakMap<WebSocket, { since: number; count: number }>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')) // trả lời mà không đánh thức phòng
  }

  /** Mỗi ghế nhớ khóa của người ngồi, để mất mạng thì đúng người đó mới vào lại được. */
  override async fetch(request: Request): Promise<Response> {
    const query = new URL(request.url).searchParams
    const me = Number(query.get('me')) as Seat
    const key = query.get('key') ?? ''
    if (![0, 1].includes(me) || !/^[\w-]{16,64}$/.test(key)) return new Response('Thiếu thông tin', { status: 400 })

    const { 0: client, 1: server } = new WebSocketPair()
    const keys = await this.keys()
    const swap = me === 1 && keys[1] !== undefined && keys[1] !== key && Date.now() - await this.guestSeen() > AWAY
    if (swap) {
      delete keys[1]
      for (const host of this.peers(1)) host.send('!')
    }
    const refuse = keys[me] !== undefined && keys[me] !== key ? (me ? CLOSE.full : CLOSE.taken) : me && keys[0] === undefined ? CLOSE.missing : 0
    if (refuse) { // nhận rồi mới đóng, vì trình duyệt chỉ đọc được lý do theo cách này
      server.accept()
      server.close(refuse)
      return new Response(null, { status: 101, webSocket: client })
    }
    keys[me] = key
    await this.ctx.storage.put('keys', keys)
    for (const old of this.ctx.getWebSockets(String(me))) old.close(swap ? CLOSE.full : CLOSE.replaced)
    this.ctx.acceptWebSocket(server, [String(me)])
    server.serializeAttachment(Date.now())
    for (const peer of this.peers(me)) { peer.send('+'); server.send('+') }
    return new Response(null, { status: 101, webSocket: client })
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    const now = Date.now()
    let r = this.rate.get(ws)
    if (!r || now - r.since > 1000) this.rate.set(ws, r = { since: now, count: 0 })
    // Tin của người chơi luôn là JSON; '+', '-', '!' là của máy chủ, không ai giả được
    if (++r.count > MAX_RATE || typeof message !== 'string' || message.length > MAX_SIZE || message[0] !== '{') return ws.close(CLOSE.abuse)
    for (const peer of this.peers(this.seat(ws))) peer.send(message)
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    ws.close(1000) // phải đáp lại, không thì máy kia kẹt ở trạng thái đang đóng
    const me = this.seat(ws)
    if (this.live(me).some(o => o !== ws)) return // đã nối lại bằng đường khác
    const left = code === CLOSE.leave
    if (left) {
      const keys = await this.keys()
      delete keys[me]
      await this.ctx.storage.put('keys', keys)
    } else if (me === 1) await this.ctx.storage.put('gone', Date.now())
    for (const peer of this.peers(me)) peer.send(left ? '!' : '-')
    if (!this.live(0).length && !this.live(1).length) await this.ctx.storage.setAlarm(Date.now() + IDLE)
  }

  override webSocketError(ws: WebSocket): Promise<void> { return this.webSocketClose(ws, 1006) }

  override async alarm(): Promise<void> {
    if (!this.live(0).length && !this.live(1).length) await this.ctx.storage.deleteAll()
  }

  /** Lần cuối còn thấy khách: lúc đứt đường truyền, hoặc lần cuối máy khách gọi 'ping'. */
  private async guestSeen(): Promise<number> {
    const pings = this.live(1).map(ws => this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? (ws.deserializeAttachment() as number))
    return Math.max((await this.ctx.storage.get<number>('gone')) ?? 0, ...pings)
  }

  private async keys(): Promise<Partial<Record<Seat, string>>> { return (await this.ctx.storage.get('keys')) ?? {} }
  private seat(ws: WebSocket): Seat { return Number(this.ctx.getTags(ws)[0]) as Seat }
  private live(seat: Seat): WebSocket[] { return this.ctx.getWebSockets(String(seat)).filter(ws => ws.readyState === WebSocket.OPEN) }
  private peers(me: Seat): WebSocket[] { return this.live(me ? 0 : 1) }
}
