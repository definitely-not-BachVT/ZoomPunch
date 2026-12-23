import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rng } from './arena.ts'
import { createBot } from './bot.ts'
import { CHARACTERS, MODES, type CharId } from './data.ts'
import { advance, createDeathmatch, POINTS, ranking, RULES, type Match } from './deathmatch.ts'
import { cooldownOf, createMatch, createState, DT, IDLE, step, type SimEvent, type State } from './sim.ts'

const FOUR: CharId[] = ['bong', 'loxo', 'ta', 'bong']
const hit = (who: number, by: number): SimEvent => ({ type: 'hit', who, by, slot: 1, speed: 3, timed: false, combo: 1 })
const fall = (who: number): SimEvent => ({ type: 'fall', who })

/** Trận chỉ có sự kiện dựng sẵn, để thử riêng phần tính điểm. */
function table(count = 4) {
  const m = createDeathmatch(count), s = createMatch('deathmatch', FOUR.slice(0, count))
  const at = (t: number, ...events: SimEvent[]) => { s.t = t; s.events = events; advance(m, s); return m.news }
  const kill = (t: number, killer: number, victim: number) => { at(t - 0.1, hit(victim, killer)); return at(t, fall(victim))[0]! }
  const points = () => m.players.map(p => p.score)
  return { m, s, at, kill, points }
}

test('hạ gục cho người đẩy cuối, hỗ trợ cho người khác trong 5 giây', () => {
  const { at, points, m } = table()
  at(1, hit(3, 2)); at(3, hit(3, 1)); at(4, hit(3, 0))
  const [news] = at(7, fall(3)) // người 2 đẩy trúng đã 6 giây: hết hạn
  assert.deepEqual([news!.killer, news!.assists], [0, [1]])
  assert.deepEqual(points(), [POINTS.kill + POINTS.firstBlood, POINTS.assist, 0, 0])
  assert.deepEqual([m.players[0]!.kills, m.players[1]!.assists, m.players[3]!.deaths], [1, 1, 1])
  at(8, fall(3)); assert.equal(m.players[3]!.score, POINTS.self, 'chết rồi thì đòn cũ không còn tính')
})

test('tự rơi: trừ điểm, không ai được điểm, vẫn chưa mất first blood', () => {
  const { at, kill, points } = table()
  assert.equal(at(1, fall(2))[0]!.killer, null); assert.deepEqual(points(), [0, 0, POINTS.self, 0])
  assert.deepEqual(kill(5, 0, 1).bonuses, ['firstBlood']); assert.deepEqual(kill(20, 0, 1).bonuses, [])
})

test('revenge: chỉ khi hạ đúng người vừa hạ mình, một lần', () => {
  const { kill } = table()
  kill(1, 0, 1)
  assert.deepEqual(kill(10, 1, 2).bonuses, [])
  assert.deepEqual(kill(20, 1, 0).bonuses, ['revenge']); assert.deepEqual(kill(30, 1, 0).bonuses, ['streak3'])
})

test('hạ liên tiếp trong 4 giây: double, triple, quad; quá 4 giây thì tính lại', () => {
  const { kill, m } = table()
  kill(1, 0, 1)
  assert.deepEqual(kill(4, 0, 2).bonuses, ['double']); assert.deepEqual(kill(7, 0, 3).bonuses, ['triple', 'streak3'])
  assert.deepEqual(kill(10, 0, 1).bonuses, ['quad']); assert.deepEqual(kill(13, 0, 2).bonuses, ['quad', 'streak5'])
  assert.deepEqual(kill(18, 0, 3).bonuses, []); assert.equal(m.players[0]!.best, 6)
})

test('chuỗi: chặn chuỗi từ 3 mạng, chết thì chuỗi về 0 nhưng chuỗi dài nhất vẫn giữ', () => {
  const { kill, m } = table()
  for (const t of [1, 10, 20]) kill(t, 0, 1)
  assert.deepEqual(kill(30, 2, 0).bonuses, ['shutdown'])
  assert.deepEqual([m.players[0]!.streak, m.players[0]!.best], [0, 3])
  assert.deepEqual(kill(40, 3, 0).bonuses, [])
})

test('hai người hạ nhau cùng lúc: cả hai được điểm như nhau', () => {
  const { at, points, m } = table(2)
  at(1, hit(0, 1), hit(1, 0)); at(2, fall(0), fall(1))
  assert.equal(points()[0], points()[1]); assert.equal(points()[0], POINTS.kill + POINTS.firstBlood)
  assert.deepEqual(m.players.map(p => [p.streak, p.deaths]), [[0, 1], [0, 1]])
})

test('hết giờ: hơn điểm thì thắng, bằng điểm thì đấu thêm tới khi có người dẫn', () => {
  const { at, kill, m } = table()
  kill(1, 0, 1); m.left = DT; at(2); assert.ok(m.over); assert.equal(ranking(m)[0], 0)
  const tie = table()
  tie.m.left = DT; tie.at(1); assert.ok(tie.m.overtime && !tie.m.over)
  tie.kill(3, 2, 1); assert.ok(tie.m.over); assert.equal(ranking(tie.m)[0], 2)
})

