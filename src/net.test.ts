import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rng } from './arena.ts'
import type { CharId, Slot } from './data.ts'
import { hashOf, isPacket, MAX_GUESS, NONE, pack, seenBy, Session, unpack, type Bits, type Packet } from './net.ts'
import { createMatch, isDragged, step, type SimEvent, type State } from './sim.ts'

const IDS: CharId[] = ['bong', 'loxo', 'ta', 'muc', 'prince']
/** Người bấm lung tung: giữ một hướng và một chiêu một lúc rồi đổi. */
function masher(seed: number): () => Bits {
  const random = rng(seed)
  let keys = { mx: 0, mz: 0, press: null as Slot | null, jump: false, hold: new Set<Slot>() }
  return () => {
    keys = { ...keys, press: null, jump: random() < 0.04 }
    if (random() < 0.06) { const a = random() * 7; keys.mx = Math.cos(a); keys.mz = Math.sin(a) }
    if (random() < 0.05) { const slot = Math.floor(random() * 4) as Slot; keys.press = slot; keys.hold = new Set([slot]) }
    if (random() < 0.03) keys.hold = new Set()
    return pack(keys)
  }
}
const match = (seed: number): State => {
  const s = createMatch('duel', [IDS[seed % 5]!, IDS[Math.floor(seed / 5) % 5]!], seed)
  for (const f of s.f) f.cds[3] = 0
  return s
}

type Net = { lag: number; jitter?: number; loss?: number; slow?: number; cut?: [number, number] }
/** Hai máy nối qua đường truyền giả. lag, jitter: số bước; slow: máy khách bắt đầu muộn; cut: mất mạng trong khoảng này. */
function play(seed: number, steps: number, { lag, jitter = 0, loss = 0, slow = 0, cut = [0, 0] }: Net, each?: (a: Session, b: Session, now: number) => void) {
  const start = match(seed)
  const [a, b] = [new Session(start, 0), new Session(start, 1)]
  const hands = [masher(seed + 1000), masher(seed + 2000)]
  const random = rng(seed + 3000)
  const wire: { at: number; to: Session; text: string }[] = []
  const news: SimEvent[][] = [[], []]
  for (let now = 0; now < steps; now++) {
    for (const m of wire.filter(m => m.at <= now)) { wire.splice(wire.indexOf(m), 1); m.to.receive(JSON.parse(m.text) as Packet) }
    for (const [i, me] of [a, b].entries()) {
      if (i && now < slow) continue
      news[i]!.push(...me.tick(hands[i]!()))
      if (random() < loss || (now >= cut[0] && now < cut[1])) continue
      wire.push({ at: now + lag + Math.floor(random() * (jitter + 1)), to: i ? a : b, text: JSON.stringify(me.packet()) })
    }
    each?.(a, b, now)
  }
  return { a, b, news, start }
}
/** Chạy thẳng, không mạng, với đúng những phím hai máy đã chốt. */
function straight(start: State, s: Session, frames: number): State {
  const keys = (s as unknown as { keys: [Bits[], Bits[]] }).keys
  const state = structuredClone(start)
  for (let n = 0; n < frames; n++) step(state, [0, 1].map(i => unpack(keys[i]![n]!, state, i)))
  return state
}
const sure = (s: Session) => Math.round(s.final.t * 60)

test('gói phím: mở ra đúng như lúc bấm, giữ phím xét theo chiêu đang vận', () => {
  const s = createMatch('duel', ['loxo', 'ta'])
  const bits = pack({ mx: -1, mz: 1, press: 3, jump: true, hold: new Set<Slot>([1]) })
  assert.deepEqual(unpack(bits, s, 0), { mx: -1, mz: 1, press: 3, jump: true, hold: false })
  s.f[0].act = { slot: 1 } as State['f'][0]['act']
  assert.equal(unpack(bits, s, 0).hold, true)
  assert.deepEqual(unpack(NONE, s, 1), { mx: 0, mz: 0, press: null, jump: false, hold: false })
})

