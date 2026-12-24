// Chạy máy chủ phòng thật (wrangler, ngay trên máy này) rồi cho hai người vào đấu.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { unstable_startWorker } from 'wrangler'
import type { Slot } from '../src/data.ts'
import { NONE, pack, type Session } from '../src/net.ts'
import { newCode, newKey, Room, type End, type RoomOptions } from '../src/room.ts'

let worker: Awaited<ReturnType<typeof unstable_startWorker>>
let url = ''
const empty = mkdtempSync(join(tmpdir(), 'propunch-')) // không cần bản build của game
before(async () => {
  worker = await unstable_startWorker({ config: 'wrangler.jsonc', assets: empty, dev: { server: { port: 0 }, inspector: false, persist: false, logLevel: 'error', watch: false } })
  await worker.ready
  url = (await worker.url).origin.replace('http', 'ws')
})
after(async () => { await worker.dispose(); rmSync(empty, { recursive: true, force: true }) })

const until = async (ok: () => unknown, what: string, ms = 5000) => {
  for (const end = Date.now() + ms; !ok();) { if (Date.now() > end) assert.fail(`chờ mãi không thấy: ${what}`); await new Promise(r => setTimeout(r, 10)) }
}
const KEYS = pack({ mx: 0.3, mz: -0.2, press: 0, jump: true, hold: new Set<Slot>() })
/** Một người chơi: vào phòng, bắt đầu trận thì tự chạy 60 bước mỗi giây. */
function player(code: string, me: 0 | 1, more: Partial<RoomOptions> = {}) {
  const p = { room: null as unknown as Room, session: null as Session | null, matches: 0, end: null as End | null, awake: true, leave: () => { clearInterval(loop); p.room.leave() } }
  p.room = new Room({ url, code, me, key: newKey(), build: 'a', onStart: s => { p.session = s; p.matches++ }, onEnd: why => { p.end = why; clearInterval(loop) }, ...more })
  const loop = setInterval(() => {
    if (!p.session || !p.awake) return
    p.session.tick(p.session.frame % 40 < 2 ? KEYS : NONE)
    p.room.pump()
  }, 1000 / 60)
  return p
}
const socket = (r: Room) => (r as unknown as { ws: WebSocket }).ws
async function duel(more: Partial<RoomOptions> = {}) {
  const code = newCode()
  const host = player(code, 0, more)
  await until(() => host.room.linked, 'chủ phòng vào')
  const guest = player(code, 1, more)
  await until(() => host.room.here && guest.room.here, 'hai người thấy nhau')
  return { code, host, guest }
}
async function fight(more: Partial<RoomOptions> = {}) {
  const d = await duel(more)
  d.host.room.ready('ta', 5)
  await until(() => d.guest.room.theirsReady, 'khách thấy chủ phòng sẵn sàng')
  assert.equal(d.guest.session, null, 'một người sẵn sàng thì chưa bắt đầu')
  d.guest.room.ready('bong', null)
  await until(() => d.host.session && d.guest.session, 'trận bắt đầu')
  return d
}
const same = (a: Session, b: Session) => {
  const mine = (s: Session) => (s as unknown as { mine: { frame: number; hash: number } }).mine
  return mine(a) && mine(b) && mine(a).frame === mine(b).frame ? mine(a).hash === mine(b).hash : null
}

/** Khách bỏ đi từ đầu, để lúc các bài kiểm tra khác chạy xong thì đã vắng đủ lâu. */
let stale: Awaited<ReturnType<typeof duel>>
test('khách vừa mất mạng thì vẫn giữ ghế', async () => {
  stale = await duel()
  const { code, host, guest } = stale
  guest.room.pick('bong')
  await until(() => host.room.theirChar === 'bong', 'chủ phòng thấy khách chọn ai')
  clearInterval((guest.room as unknown as { timer: ReturnType<typeof setInterval> }).timer) // mở app khác: máy khách đứng im, đường truyền vẫn treo
  const other = player(code, 1)
  await until(() => other.end, 'người khác bị từ chối')
  assert.equal(other.end, 'full')
})

