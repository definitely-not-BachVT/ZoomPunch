import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createArena, rng, tileAt, windOf } from './arena.ts'
import { createBot } from './bot.ts'
import { CHARACTERS, EVENTS, LAYOUT, MODES, WARN, type CharId, type Mode } from './data.ts'
import { createMatch, DT, IDLE, step, type Input, type State } from './sim.ts'

const IDS = Object.keys(CHARACTERS) as CharId[]
const BOTH = Object.keys(MODES) as Mode[]
const run = (s: State, seconds: number, input: Input = IDLE) => { for (let n = Math.round(seconds / DT); n > 0; n--) step(s, s.f.map(() => input)) }
/** Trận có gió thổi về +x ngay lập tức, không có biến cố nào khác. */
function windy(char: CharId): State {
  const s = createMatch('duel', [char, char])
  s.arena.on = [{ kind: 'wind', warn: 0, left: 99, dx: 1, dz: 0 }]
  s.f[0].x = 5; s.f[0].z = 0.5; s.f[1].z = 8.5
  return s
}

test('sàn ngẫu nhiên: đối xứng qua tâm, đủ số ô, hàng ngoài cùng là ô thường, mỗi ván một khác', () => {
  for (const mode of BOTH) {
    const seen = new Set<string>()
    for (let seed = 0; seed < 40; seed++) {
      const { tiles, cols, rows } = createArena(mode, seed), all = tiles.join('')
      assert.deepEqual([tiles.length, tiles[0]!.length], [rows, cols])
      assert.equal(all, [...all].reverse().join(''))
      for (const [kind, pairs] of Object.entries(LAYOUT[mode])) assert.equal(all.split(kind).length - 1, pairs * 2)
      assert.match(tiles[0]! + tiles.map(r => r[0]! + r.at(-1)).join(''), /^\.+$/)
      seen.add(all)
    }
    assert.ok(seen.size > 35)
  }
})

test('không có seed: sàn cố định, không bao giờ có biến cố', () => {
  const s = createMatch('deathmatch', ['bong', 'ta'])
  assert.deepEqual(s.arena.tiles, MODES.deathmatch.tiles)
  run(s, 60)
  assert.deepEqual(s.arena.on, [])
})

test('biến cố báo trước đủ 2 giây, đúng lịch của từng chế độ, hết giờ thì tan', () => {
  for (const mode of BOTH) {
    const s = createMatch(mode, ['ta', 'ta'], 5), starts: number[] = [], { first, gap } = MODES[mode].events
    let warned = 0
    for (let n = 0; n < 90 / DT; n++) {
      const before = s.arena.on.map(h => h.warn)
      step(s, [IDLE, IDLE])
      if (s.arena.on.some(h => h.warn > 0)) { warned++; assert.deepEqual(windOf(s.arena), [0, 0], 'đang báo trước thì chưa thổi') }
      if (before.some(w => w > 0) && s.arena.on.every(h => h.warn <= 0)) starts.push(s.t)
    }
    assert.ok(Math.abs(starts[0]! - first) < 0.05, `${mode} ${starts[0]}`)
    starts.slice(1).forEach((t, n) => assert.ok(t - starts[n]! > gap[0] - 0.05 && t - starts[n]! < gap[1] + 0.05))
    assert.ok(Math.abs(warned * DT - starts.length * WARN) <= WARN + 0.1)
  }
})

test('gió: ai cũng trôi như nhau, và ai cũng đi ngược được', () => {
  for (const id of IDS) {
    const a = windy(id); run(a, 3)
    assert.ok(Math.abs(a.f[0].x - 5 - 3 * EVENTS.wind.speed) < 0.01, id)
    const b = windy(id); run(b, 3, { ...IDLE, mx: -1 })
    assert.ok(b.f[0].x < 5 - 1, id)
  }
})

test('gió: đang miễn đẩy thì không trôi; đẩy xuôi gió xa hơn ngược gió', () => {
  const s = windy('bong'); s.f[0].shield = 9; run(s, 2)
  assert.ok(Math.abs(s.f[0].x - 5) < 1e-9)
  const far = (k: number) => { const w = windy('bong'); w.f[0].x = 8; w.f[0].kx = 3 * k; w.f[0].launched = true; run(w, 1); return Math.abs(w.f[0].x - 8) }
  assert.ok(far(1) > far(-1) + 1)
})

test('cùng seed thì cùng diễn biến; máy đấu trên sàn ngẫu nhiên vẫn xong trận', () => {
  const play = (seed: number) => {
    const s = createMatch('duel', ['bong', 'ta'], seed), random = rng(seed), bots = [createBot(0, random), createBot(1, random)]
    while (s.winner === null && s.t < 300) step(s, bots.map(b => b(s)))
    return s
  }
  for (let seed = 1; seed < 8; seed++) assert.notEqual(play(seed).winner, null)
  assert.deepEqual(play(3), play(3))
  assert.equal(tileAt(play(3).arena, -1, 0), undefined)
})