test('mạng trễ, chập chờn, mất gói: hai máy và bản chạy thẳng ra y hệt nhau', () => {
  for (let seed = 0; seed < 18; seed++) for (const net of [{ lag: 1 }, { lag: 6, jitter: 5 }, { lag: 4, jitter: 8, loss: 0.2, slow: 20 }]) {
    const { a, b, start } = play(seed, 900, net)
    for (const s of [a, b]) {
      assert.ok(sure(s) > 700, `trận ${seed} chỉ chốt được ${sure(s)} bước`)
      assert.equal(hashOf(s.final), hashOf(straight(start, s, sure(s))), `trận ${seed}, lag ${net.lag}`)
    }
  }
})

test('mất mạng giữa chừng thì đứng chờ, nối lại thì chơi tiếp', () => {
  let longest = 0
  const { a, b, start } = play(4, 900, { lag: 3, cut: [300, 500] }, (a, b, now) => {
    if (now === 480) assert.ok(a.waiting && b.waiting)
    longest = Math.max(longest, a.frame - sure(a))
  })
  assert.ok(longest <= MAX_GUESS, `đoán tới ${longest} bước`)
  assert.ok(sure(a) > 600)
  for (const s of [a, b]) assert.equal(hashOf(s.final), hashOf(straight(start, s, sure(s))))
})

test('máy vào trước chờ máy vào sau, rồi hai máy chạy đều nhau', () => {
  const { a, b } = play(5, 900, { lag: 5, slow: 10 })
  assert.ok(Math.abs(a.frame - b.frame) <= 2, `lệch ${a.frame - b.frame} bước`)
})

test('hai máy lệch nhau thì khách lấy lại trận của chủ phòng', () => {
  const { a, b } = play(7, 900, { lag: 4 }, (_, b, now) => {
    if (now === 200) for (const s of [b.state, ...(b as unknown as { saved: Map<number, State> }).saved.values()]) s.f[0].x += 1e-7
  })
  const [x, y] = at(a, b)
  assert.equal(hashOf(x), hashOf(y))
  assert.equal(b.split, false)
})

test('trận chủ phòng gửi khác hẳn hoặc sai dạng thì khách không nhận', () => {
  const { b } = play(7, 900, { lag: 4 }, (_, b, now) => {
    if (now === 200) for (const s of [b.state, ...(b as unknown as { saved: Map<number, State> }).saved.values()]) s.f[0].x += 0.3
  })
  assert.equal(b.split, true)
  for (const spoil of [(s: State) => { s.f[0].char = '__proto__' as CharId }, (s: State) => { s.f.pop() }, (s: State) => { s.f[1].x = null as unknown as number }, (s: State) => { (s as unknown as { x: number }).x = 1 }, (s: State) => { s.arena.tiles = [] }, (s: State) => { s.f[0].streak += 1e-9 }, (s: State) => { const w = Object.keys(s.arena.wear)[0]!; s.arena.wear[Number(w)]! += 5e-5 }, (s: State) => { s.f[0].x += 1e-3 }]) {
    const { a, b } = play(7, 300, { lag: 4 })
    const state = JSON.parse(JSON.stringify(at(a, b)[0])) as State
    spoil(state)
    b.receive({ ...a.packet(), check: { frame: Math.round(state.t * 60), hash: 1 }, state })
    assert.equal(b.split, true)
  }
})
/** Lần so gần nhất mà cả hai máy cùng có. */
function at(a: Session, b: Session): [State, State] {
  const mine = (s: Session) => (s as unknown as { mine: { frame: number; state: State } }).mine
  assert.equal(mine(a).frame, mine(b).frame)
  return [mine(a).state, mine(b).state]
}