test('hai người cùng sẵn sàng thì đấu, hai máy ra cùng một trận', async () => {
  const { host, guest } = await fight()
  assert.deepEqual(host.session!.state.f.map(f => f.char), ['ta', 'bong'])
  await until(() => host.session!.final.t > 1.5 && guest.session!.final.t > 1.5, 'trận chạy')
  await until(() => same(host.session!, guest.session!) !== null, 'cùng mốc so')
  assert.equal(same(host.session!, guest.session!), true)
  host.leave(); guest.leave()
})

test('mất mạng rồi nối lại thì đấu tiếp', async () => {
  const { host, guest } = await fight()
  await until(() => guest.session!.frame > 30, 'trận chạy')
  socket(guest.room).close()
  await until(() => !host.room.here && !guest.room.linked, 'cả hai biết khách mất mạng')
  await until(() => host.session!.waiting, 'chủ phòng đứng chờ')
  const at = host.session!.final.t
  await until(() => host.room.here && host.session!.final.t > at + 0.5, 'đấu tiếp')
  assert.deepEqual([host.end, guest.end, host.matches], [null, null, 1])
  host.leave(); guest.leave()
})

test('vắng quá lâu giữa trận: người vắng thua, người ở lại được báo', async () => {
  const { host, guest } = await fight({ grace: 1000 })
  await until(() => host.session!.frame > 20, 'trận chạy')
  guest.awake = false // chuyển sang thẻ khác: vẫn nối mạng nhưng không chơi
  await until(() => host.end && guest.end, 'kết thúc')
  assert.deepEqual([host.end, guest.end], ['left', 'lost'])
})

test('câu giờ bằng gói rỗng: vẫn tính là vắng', async () => {
  const { host, guest } = await fight({ grace: 1000 })
  await until(() => host.session!.frame > 20, 'trận chạy')
  guest.awake = false
  const empty = JSON.stringify({ n: 1, packet: { ...guest.session!.packet(), bits: [] } })
  const spam = setInterval(() => { if (!guest.end) socket(guest.room).send(empty) }, 30)
  await until(() => host.end, 'chủ phòng hết chờ', 3000)
  clearInterval(spam)
  assert.equal(host.end, 'left')
  if (!guest.end) guest.leave()
})

test('câu giờ bằng cách nhỏ giọt từng phím: vẫn tính là vắng', async () => {
  const { host, guest } = await fight({ grace: 1500 })
  await until(() => host.session!.frame > 20, 'trận chạy')
  guest.awake = false
  const drip = setInterval(() => { if (!guest.end) { guest.session!.tick(NONE); socket(guest.room).send(JSON.stringify({ n: 1, packet: guest.session!.packet() })) } }, 400)
  await until(() => host.end, 'chủ phòng hết chờ', 5000)
  clearInterval(drip)
  assert.equal(host.end, 'left')
  if (!guest.end) guest.leave()
})

test('mình chuyển thẻ rồi quay lại: không tự xử đối thủ thua', async () => {
  const { host, guest } = await fight({ grace: 3000 })
  await until(() => host.session!.frame > 20, 'trận chạy')
  host.awake = false
  await new Promise(r => setTimeout(r, 2000))
  host.awake = true
  const t = host.session!.final.t
  await until(() => host.session!.final.t > t + 1.5, 'đấu tiếp')
  assert.deepEqual([host.end, guest.end], [null, null])
  host.leave(); guest.leave()
})

test('vắng một chút mà đối thủ báo mình thua: không tin', async () => {
  const { host, guest } = await fight({ grace: 6000 })
  await until(() => host.session!.frame > 20, 'trận chạy')
  host.awake = false
  await new Promise(r => setTimeout(r, 1500))
  host.awake = true
  socket(host.room).close()
  await until(() => host.room.linked && host.room.here, 'nối lại', 3000)
  socket(guest.room).send(JSON.stringify({ out: true }))
  const t = host.session!.final.t
  await until(() => host.session!.final.t > t + 0.5, 'đấu tiếp')
  assert.equal(host.end, null)
  host.leave(); guest.leave()
})

