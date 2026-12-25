import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blocked, cloudOf, createArena, hidden, isSafe, isTrap, rng, runArena, tileAt, wallsOf, windOf } from './arena.ts'
import { createBot } from './bot.ts'
import { CHARACTERS, COLS, CRACK, EVENTS, LAYOUT, MODES, REGROW, WARN, type CharId, type Mode } from './data.ts'
import { createMatch, DT, IDLE, step, type Input, type State } from './sim.ts'

const IDS = Object.keys(CHARACTERS) as CharId[]
const BOTH = Object.keys(MODES) as Mode[]
const run = (s: State, seconds: number, input: Input = IDLE) => { for (let n = Math.round(seconds / DT); n > 0; n--) step(s, s.f.map(() => input)) }
/** Trận có gió thổi về +x ngay lập tức, không có biến cố nào khác. */
function windy(char: CharId): State {
  const s = createMatch('duel', [char, char])
  s.arena.on = [{ kind: 'wind', warn: 0, left: 99, dx: 1, dz: 0, tiles: [] }]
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
    const s = createMatch(mode, ['bong', 'bong'], 5), starts: number[] = [], { first, gap } = MODES[mode].events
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

/** Cho một người đứng nảy tại giữa ô (x, z). */
const stand = (s: State, x: number, z: number) => { Object.assign(s.f[0], { x: x + 0.5, z: z + 0.5, kx: 0, kz: 0 }) }
const quake = (tiles: number[], warn = WARN) => ({ kind: 'quake' as const, warn, left: EVENTS.quake.time, dx: 1, dz: 0, tiles })

test('ô nứt: Tạ đáp 1 lần là vỡ, Lò Xo 2, Bông 3; vỡ thì rơi, 8 giây sau mọc lại lành lặn', () => {
  for (const [id, lands] of [['ta', 1], ['loxo', 2], ['bong', 3]] as const) {
    const s = createMatch('duel', [id, id])
    s.arena.tiles[0] = 'n' + s.arena.tiles[0]!.slice(1); stand(s, 0, 0)
    let count = 0
    while (!s.f[0].falling) { step(s, [IDLE, IDLE]); count += s.events.filter(e => (e.type === 'land' || e.type === 'break') && e.who === 0).length }
    assert.equal(count, lands, id)
    assert.equal(tileAt(s.arena, 0.5, 0.5), undefined)
    run(s, REGROW + 0.05)
    assert.equal(tileAt(s.arena, 0.5, 0.5), 'n'); assert.deepEqual(s.arena.wear, {})
  }
  assert.equal(CRACK.load.ta, CRACK.full)
})

test('động đất: báo trước thì ô còn đỡ được, hết 2 giây thì rơi, 8 giây sau mọc lại', () => {
  const s = createMatch('duel', ['bong', 'bong']); stand(s, 3, 3)
  s.arena.on = [quake([3 * COLS + 3])]
  assert.equal(isSafe(s.arena, 3.5, 3.5, 'bong'), false)
  run(s, WARN - 0.05); assert.equal(s.f[0].falling, false)
  run(s, 2); assert.equal(s.f[0].falling, true); assert.equal(s.winner, 1)
  run(s, REGROW - 1.9); assert.equal(tileAt(s.arena, 3.5, 3.5), '.')
})

test('động đất: đang rung thì nảy cao hơn 40%', () => {
  const top = (on: boolean) => { const s = createMatch('duel', ['ta', 'ta']); if (on) s.arena.on = [quake([], 0)]; let y = 0; run(s, 0.5); for (let n = 0; n < 60; n++) { step(s, [IDLE, IDLE]); y = Math.max(y, s.f[0].y) } return y }
  assert.ok(Math.abs(top(true) / top(false) - EVENTS.quake.hop) < 0.02)
})

test('động đất chọn ô: không quá số cho phép, không cắt rời sàn, 1 đấu 1 chừa vùng giữa', () => {
  for (const mode of BOTH) {
    let quakes = 0
    for (let seed = 0; seed < 60; seed++) {
      const s = createMatch(mode, ['bong', 'bong'], seed), { cols, rows } = s.arena
      for (let n = 0; n < 40 / DT && quakes < 60; n++) {
        step(s, [IDLE, IDLE])
        const h = s.arena.on.find(o => o.kind === 'quake' && o.warn > WARN - 0.01)
        if (!h) continue
        quakes++
        assert.ok(h.tiles.length > 0 && h.tiles.length <= MODES[mode].events.holes && new Set(h.tiles).size === h.tiles.length)
        if (mode === 'duel') for (const t of h.tiles) assert.ok(Math.abs((t % cols) - (cols - 1) / 2) > 2 || Math.abs(Math.floor(t / cols) - (rows - 1) / 2) > 1)
        const gone = new Set([...h.tiles, ...s.arena.holes.map(o => o.tile)])
        const seen = new Set([[...Array(cols * rows).keys()].find(t => !gone.has(t))!])
        for (const t of seen) for (const [x, z] of [[t % cols + 1, Math.floor(t / cols)], [t % cols - 1, Math.floor(t / cols)], [t % cols, Math.floor(t / cols) + 1], [t % cols, Math.floor(t / cols) - 1]] as const)
          if (x >= 0 && x < cols && z >= 0 && z < rows && !gone.has(z * cols + x)) seen.add(z * cols + x)
        assert.equal(seen.size, cols * rows - gone.size)
      }
    }
    assert.ok(quakes > 20, `${mode} ${quakes}`)
  }
})

test('máy tự tránh hố và ô nứt: không ai đẩy thì hiếm khi tự rơi', () => {
  let fell = 0
  for (let seed = 1; seed <= 24; seed++) {
    const s = createMatch('deathmatch', [IDS[seed % IDS.length]!, 'bong'], seed), bot = createBot(0, rng(seed))
    s.f[1].falling = true; s.f[1].y = -50 // chỉ còn một mình
    for (let n = 0; n < 60 / DT && !s.f[0].falling; n++) step(s, [{ ...bot(s), press: null }, IDLE])
    if (s.f[0].falling) fell++
  }
  assert.ok(fell <= 2, `rơi ${fell}/24`)
})

const wall = (...tiles: number[]) => ({ kind: 'wall' as const, warn: 0, left: 99, dx: 1, dz: 0, tiles })
/** Người 0 ở (5, 4.5), người 1 ở (x, 4.5), một khối tường ở ô (6, 4). */
function walled(a: CharId, b: CharId, x = 7.5): State {
  const s = createMatch('duel', [a, b])
  s.arena.on = [wall(4 * COLS + 6)]
  Object.assign(s.f[0], { x: 5.3, z: 4.5, fx: 1, fz: 0, cds: [0, 0, 0, 0] }); Object.assign(s.f[1], { x, z: 4.5, cds: [0, 0, 0, 0] })
  return s
}

test('tường: đi không qua được, đi vòng thì được', () => {
  for (const id of IDS) {
    const s = walled(id, 'bong', 14); run(s, 4, { ...IDLE, mx: 1 })
    assert.ok(Math.abs(s.f[0].x - 5.7) < 1e-9, id)
    const t = walled(id, 'bong', 14); t.f[0].z = 3.5; run(t, 2, { ...IDLE, mx: 1 }); assert.ok(t.f[0].x > 7, id)
  }
})

test('tường: văng vào thì bật ngược lại với nửa tốc độ', () => {
  const s = walled('bong', 'bong', 14); Object.assign(s.f[0], { x: 4, kx: 6, launched: true, y: 1, vy: 0 })
  let bump = 0
  for (let n = 0; n < 60 && !bump; n++) { step(s, [IDLE, IDLE]); for (const e of s.events) if (e.type === 'bump') bump = e.speed }
  assert.ok(bump > 1); assert.ok(Math.abs(s.f[0].kx + bump * EVENTS.wall.bounce) < 1e-9)
})

test('tường chặn kỹ năng cơ bản, không chặn Ult; Ult phá tường', () => {
  const hits = (id: CharId, slot: 0 | 1 | 2 | 3, on: boolean) => {
    const s = walled(id, 'loxo', 7.4); if (!on) s.arena.on = []
    let hit = false, smashed = false
    for (let n = 0; n < 5 / DT; n++) { step(s, [{ mx: 0, mz: 0, press: n ? null : slot, hold: n < 70 }, IDLE]); for (const e of s.events) { hit ||= e.type === 'hit' && e.by === 0 && e.slot === slot; smashed ||= e.type === 'smash' } }
    return { hit, smashed, left: wallsOf(s.arena).length }
  }
  assert.equal(hits('bong', 1, false).hit, true); assert.equal(hits('bong', 1, true).hit, false)
  for (const id of IDS) if (!['empower', 'drag'].includes(CHARACTERS[id].skills[3].kind)) assert.deepEqual(hits(id, 3, true), { hit: true, smashed: true, left: 0 }, id)
})

test('tường mọc: 2 đến 4 khối, tránh hai hàng ngoài cùng; ai đứng đúng chỗ thì bị đẩy ra ngoài', () => {
  let seen = 0
  for (let seed = 0; seed < 80 && seen < 25; seed++) for (const mode of BOTH) {
    const s = createMatch(mode, ['bong', 'bong'], seed), { cols, rows } = s.arena
    for (let n = 0; n < 20 / DT && !wallsOf(s.arena).length; n++) step(s, [IDLE, IDLE])
    const walls = wallsOf(s.arena); if (!walls.length) continue
    seen++; assert.ok(walls.length >= EVENTS.wall.min && walls.length <= EVENTS.wall.max)
    for (const t of walls) { const x = t % cols, z = Math.floor(t / cols); assert.ok(x > 1 && x < cols - 2 && z > 1 && z < rows - 2) }
  }
  assert.ok(seen >= 20)
  const s = walled('ta', 'ta'); s.f[0].x = 6.5; step(s, [IDLE, IDLE]); assert.ok(!blocked(s.arena, s.f[0].x, s.f[0].z, s.f[0].x, s.f[0].z + 1e-6))
})

test('mây bão: che khoảng một phần ba sàn, trôi qua rồi tan', () => {
  for (const mode of BOTH) {
    const s = createMatch(mode, ['bong', 'bong']); s.arena.on = [{ kind: 'storm', warn: 0, left: EVENTS.storm.time / 2, dx: 1, dz: 0, tiles: [] }]
    let covered = 0
    for (let x = 0.5; x < s.arena.cols; x++) for (let z = 0.5; z < s.arena.rows; z++) if (hidden(s.arena, x, z)) covered++
    const part = covered / (s.arena.cols * s.arena.rows); assert.ok(part > 0.25 && part < 0.4, `${mode} ${part}`)
    const from = cloudOf(s.arena)!.x; run(s, 1); assert.ok(cloudOf(s.arena)!.x > from); run(s, 3); assert.equal(cloudOf(s.arena), null)
  }
})

test('phút cuối Deathmatch: có lúc hai biến cố chồng nhau, không bao giờ ba, không trùng loại, mây không che hố', () => {
  let double = 0
  for (let seed = 0; seed < 12; seed++) {
    const s = createMatch('deathmatch', ['bong', 'bong'], seed); s.t = 118; s.arena.next = 1
    for (let n = 0; n < 62 / DT; n++) {
      step(s, [IDLE, IDLE])
      const kinds = s.arena.on.map(h => h.kind)
      assert.ok(kinds.length <= 2 && new Set(kinds).size === kinds.length)
      if (kinds.includes('storm')) assert.ok(!kinds.includes('quake'))
      if (kinds.length === 2) double++
    }
  }
  assert.ok(double > 60)
})

test('báo nguy khi sắp đáp vào hố, ô sắp rơi và ô nứt sẽ vỡ; không báo với tường hay ngoài mép', () => {
  const a = createArena('duel'); a.tiles = a.tiles.map((row, z) => (z === 1 ? '.n' + row.slice(2) : row))
  a.holes = [{ tile: 2 * COLS + 3, left: 5 }]
  a.on = [{ kind: 'quake', warn: 1, left: 2, dx: 1, dz: 0, tiles: [4 * COLS + 4] }, { kind: 'wall', warn: 1, left: 9, dx: 1, dz: 0, tiles: [5 * COLS + 5] }]
  assert.ok(isTrap(a, 3.5, 2.5, 'bong')); assert.ok(isTrap(a, 4.5, 4.5, 'bong'))
  assert.ok(isTrap(a, 1.5, 1.5, 'ta')); assert.ok(!isTrap(a, 1.5, 1.5, 'bong'))
  assert.ok(!isTrap(a, 5.5, 5.5, 'ta')); assert.ok(!isTrap(a, -1, 3, 'ta')); assert.ok(!isTrap(a, 8.5, 4.5, 'ta'))
})

test('gió: cơn sau lệch cơn trước ít nhất một góc vuông, và đủ tám hướng', () => {
  const seen = new Set<number>()
  let pairs = 0
  for (let seed = 1; seed <= 60; seed++) {
    const a = createArena('deathmatch', seed)
    let last: readonly [number, number] | null = null
    let was: unknown = null
    for (let t = 0; t < 180; t += 0.1) {
      runArena(a, 'deathmatch', t, 0.1)
      const h = a.on.find(o => o.kind === 'wind')
      if (!h || h === was) continue
      if (last) { pairs++; assert.ok(h.dx * last[0] + h.dz * last[1] < 1e-6, `seed ${seed}`) }
      was = h
      last = [h.dx, h.dz]
      seen.add(Math.round(Math.atan2(h.dz, h.dx) / (Math.PI / 4)) & 7)
    }
  }
  assert.ok(pairs > 100)
  assert.equal(seen.size, 8)
})
