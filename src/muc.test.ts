import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHARACTERS, EVENTS, SLOW, STUN, type CharId, type Slot } from './data.ts'
import { rng, wallsOf } from './arena.ts'
import { createBot } from './bot.ts'
import { advance, createDeathmatch } from './deathmatch.ts'
import { createMatch, createState, DT, falls, IDLE, landingOf, perchOf, step, willFall, type Input, type SimEvent, type State } from './sim.ts'

const press = (slot: Slot, mx = 0, mz = 0): Input => ({ mx, mz, press: slot })
const near = (a: number, b: number, eps: number) => assert.ok(Math.abs(a - b) <= eps, `${a} khác ${b}`)
function run(s: State, seconds: number, a: Input = IDLE, b: Input = IDLE): SimEvent[] {
  const all: SimEvent[] = []
  for (let n = Math.round(seconds / DT); n > 0; n--) { step(s, [a, b]); all.push(...s.events) }
  return all
}
const hits = (e: SimEvent[]) => e.filter(v => v.type === 'hit')
/** Mực ở giữa sàn nhìn sang phải, đối thủ cách gap ô, chiêu nào cũng sẵn sàng. */
function duel(gap: number, foe: CharId = 'loxo'): State {
  const s = createState('muc', foe)
  Object.assign(s.f[0], { x: 6.5, cds: [0, 0, 0, 0] }); Object.assign(s.f[1], { x: 6.5 + gap, fx: -1, cds: [0, 0, 0, 0] })
  return s
}
const wall = (s: State, x: number) => { s.arena.on = [{ kind: 'wall', warn: 0, left: 9, dx: 0, dz: 0, tiles: [4 * s.arena.cols + x] }] }

test('Quăng đinh ba: bay mất thời gian, đẩy văng người trúng, rồi mất', () => {
  const s = duel(5); step(s, [press(1), IDLE])
  run(s, 0.3); assert.equal(s.darts.length, 1); assert.equal(s.f[1].launched, false) // còn đang bay
  while (!s.f[1].launched) { assert.ok(s.t < 1); step(s, [IDLE, IDLE]) }
  near(s.f[1].kx, 4 * Math.cos(Math.PI / 12), 0.01); near(s.f[1].stun, STUN.skill, 1e-9); assert.equal(s.darts.length, 0)
  assert.equal(hits(run(s, 1)).length, 0)
})

test('Quăng đinh ba: bay hết sàn mới thôi, nhanh 18 ô/giây; bước ngang trong lúc nó bay thì né được', () => {
  const far = duel(9.5); far.f[0].x = 1; far.f[1].x = 16; step(far, [press(1), IDLE]); assert.equal(hits(run(far, 1.2)).length, 1)
  const miss = duel(5); miss.f[1].z = 7.5; step(miss, [press(1), IDLE]); run(miss, 1); assert.equal(miss.darts.length, 0) // bay khỏi mép sàn thì mất
  const s = duel(5.5); step(s, [press(1), IDLE]); assert.equal(hits(run(s, 1, IDLE, { ...IDLE, mz: 1 })).length, 0)
})

test('Quăng đinh ba: hướng đã khóa, Mực đi chỗ khác thì đinh ba vẫn bay đường cũ', () => {
  const s = duel(5); step(s, [press(1), IDLE]); run(s, 0.25)
  assert.equal(hits(run(s, 0.6, { ...IDLE, mz: 1 })).length, 1); assert.ok(s.f[1].kx > 0 && Math.abs(s.f[1].kz) < 1e-9)
})

test('Quăng đinh ba: chỉ trúng một người, người gần nhất', () => {
  const s = createMatch('deathmatch', ['muc', 'bong', 'loxo', 'ta'])
  s.f.forEach((f, i) => Object.assign(f, { x: 5.5 + [0, 4, 2.5, 5][i]!, z: 6.5, fx: 1, fz: 0, cds: [0, 0, 0, 0] }))
  step(s, [press(1), IDLE, IDLE, IDLE]); const who: number[] = []
  for (let n = 0; n < 60; n++) { step(s, [IDLE, IDLE, IDLE, IDLE]); for (const e of s.events) if (e.type === 'hit') who.push(e.who) }
  assert.deepEqual(who, [2])
})

test('Quăng đinh ba: gặp tường thì cắm lại, không xuyên qua', () => {
  const s = duel(4); wall(s, 8); step(s, [press(1), IDLE])
  const e = run(s, 1); assert.equal(hits(e).length, 0); assert.equal(e.filter(v => v.type === 'stick').length, 1); assert.equal(wallsOf(s.arena).length, 1)
})

