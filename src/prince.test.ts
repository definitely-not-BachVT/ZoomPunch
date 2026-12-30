import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHARACTERS, FLAG, GRIP, GUARD, MODES, QUAKE, STUN, type CharId, type Slot } from './data.ts'
import { indexOf, ringAt, rng, runArena, tileAt, wallsOf } from './arena.ts'
import { createBot } from './bot.ts'
import { advance, createDeathmatch } from './deathmatch.ts'
import { createMatch, createState, DT, falls, IDLE, inReach, isDragged, massOf, step, willFall, type Input, type SimEvent, type State } from './sim.ts'

const press = (slot: Slot, mx = 0, mz = 0): Input => ({ mx, mz, press: slot })
const near = (a: number, b: number, eps: number, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} ${a} khác ${b}`)
function run(s: State, seconds: number, a: Input = IDLE, b: Input = IDLE): SimEvent[] {
  const all: SimEvent[] = []
  for (let n = Math.round(seconds / DT); n > 0; n--) { step(s, [a, b]); all.push(...s.events) }
  return all
}
/** Prince ở (6.5, 5.5) nhìn sang phải, đối thủ cách gap ô, chiêu nào cũng sẵn sàng; flag: cờ cắm sẵn cách chừng này ô. */
function duel(gap: number, flag?: number, foe: CharId = 'loxo'): State {
  const s = createState('prince', foe)
  Object.assign(s.f[0], { x: 6.5, cds: [0, 0, 0, 0] }); Object.assign(s.f[1], { x: 6.5 + gap, fx: -1, cds: [0, 0, 0, 0] })
  if (flag !== undefined) s.flags = [{ owner: 0, x: 6.5 + flag, z: 5.5, left: FLAG.time }]
  return s
}
const wall = (s: State, x: number) => { s.arena.on = [{ kind: 'wall', warn: 0, left: 9, dx: 0, dz: 0, tiles: [5 * s.arena.cols + x] }] }
const at = (s: State) => s.flags.map(g => [g.x, g.z])
/** Bấm Ult và chạy tới lúc dậm xong. */
function ult(s: State, b: Input = IDLE): SimEvent[] {
  step(s, [press(3), b]); const all = [...s.events]
  while (s.f[0].act) { step(s, [IDLE, b]); all.push(...s.events) }
  return all
}

test('Hoàng kỳ: cắm cách 8 ô, không đụng tới ai, đứng 10 giây rồi mất', () => {
  const s = duel(4); step(s, [press(1), IDLE]); const e = run(s, 0.3)
  assert.deepEqual(at(s), [[14.5, 5.5]]); assert.equal(e.some(v => v.type === 'hit'), false); assert.equal(s.f[1].x, 10.5)
  s.f[0].cds[1] = 99; run(s, FLAG.time - 0.1); assert.equal(s.flags.length, 1); run(s, 0.2); assert.equal(s.flags.length, 0)
})

test('Hoàng kỳ: quá mép thì cắm ở ô cuối, gặp tường thì dừng trước tường, qua được hố; cắm lá mới thì lá cũ mất', () => {
  const edge = duel(3); edge.f[0].x = 14.5; edge.f[1].x = 3; step(edge, [press(1), IDLE]); run(edge, 0.3); assert.deepEqual(at(edge), [[18.5, 5.5]])
  const s = duel(-3); wall(s, 10); step(s, [press(1), IDLE]); run(s, 0.3); assert.deepEqual(at(s), [[9.5, 5.5]])
  const pit = duel(-3); pit.arena.holes = [{ tile: 5 * 19 + 14, left: 9 }, { tile: 5 * 19 + 10, left: 9 }]
  step(pit, [press(1), IDLE]); run(pit, 0.3); assert.deepEqual(at(pit), [[13.5, 5.5]])
  pit.f[0].cds[1] = 0; step(pit, [press(1, 0, 1), IDLE]); run(pit, 0.3); assert.deepEqual(at(pit), [[6.5, 10.5]])
})

test('Hoàng kỳ: ô dưới cờ sập hoặc Prince rơi thì mất cờ', () => {
  const s = duel(3, 5); s.arena.holes = [{ tile: 5 * 19 + 11, left: 3 }]; step(s, [IDLE, IDLE]); assert.equal(s.flags.length, 0)
  const t = duel(3, 5); t.f[0].falling = true; step(t, [IDLE, IDLE]); assert.equal(t.flags.length, 0)
})

test('Đứng cách cờ của mình không quá 4,5 ô thì đánh thường nhanh hơn 70%; cờ của người khác thì không', () => {
  const blows = (flag: number | undefined, owner = 0) => {
    const s = duel(8, flag); if (flag !== undefined) Object.assign(s.flags[0]!, { owner, left: 99 })
    let n = 0
    for (let k = 0; k < 20 / DT; k++) { step(s, [press(0), IDLE]); n += s.events.filter(e => e.type === 'cast').length }
    return n
  }
  near(blows(undefined), 16, 1); near(blows(FLAG.range), 27, 1); near(blows(FLAG.range + 0.1), 16, 1); near(blows(0, 1), 16, 1)
  const windup = (flag?: number) => { const s = duel(8, flag); step(s, [press(0), IDLE]); let t = 0; while (!s.events.some(e => e.type === 'strike')) { step(s, [IDLE, IDLE]); t += DT } return t }
  near(windup() / windup(1), FLAG.rate, 0.25)
})

test('Đâm gần cờ: hất văng và choáng như một chiêu, ép người đang vận chiêu; xa cờ thì vẫn là đánh thường', () => {
  const stab = (flag?: number, foe: CharId = 'loxo') => { const s = duel(1.5, flag, foe); step(s, [press(0), IDLE]); while (!s.events.some(e => e.type === 'hit')) { assert.ok(s.t < 1); step(s, [IDLE, IDLE]) } return s }
  const near1 = stab(-3), far = stab(-5), v = FLAG.power / CHARACTERS.loxo.m
  assert.ok(near1.f[1].launched); near(near1.f[1].stun, STUN.skill, 1e-9); near(near1.f[1].kx, v * Math.cos(Math.PI / 9), 1e-3)
  assert.ok(!far.f[1].launched); assert.equal(far.f[1].stun, 0); assert.ok(far.f[1].kx < 1)
  const busy = duel(1.5, -3, 'ta'); step(busy, [IDLE, press(3)]); run(busy, 0.6, IDLE, { ...IDLE, hold: true })
  Object.assign(busy.f[1], { x: 8 }); step(busy, [press(0), { ...IDLE, hold: true }]); assert.ok(run(busy, 0.3, IDLE, { ...IDLE, hold: true }).some(e => e.type === 'forced'))
  const wide = createMatch('deathmatch', ['prince', 'loxo']); Object.assign(wide.f[0], { x: 9.5, z: 6.5, fx: 1, fz: 0 }); Object.assign(wide.f[1], { x: 11, z: 6.5 }); wide.flags = [{ owner: 0, x: 8.5, z: 6.5, left: 9 }]
  step(wide, [press(0), IDLE]); let speed = 0; while (!speed) { assert.ok(wide.t < 1); step(wide, [IDLE, IDLE]); for (const e of wide.events) if (e.type === 'hit') speed = e.speed }
  near(speed, v * MODES.deathmatch.power.prince, 1e-9) // Deathmatch cũng nhân lực như mọi chiêu
})

test('Đâm gần cờ: một đòn ở giữa sàn thì đối thủ còn cứu được, sát mép thì chắc chắn rơi', () => {
  for (const foe of ['bong', 'loxo', 'muc', 'prince'] as const) for (const [x, doomed] of [[9.5, false], [18, true]] as const) {
    const s = duel(1, 0, foe); s.f[0].x = x - 1; s.f[1].x = x; s.flags[0]!.x = x - 2
    step(s, [press(0), IDLE]); while (!s.f[1].launched) { assert.ok(s.t < 1); step(s, [IDLE, IDLE]) }
    s.f[1].cds = [9, 9, 9, 9]; assert.equal(willFall(s, 1), doomed, `${foe} ${x}`)
  }
})

test('Giáp bảo vệ: 3 giây nặng hơn 1,6 lần và bám hơn 1,5 lần, nên bay gần hơn hẳn; không đẩy ai', () => {
  const s = duel(1); step(s, [press(2), IDLE]); assert.equal(run(s, 0.2).some(e => e.type === 'hit'), false)
  near(massOf(s.f[0]), CHARACTERS.prince.m * GUARD.m, 1e-9); run(s, 3); near(massOf(s.f[0]), CHARACTERS.prince.m, 1e-9)
  const flown = (guard: number) => { const t = duel(6); Object.assign(t.f[0], { x: 2, y: 0.9, vy: 0, guard }); t.f[0].kx = 7 / massOf(t.f[0]); t.f[0].launched = true; run(t, 2.5); return t.f[0].x - 2 }
  assert.ok(flown(3) < flown(0) * 0.6, `${flown(3)} ${flown(0)}`)
  assert.ok(CHARACTERS.prince.mu * GRIP['.']! * GUARD.mu < 1) // độ bám chưa chạm trần thì giáp mới có tác dụng
})

test('Kéo cờ: chỉ dùng được khi cờ của mình cách không quá 6 ô; bấm lúc chưa đủ điều kiện thì không mất hồi chiêu', () => {
  for (const [flag, ok] of [[6, true], [6.01, false], [undefined, false]] as const) {
    const s = duel(-3, flag); assert.equal(inReach(s, 0, 3), ok); step(s, [press(3), IDLE]); run(s, 0.3)
    assert.equal(s.f[0].act !== null, ok, `${flag}`); assert.equal(s.f[0].cds[3] > 0, ok)
  }
  const other = duel(-3, 2); other.flags[0]!.owner = 1; assert.equal(inReach(other, 0, 3), false)
})

test('Kéo cờ: Prince tới đúng cờ, gom người cản đường vào ô cờ, không đẩy, không choáng, không làm chậm', () => {
  const s = duel(3, 6); s.f[1].z = 6.2; const e = ult(s)
  near(s.f[0].x, 12.5, 1e-9); near(s.f[0].z, 5.5, 1e-9); assert.equal(s.flags.length, 0)
  assert.equal(indexOf(s.arena, s.f[1].x, s.f[1].z), indexOf(s.arena, 12.5, 5.5))
  assert.deepEqual([s.f[1].kx, s.f[1].kz, s.f[1].stun, s.f[1].slow, s.f[1].launched], [0, 0, 0, 0, false])
  assert.equal(e.filter(v => v.type === 'hit').length, 1); near(s.t, 0.35 + 0.5 + QUAKE.jump, 3 * DT)
  const wide = duel(3, 6); wide.f[1].z = 6.5; ult(wide); assert.equal(wide.f[1].x, 9.5) // đứng lệch quá 0,8 ô thì không bị kéo
})

test('Kéo cờ: người bị kéo không tự đi được, tới cờ là tự do ngay; vẫn bay qua hố', () => {
  const s = duel(2, 6); s.arena.holes = [9, 10, 11].map(x => ({ tile: 5 * 19 + x, left: 9 })); const away = { ...IDLE, mx: -1 }
  step(s, [press(3), IDLE]); while (!isDragged(s, 1)) { assert.ok(s.t < 1); step(s, [IDLE, IDLE]) }
  while (isDragged(s, 1)) step(s, [IDLE, away])
  assert.equal(s.f[0].act !== null, true); near(s.f[1].x, 12.5, 0.41); const x = s.f[1].x
  run(s, 0.3, IDLE, away); assert.ok(s.f[1].x < x - 0.4); assert.ok(!s.f[0].falling && !s.f[1].falling)
})

test('Kéo cờ: cờ cắm sát mép thì người bị gom vẫn đứng trong sàn', () => {
  for (const side of [-0.75, 0.75]) {
    const s = duel(3, 5.5); Object.assign(s.f[0], { x: 13, z: 0.5 }); s.flags[0] = { owner: 0, x: 18.5, z: 0.5, left: 9 }; Object.assign(s.f[1], { x: 18, z: 0.5 + Math.abs(side) })
    if (side < 0) Object.assign(s.f[0], { z: 10.5 }), s.flags[0]!.z = 10.5, s.f[1].z = 10.5 + side
    ult(s); assert.ok(isDragged(s, 1) === false && s.f[1].x < 19 && s.f[1].z > 0 && s.f[1].z < 11); run(s, 1); assert.ok(!s.f[1].falling && !s.f[0].falling)
  }
})

test('Kéo cờ: phá tường trên đường, ép người đang vận chiêu tung sớm, không kéo người đang miễn đẩy', () => {
  const s = duel(3, 6); wall(s, 8); assert.equal(ult(s).filter(e => e.type === 'smash').length, 1); assert.equal(wallsOf(s.arena).length, 0); near(s.f[0].x, 12.5, 1e-9)
  const busy = duel(3, 6, 'ta'); step(busy, [IDLE, press(3)]); run(busy, 0.5, IDLE, { ...IDLE, hold: true })
  assert.ok(ult(busy, { ...IDLE, hold: true }).some(e => e.type === 'forced' && e.who === 1))
  const safe = duel(3, 6); safe.f[1].shield = 9; ult(safe); assert.equal(safe.f[1].x, 9.5)
})

test('Kéo cờ: Lò Xo đang phóng Siêu nảy thì không bị kéo; đang bị kéo mà phóng lên thì tuột ra', () => {
  const s = duel(3, 6); s.f[1].x = 11; step(s, [IDLE, press(3)]); while (s.f[1].act?.phase !== 'active') step(s, [IDLE, IDLE])
  const e = ult(s); assert.equal(e.some(v => v.type === 'hit' && v.who === 1), false)
  const t = duel(1, 6); step(t, [press(3), IDLE]); while (!isDragged(t, 1)) { assert.ok(t.t < 1); step(t, [IDLE, IDLE]) }
  Object.assign(t.f[1], { unstoppable: 1 })
  const x = t.f[1].x; step(t, [IDLE, IDLE]); assert.ok(!isDragged(t, 1)); near(t.f[1].x, x, 0.1)
})

test('Kéo cờ: đang bị kéo qua hố thì không báo là sắp rơi', () => {
  const s = duel(1, 6); s.arena.holes = [9, 10, 11].map(x => ({ tile: 5 * 19 + x, left: 9 })); s.f[1].cds = [9, 9, 9, 9]
  step(s, [press(3), IDLE]); let seen = 0
  while (s.f[0].act) { step(s, [IDLE, IDLE]); if (isDragged(s, 1)) { seen++; assert.equal(willFall(s, 1), false) } }
  assert.ok(seen > 10)
})

test('Kéo cờ: dậm xong thì đúng vòng 16 ô quanh cờ sập 4 giây, ô cờ và 8 ô sát nó còn nguyên', () => {
  const s = duel(-5, 3); ult(s); const ring = ringAt(s.arena, 9.5, 5.5, QUAKE.ring); assert.equal(ring.length, 16)
  assert.deepEqual(s.arena.holes.map(h => h.tile).sort((a, b) => a - b), [...ring].sort((a, b) => a - b))
  for (let x = 8.5; x <= 10.5; x++) for (let z = 4.5; z <= 6.5; z++) assert.ok(tileAt(s.arena, x, z))
  run(s, QUAKE.time - 0.05); assert.equal(s.arena.holes.length, 16); run(s, 0.1); assert.equal(s.arena.holes.length, 0); assert.ok(!s.f[0].falling)
})

test('Kéo cờ: ô vốn đang mất lâu hơn thì giữ nguyên; ô cờ bị sập giữa chừng vẫn đáp được', () => {
  const s = duel(-5, 3); const [long] = ringAt(s.arena, 9.5, 5.5, QUAKE.ring); s.arena.holes = [{ tile: long!, left: 9 }]
  step(s, [press(3), IDLE]); run(s, 0.4); s.arena.holes.push({ tile: 5 * 19 + 9, left: 9 }); while (s.f[0].act) step(s, [IDLE, IDLE])
  assert.ok(s.arena.holes.find(h => h.tile === long)!.left > 7); assert.equal(s.arena.holes.length, 16); run(s, 1.5); assert.ok(!s.f[0].falling)
})

test('Kéo cờ: cứu được lúc đang văng, và được tính khi báo chắc chắn rơi; hết choáng mới bấm được', () => {
  const s = duel(-3, 6); Object.assign(s.f[0], { x: 18, kx: 9, launched: true, cds: [9, 9, 9, 0] })
  assert.ok(falls(s, 0)); assert.ok(!falls(s, 0, press(3))); assert.equal(willFall(s, 0), false)
  s.flags = []; assert.equal(willFall(s, 0), true)
  const dazed = duel(-3, 3); Object.assign(dazed.f[0], { launched: true, stun: 1, kx: 0.1, y: 1 }); step(dazed, [press(3), IDLE]); assert.equal(dazed.f[0].act, null)
})

test('Kéo cờ: hai Prince kéo cùng lúc thì đi xuyên nhau, đổi chỗ hai người thì kết quả y như soi gương', () => {
  const s = duel(2, 6, 'prince'); s.f[0].x = 6.5; s.f[1].x = 12.5; s.flags = [{ owner: 0, x: 10.5, z: 5.5, left: 9 }, { owner: 1, x: 8.5, z: 5.5, left: 9 }]
  step(s, [press(3), press(3)]); const e = run(s, 1.5)
  assert.equal(e.filter(v => v.type === 'hit').length, 0); near(s.f[0].x - 9.5, 9.5 - s.f[1].x, 1e-9)
  for (const [x, z] of [[10.5, 5.5], [8.5, 5.5]] as const) assert.ok(tileAt(s.arena, x, z)); assert.ok(!s.f[0].falling && !s.f[1].falling)
})

test('sàn đang bị vòng ô cắt rời thì biến cố vẫn chọn được, không treo', () => {
  for (let seed = 0; seed < 40; seed++) for (const last of ['wind', 'storm', 'quake', 'wall'] as const) {
    const s = createMatch('duel', ['prince', 'bong'], seed), a = s.arena
    a.last = last; a.holes = ringAt(a, 9.5, 5.5, QUAKE.ring).map(tile => ({ tile, left: 4 })); a.next = 0
    runArena(a, 'duel', 10, DT); assert.ok(a.on.length <= 1); for (const h of a.on) if (h.kind === 'quake' || h.kind === 'wall') assert.ok(h.tiles.length)
  }
})

test('máy cầm Prince dùng đủ bốn chiêu, kéo trúng người, và hiếm khi tự rơi vào vòng mình dậm', () => {
  const casts = [0, 0, 0, 0]; let caught = 0, dropped = 0
  for (let g = 0; g < 20; g++) {
    const random = rng(g + 1), s = createMatch('duel', ['prince', 'loxo'], g + 1), a = createBot(0, random), b = createBot(1, random); let slammed = -9, hurt = -9
    while (s.winner === null && s.t < 60) {
      step(s, [a(s), b(s)])
      for (const e of s.events) {
        if (e.type === 'cast' && e.who === 0) casts[e.slot]!++
        if (e.type === 'strike' && e.who === 0 && e.slot === 3) slammed = s.t
        if (e.type === 'hit' && e.by === 0 && e.slot === 3) caught++
        if (e.type === 'hit' && e.who === 0) hurt = s.t
        if (e.type === 'fall' && e.who === 0 && s.t - slammed < QUAKE.time && s.t - hurt > 1.5) dropped++
      }
    }
  }
  assert.ok(casts.every((n, slot) => n > (slot === 3 ? 4 : 10)), `${casts}`); assert.ok(caught > 0); assert.ok(dropped <= 1, `tự rơi ${dropped}`)
})

test('Deathmatch có Prince chạy trọn trận, hai lần cùng seed thì y hệt', () => {
  const play = () => {
    const random = rng(7), s = createMatch('deathmatch', ['prince', 'bong', 'muc', 'prince'], 7), m = createDeathmatch(4), bots = s.f.map((_, i) => createBot(i, random))
    while (s.t < 60) { step(s, bots.map(b => b(s))); advance(m, s) }
    return JSON.stringify([s, m])
  }
  const one = play(); assert.equal(one, play())
})