test('tự rời phòng: giữa trận thì trận dừng; ở phòng chờ thì người khác vào thế chỗ được', async () => {
  const a = await fight()
  a.guest.leave()
  await until(() => a.host.end, 'chủ phòng biết')
  assert.equal(a.host.end, 'left')

  const b = await duel()
  b.guest.leave()
  await until(() => !b.host.room.here, 'chủ phòng biết')
  assert.equal(b.host.end, null)
  const other = player(b.code, 1)
  await until(() => b.host.room.here, 'khách mới vào')
  b.host.leave()
  await until(() => other.end, 'khách biết chủ phòng đi')
  assert.equal(other.end, 'left')
})

test('đấu lại trong cùng phòng', async () => {
  const { host, guest } = await fight()
  // Cho trận kết thúc ở cả hai máy
  for (const p of [host, guest]) p.session!.final = { ...p.session!.final, winner: 0 }
  for (const p of [host, guest]) p.awake = false
  host.room.ready('loxo', 9)
  guest.room.ready('loxo', null)
  await until(() => host.matches === 2 && guest.matches === 2, 'ván hai')
  assert.deepEqual(guest.session!.state.f.map(f => f.char), ['loxo', 'loxo'])
  host.leave(); guest.leave()
})

test('khách đi sau một ván, người mới vào: không ai bị kéo vào trận một mình', async () => {
  const { code, host, guest } = await fight()
  for (const p of [host, guest]) { p.awake = false; p.session!.final = { ...p.session!.final, winner: 0 } }
  guest.leave()
  await until(() => !host.room.here, 'khách đi')
  const other = player(code, 1)
  await until(() => host.room.here && other.room.here, 'người mới vào')
  other.room.ready('loxo', null)
  await until(() => host.room.theirsReady, 'người mới sẵn sàng')
  assert.deepEqual([other.matches, other.room.theirsReady, host.room.mineReady], [0, false, false])
  host.awake = true
  host.room.ready('ta', 3)
  await until(() => host.matches === 2 && other.matches === 1 && other.session!.final.t > 0.3 && host.session!.final.t > 0.3, 'trận mới chạy ở cả hai máy')
  host.leave(); other.leave()
})

test('tải lại trang giữa trận: không vào trận một mình, không được báo thắng', async () => {
  const { code, host, guest } = await duel({ grace: 1500 })
  host.room.pick('ta'); guest.room.pick('bong')
  host.room.ready('ta', 5); guest.room.ready('bong', null)
  await until(() => host.session && guest.session && host.session.frame > 20, 'trận chạy')
  const { key } = (guest.room as unknown as { opts: RoomOptions }).opts
  const again = player(code, 1, { key, grace: 1500 })
  await until(() => guest.end === 'replaced' && again.room.here && again.room.theirChar, 'vào lại')
  again.room.ready('bong', null)
  await until(() => host.end && again.end, 'kết thúc')
  assert.deepEqual([host.end, again.end, again.matches], ['left', 'left', 0])
})

test('tải lại trang sau khi xong ván: vẫn đấu lại được', async () => {
  const { code, host, guest } = await duel()
  host.room.pick('ta'); guest.room.pick('bong')
  host.room.ready('ta', 5); guest.room.ready('bong', null)
  await until(() => host.session && guest.session, 'trận chạy')
  host.awake = false
  host.session!.final = { ...host.session!.final, winner: 0 }
  const again = player(code, 1, { key: (guest.room as unknown as { opts: RoomOptions }).opts.key })
  await until(() => again.room.here && again.room.theirChar, 'vào lại')
  again.room.ready('loxo', null)
  await until(() => host.room.theirsReady, 'chủ phòng thấy lời mời')
  assert.deepEqual([again.matches, host.matches], [0, 1])
  host.awake = true
  host.room.ready('ta', 6)
  await until(() => again.matches === 1 && host.matches === 2 && again.session!.final.t > 0.3, 'ván hai')
  host.leave(); again.leave()
})