test('Tung tăng: đúng 1,5 giây; đáp cạnh đinh ba 1,5 ô theo phím đang giữ, nhả phím thì đáp tại chỗ', () => {
  for (const [mx, mz, x, z] of [[0, 0, 9, 4.5], [-1, 0, 7.5, 4.5], [0, 1, 9, 6], [1, 0, 10.5, 4.5]] as const) {
    const s = duel(9); step(s, [press(2), IDLE]); let t = DT
    assert.deepEqual(perchOf(s.f[0]), { x: 9, z: 4.5 }) // chỗ đáp vẽ trên sàn
    for (; s.f[0].act; t += DT) step(s, [{ ...IDLE, mx, mz }, IDLE])
    near(t, 1.5, 2 * DT); near(s.f[0].x, x, 1e-9); near(s.f[0].z, z, 1e-9); assert.equal(s.f[0].y, 0)
  }
})

test('Tung tăng: rời ngọn đinh ba rồi thì đổi phím không đổi chỗ đáp', () => {
  const s = duel(9); step(s, [press(2), IDLE]); run(s, 1.25, { ...IDLE, mz: 1 })
  assert.deepEqual(landingOf(s.f[0]), { x: 9, z: 6 })
  run(s, 0.25, { ...IDLE, mz: -1 }); near(s.f[0].z, 6, 1e-9)
})

test('Tung tăng: trọn 1,5 giây không bị đẩy, choáng, làm chậm hay gió thổi; ngay sau đó thì bị lại', () => {
  for (const at of [0, 0.3, 0.9, 1.45, 1.6]) for (const slot of [0, 1] as const) {
    const s = duel(9); step(s, [press(2), IDLE]); run(s, at)
    // Mượn chính đinh ba và một cú cụng đầu để đánh vào đúng lúc này
    if (slot) s.darts.push({ owner: 1, x: s.f[0].x + 0.1, z: 4.5, dx: -1, dz: 0, left: 1, timed: 0 })
    else { Object.assign(s.f[1], { x: s.f[0].x + 0.5, fx: -1 }); Object.assign(s.f[1], { act: { slot: 0, phase: 'windup', t: 9, dx: -1, dz: 0, x0: 0, y0: 0, z0: 0, tx: 0, tz: 0, hits: [], timed: 0, zap: false } }) }
    s.f[1].char = slot ? 'muc' : 'loxo'
    step(s, [IDLE, IDLE])
    const safe = at < 1.5
    assert.equal(s.events.some(e => e.type === (safe ? 'resist' : 'hit') && e.who === 0), true, `${at} ${slot}`)
    if (safe) assert.deepEqual([s.f[0].kx, s.f[0].stun, s.f[0].slow, s.f[0].launched], [0, 0, 0, false])
  }
  const s = duel(9); s.arena.on = [{ kind: 'wind', warn: 0, left: 5, dx: 0, dz: 1, tiles: [] }]
  step(s, [press(2), IDLE]); run(s, 1.4); near(s.f[0].z, 4.5, EVENTS.wind.speed * DT + 1e-9)
})

test('Tung tăng: đáp xuống làm chậm còn 40% trong 2 giây, xa tới 2,2 ô, không đẩy; ngoài đó thì không sao', () => {
  for (const [gap, slowed] of [[4.6, true], [4.8, false]] as const) {
    const s = duel(gap), e: SimEvent[] = []; step(s, [press(2), IDLE])
    while (s.f[0].act) { step(s, [IDLE, IDLE]); e.push(...s.events) }
    assert.equal(hits(e).length, 0); assert.equal(s.f[1].x, 6.5 + gap); assert.equal(s.f[1].kx, 0)
    if (!slowed) { assert.equal(s.f[1].slow, 0); continue }
    near(s.f[1].slow, 2, 1e-9); const x = s.f[1].x; run(s, 0.5, IDLE, { ...IDLE, mx: 1 }); near(s.f[1].x - x, CHARACTERS.loxo.speed * 0.4 * 0.5, 0.05)
    run(s, 1.6); assert.equal(s.f[1].slowTo, SLOW.speed)
  }
})

test('Tung tăng: đáp xuống rồi đâm tiếp thì không làm cú chậm ngắn lại', () => {
  const s = duel(3.3); step(s, [press(2), IDLE]); while (s.f[0].act) step(s, [IDLE, IDLE])
  step(s, [press(0), IDLE]); const e = run(s, 0.3); assert.equal(hits(e).length, 1); assert.ok(s.f[1].slow > 1.6, `${s.f[1].slow}`); assert.equal(s.f[1].slowTo, 0.4)
})

test('Tung tăng: cứu được lúc đang văng, nhưng đáp ra ngoài sàn thì vẫn rơi và không làm chậm ai', () => {
  const s = duel(3); Object.assign(s.f[0], { x: 15, kx: 9, launched: true, fx: -1 })
  assert.ok(falls(s, 0)); assert.ok(!falls(s, 0, press(2, -1)))
  step(s, [press(2, -1), IDLE]); run(s, 1.7); assert.ok(!s.f[0].falling && !s.f[0].launched && s.winner === null)
  const out = duel(8); Object.assign(out.f[0], { x: 16 }); Object.assign(out.f[1], { x: 16.8 })
  assert.ok(falls(Object.assign(structuredClone(out), { f: [{ ...out.f[0], launched: true, kx: 0.1 }, out.f[1]] }), 0, press(2, 1)))
  step(out, [press(2), IDLE]); run(out, 1.6); assert.ok(out.f[0].falling); assert.equal(out.winner, 1); assert.equal(out.f[1].slow, 0)
})