/** Chạy thật: rơi rồi hồi sinh. */
function dropped(): { s: State; m: Match } {
  const s = createMatch('deathmatch', FOUR), m = createDeathmatch(4)
  Object.assign(s.f[1], { x: -3, y: 0.01, vy: -1, cds: [0, 3, 0, 9] })
  while (!m.players[1]!.deaths) { step(s, s.f.map(() => IDLE)); advance(m, s) }
  return { s, m }
}
const tick = (s: State, m: Match, press: 0 | 1 | null = null) => { step(s, s.f.map((_, i) => (i === 1 ? { mx: 0, mz: 0, press } : IDLE))); advance(m, s) }

test('hồi sinh sau 2 giây ở chỗ xa mọi người, giữ thời gian hồi chiêu', () => {
  const { s, m } = dropped(), t = s.t
  while (!m.spawned.length) tick(s, m)
  assert.ok(Math.abs(s.t - t - RULES.respawn) < 0.05); assert.deepEqual(m.spawned, [1])
  const f = s.f[1]
  assert.ok(!f.falling && f.y > 4); assert.ok(Math.abs(f.cds[3] - (9 - RULES.respawn)) < 0.1)
  assert.ok(f.x > 3 && f.x < MODES.deathmatch.cols - 3 && f.z > 3 && f.z < MODES.deathmatch.rows - 3)
  for (const o of [s.f[0], s.f[2]!, s.f[3]!]) assert.ok(Math.hypot(o.x - f.x, o.z - f.z) > 3)
  assert.equal(s.winner, null)
})

test('miễn đẩy 1,5 giây sau khi đáp; ra chiêu thì mất ngay', () => {
  const { s, m } = dropped()
  while (!m.spawned.length) tick(s, m)
  let landed = 0
  while (s.f[1].shield) { tick(s, m); if (!landed && s.events.some(e => e.type === 'land' && e.who === 1)) landed = s.t }
  assert.ok(Math.abs(s.t - landed - RULES.shield) < 0.05)
  s.f[1].shield = 1; Object.assign(s.f[0], { x: s.f[1].x - 1, z: s.f[1].z, fx: 1, fz: 0, act: null, cds: [0, 0, 0, 0], stun: 0 })
  const strike = (press: 0 | null) => {
    const all: SimEvent[] = []
    for (let n = 0; n < 40; n++) { step(s, s.f.map((_, i) => ({ mx: 0, mz: 0, press: n ? null : i === 0 ? 1 : i === 1 ? press : null }))); all.push(...s.events) }
    return all
  }
  assert.ok(strike(null).some(e => e.type === 'resist' && e.who === 1))
  s.f[1].shield = 9; s.f[1].cds[0] = 0; s.f[1].act = null
  strike(0); assert.equal(s.f[1].shield, 0)
})

test('Deathmatch: K, L, Ult mạnh và hồi nhanh hơn, đánh thường giữ nguyên; 1 đấu 1 không đổi', () => {
  const duel = createState('ta', 'ta'), dm = createMatch('deathmatch', ['ta', 'ta'])
  const c = CHARACTERS.ta
  for (const slot of [0, 1, 2, 3] as const) {
    assert.equal(cooldownOf(duel, duel.f[0], slot), c.skills[slot].cd)
    assert.ok(Math.abs(cooldownOf(dm, dm.f[0], slot) - c.skills[slot].cd * (slot ? 0.6 : 1)) < 1e-9)
  }
  assert.ok(Math.abs(dm.f[0].cds[3] - 12) < 1e-9)
  const speed = (s: State, slot: 0 | 1) => {
    Object.assign(s.f[0], { x: 6, z: 4.5, fx: 1, fz: 0, cds: [0, 0, 0, 0] }); Object.assign(s.f[1], { x: 7, z: 4.5 })
    for (let n = 0; n < 60; n++) {
      step(s, [{ mx: 0, mz: 0, press: n ? null : slot }, IDLE])
      for (const e of s.events) if (e.type === 'hit') return e.speed
    }
    return 0
  }
  const [a, b] = [speed(createState('ta', 'ta'), 1), speed(createMatch('deathmatch', ['ta', 'ta']), 1)]
  assert.ok(a > 0 && Math.abs(b / a - MODES.deathmatch.power.ta) < 1e-9)
  assert.equal(speed(createState('ta', 'ta'), 0), speed(createMatch('deathmatch', ['ta', 'ta']), 0))
})

test('bốn máy đấu trọn trận: điểm khớp với số mạng, chạy lại ra đúng kết quả cũ', () => {
  const play = () => {
    const s = createMatch('deathmatch', FOUR), m = createDeathmatch(4), random = rng(7), bots = s.f.map((_, i) => createBot(i, random))
    let sum = 0
    while (!m.over && s.t < 400) {
      step(s, bots.map(b => b(s))); advance(m, s)
      for (const n of m.news) sum += n.killer === null ? POINTS.self : POINTS.kill + n.assists.length * POINTS.assist + n.bonuses.reduce((t, x) => t + POINTS[x], 0)
    }
    assert.ok(m.over); assert.equal(m.players.reduce((t, p) => t + p.score, 0), sum)
    assert.ok(m.players.reduce((t, p) => t + p.kills, 0) <= m.players.reduce((t, p) => t + p.deaths, 0))
    return JSON.stringify(m.players)
  }
  assert.equal(play(), play())
})