test('bấm đấu lại khi máy kia chưa chốt xong kết quả thì lời sẵn sàng vẫn được giữ', async () => {
  const { host, guest } = await fight()
  host.awake = guest.awake = false
  host.session!.final = { ...host.session!.final, winner: 0 }
  host.room.ready('ta', 1)
  await until(() => guest.room.theirsReady, 'khách giữ lời sẵn sàng')
  guest.session!.final = { ...guest.session!.final, winner: 0 }
  guest.room.ready('ta', null)
  await until(() => host.matches === 2 && guest.matches === 2, 'ván hai')
  host.leave(); guest.leave()
})

test('không vào được: sai mã, phòng đầy, trùng mã, khác bản game', async () => {
  const lonely = player(newCode(), 1)
  await until(() => lonely.end, 'báo sai mã')
  assert.equal(lonely.end, 'missing')

  const { code, host, guest } = await duel()
  const [third, twin] = [player(code, 1), player(code, 0)]
  await until(() => third.end && twin.end, 'báo đầy')
  assert.deepEqual([third.end, twin.end, host.end, guest.end], ['full', 'taken', null, null])
  host.leave(); guest.leave()

  const old = newCode()
  const x = player(old, 0)
  await until(() => x.room.linked, 'vào')
  const z = player(old, 1, { build: 'b' })
  await until(() => x.room.here, 'thấy nhau')
  z.room.ready('ta', null)
  await until(() => x.end && z.end, 'báo khác bản')
  assert.deepEqual([x.end, z.end], ['version', 'version'])
})

test('không có máy chủ: báo cho người chơi, có lại thì tự vào', async () => {
  const lost = player(newCode(), 0, { url: 'ws://127.0.0.1:9' })
  await until(() => !lost.room.linked && socket(lost.room).readyState === WebSocket.CLOSED, 'không nối được')
  assert.equal(lost.room.stuck, false)
  const room = lost.room as unknown as { down: number; opts: RoomOptions }
  room.down -= 11_000
  assert.equal(lost.room.stuck, true)
  room.opts.url = url
  await until(() => lost.room.linked, 'tự vào lại', 8000)
  assert.deepEqual([lost.room.stuck, lost.end], [false, null])
  lost.leave()
})

test('tin rác: máy chủ đóng đường truyền, đối thủ không sao', async () => {
  for (const junk of ['+', '!', 'x'.repeat(10), '{' + 'x'.repeat(9000)]) {
    const { host, guest } = await duel()
    socket(guest.room).send(junk)
    await until(() => guest.end, `đóng vì ${junk.slice(0, 5)}`)
    assert.deepEqual([guest.end, host.end], ['abuse', null])
    host.leave()
  }
  const { host, guest } = await fight()
  for (const junk of ['{', '{}', '{"hello":5}', '{"hello":{"n":1,"build":"a","char":"__proto__","seed":null}}', '{"n":1,"packet":null}', '{"n":1,"packet":{"bits":7}}', '{"out":true}']) socket(guest.room).send(junk)
  const at = host.session!.final.t
  await until(() => host.session!.final.t > at + 0.3, 'trận vẫn chạy')
  assert.equal(host.end, null)
  host.leave(); guest.leave()
})

test('máy chủ từ chối trang web khác, thiếu khóa, mã sai dạng', async () => {
  const base = url.replace('ws', 'http')
  const get = (path: string, headers = {}) => worker.fetch(base + path, { headers }).then(r => r.status)
  const code = newCode()
  assert.equal(await get(`/room/${code}`), 426)
  assert.equal(await get('/room/abc'), 404)
  assert.equal(await get(`/room/${code}?me=0&key=${newKey()}`, { Upgrade: 'websocket', Origin: 'https://evil.example' }), 403)
  assert.equal(await get(`/room/${code}?me=2&key=${newKey()}`, { Upgrade: 'websocket' }), 400)
})

test('khách vắng lâu thì người khác ngồi vào được', async () => {
  const { code, host, guest } = stale
  await new Promise(r => setTimeout(r, Math.max(0, 11_000 - performance.now())))
  const other = player(code, 1)
  other.room.pick('ta')
  await until(() => other.room.here && host.room.theirChar === 'ta', 'người mới vào')
  await until(() => guest.end, 'máy cũ được báo')
  assert.deepEqual([guest.end, other.end, host.end], ['full', null, null])
  host.leave(); other.leave()
})