test('chạy lại không phát lại tiếng: số lần báo khớp với trận thật', () => {
  for (let seed = 0; seed < 9; seed++) {
    const { a, start, news } = play(seed, 900, { lag: 6, jitter: 3 })
    const real: SimEvent[] = []
    const keys = (a as unknown as { keys: [Bits[], Bits[]] }).keys
    const s = structuredClone(start)
    for (let n = 0; n < sure(a); n++) { step(s, [0, 1].map(i => unpack(keys[i]![n]!, s, i))); real.push(...s.events) }
    const count = (all: SimEvent[], type: string) => all.filter(e => e.type === type).length
    assert.equal(count(news[0]!, 'fall'), count(real, 'fall'), 'rơi chỉ báo khi đã chốt')
    for (const type of ['cast', 'hit', 'land']) {
      const [heard, truth] = [count(news[0]!, type), count(real, type)]
      assert.ok(heard >= truth * 0.95 - 1 && heard <= truth * 1.2 + 3, `trận ${seed}, ${type}: phát ${heard}, thật ${truth}`)
    }
  }
})

test('chủ phòng gian không nhích dần trận được', () => {
  const { a, b } = play(7, 300, { lag: 4 })
  const check = { frame: Math.round(at(a, b)[0].t * 60), hash: 1 }
  const x = () => (b as unknown as { mine: { state: State } }).mine.state.f[0].x
  const was = x()
  for (let n = 1; n <= 50; n++) {
    const state = JSON.parse(JSON.stringify(at(a, b)[0])) as State
    state.f[0].x = was + n * 5e-5
    b.receive({ ...a.packet(), check, state })
  }
  assert.ok(x() - was < 1e-4, `nhích được ${x() - was}`)
})

test('đối thủ không báo nhận thì gói vẫn nhỏ', () => {
  const s = new Session(match(1), 0)
  for (let n = 0; n < 400; n++) {
    s.tick(NONE)
    s.receive({ from: s.packet().have, bits: [NONE], have: 0, frame: s.frame, lead: 0, check: null })
  }
  assert.ok(s.frame > 300)
  assert.ok(isPacket(s.packet()))
})

test('khách nhìn trận: mình là số 0, đổi hai lần thì về như cũ', () => {
  for (let seed = 0; seed < 6; seed++) {
    const s = match(seed)
    const hands = [masher(seed), masher(seed + 50)]
    for (let n = 0; n < 900 && s.winner === null; n++) {
      step(s, hands.map((hand, i) => unpack(hand(), s, i)))
      const seen = seenBy(s, 1)
      assert.deepEqual({ ...seen.f[0], act: null }, { ...s.f[1], act: null })
      for (const i of [0, 1]) assert.equal(isDragged(seen, i), isDragged(s, 1 - i))
      assert.deepEqual(seen.events.map(e => 1 - e.who), s.events.map(e => e.who))
      assert.deepEqual(seenBy(seen, 1), s)
      assert.equal(seenBy(s, 0), s)
    }
    if (typeof s.winner === 'number') assert.equal(seenBy(s, 1).winner, 1 - s.winner)
  }
})

test('gói hỏng thì bỏ qua, không đổi gì trong trận', () => {
  const s = new Session(match(1), 0)
  const good = new Session(match(1), 1).packet()
  assert.ok(isPacket(good))
  const bad = [null, 5, {}, { ...good, bits: null }, { ...good, bits: [NONE, 1.5] }, { ...good, bits: [NONE | (7 << 14)] }, { ...good, bits: [127] }, { ...good, bits: [1 << 22] },
    { ...good, bits: Array(1000).fill(NONE) }, { ...good, from: -1 }, { ...good, have: NaN }, { ...good, frame: 1e6 }, { ...good, lead: '1' }, { ...good, check: 3 }, { ...good, check: undefined }]
  const was = JSON.stringify(s.packet())
  for (const p of bad) s.receive(p)
  assert.equal(JSON.stringify(s.packet()), was)
})