test('Đinh ba thủy quái: đúng ba đòn đánh thường mạnh, choáng như Ult; đòn thứ tư lại thường', () => {
  const s = duel(1.7, 'ta'); step(s, [press(3), IDLE]); run(s, 0.5); assert.equal(s.f[0].zaps, 3)
  const got: [Slot, number, boolean][] = []
  for (let n = 0; n < 4; n++) {
    Object.assign(s.f[1], { x: s.f[0].x + (n < 3 ? 1.7 : 1), z: 4.5, kx: 0, kz: 0, launched: false, stun: 0, combo: 0 }); s.f[0].cds[0] = 0
    step(s, [press(0, 1), IDLE])
    for (let k = 0; k < 20; k++) { step(s, [IDLE, IDLE]); for (const e of s.events) if (e.type === 'hit') { got.push([e.slot, Math.round(e.speed * 10) / 10, s.f[1].launched]); if (n < 3) near(s.f[1].stun, STUN.ult, 1e-9) } }
  }
  assert.deepEqual(got.map(g => [g[0], g[2]]), [[3, true], [3, true], [3, true], [0, false]]); assert.ok(got[0]![1] > 6 * got[3]![1])
})

test('Đinh ba thủy quái: một đòn ở giữa sàn thì đối thủ còn cứu được, sát mép thì chắc chắn rơi', () => {
  for (const foe of ['bong', 'loxo', 'ta', 'muc'] as const) for (const [x, doomed] of [[8.5, false], [15.5, true]] as const) {
    const s = duel(1, foe); Object.assign(s.f[0], { x: x - 1, zaps: 1, zapFor: 5 }); s.f[1].x = x
    step(s, [press(0), IDLE]); while (!s.f[1].launched) { assert.ok(s.t < 1); step(s, [IDLE, IDLE]) }
    s.f[1].cds = [9, 9, 9, 9]; assert.equal(willFall(s, 1), doomed, `${foe} ${x}`)
  }
})

test('Đinh ba thủy quái: đánh trượt vẫn mất lượt; để quá 8 giây thì hết', () => {
  const s = duel(8); step(s, [press(3), IDLE]); run(s, 0.5); step(s, [press(0), IDLE]); run(s, 0.4); assert.equal(s.f[0].zaps, 2)
  run(s, 7); assert.equal(s.f[0].zaps, 2); run(s, 0.6); assert.equal(s.f[0].zaps, 0)
})

test('Đinh ba thủy quái: đòn có điện đâm xuyên và phá tường, đòn thường thì không', () => {
  for (const charged of [true, false]) {
    const s = duel(1.4); s.f[0].x = 7.6; s.f[1].x = 9.35; wall(s, 8); s.f[0].zaps = charged ? 3 : 0; s.f[0].zapFor = 5
    step(s, [press(0), IDLE]); const e = run(s, 0.4)
    assert.equal(hits(e).length, Number(charged)); assert.equal(e.some(v => v.type === 'smash'), charged)
  }
})

test('máy cầm Mực dùng đủ bốn chiêu, trúng được đinh ba, và không tự nhảy ra ngoài sàn', () => {
  const casts = [0, 0, 0, 0]; let thrown = 0, dived = 0
  for (let g = 0; g < 20; g++) {
    const random = rng(g + 1), s = createMatch('duel', ['muc', 'loxo'], g + 1), a = createBot(0, random), b = createBot(1, random)
    let hop = -9 // lúc nhảy mà không phải đang tự cứu
    while (s.winner === null && s.t < 60) {
      step(s, [a(s), b(s)])
      for (const e of s.events) {
        if (e.type === 'cast' && e.who === 0) { casts[e.slot]!++; if (e.slot === 2 && !s.f[0].launched) hop = s.t }
        if (e.type === 'hit' && e.by === 0 && e.slot === 1) thrown++
        if (e.type === 'fall' && e.who === 0 && s.t - hop < 1.6) dived++
      }
    }
  }
  assert.ok(casts.every((n, slot) => n > (slot === 3 ? 4 : 10)), `${casts}`); assert.ok(thrown > casts[1]! * 0.25, `trúng ${thrown}/${casts[1]}`); assert.ok(dived <= 1, `nhảy ra ngoài ${dived} lần`)
})

test('Deathmatch có Mực chạy trọn trận, hai lần cùng seed thì y hệt', () => {
  const play = () => {
    const random = rng(7), s = createMatch('deathmatch', ['muc', 'bong', 'loxo', 'muc'], 7), m = createDeathmatch(4), bots = s.f.map((_, i) => createBot(i, random))
    while (s.t < 60) { step(s, bots.map(b => b(s))); advance(m, s) }
    return JSON.stringify([s, m])
  }
  const one = play(); assert.equal(one, play())
})
