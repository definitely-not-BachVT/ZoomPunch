import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHARACTERS, COLS, HASTE, type CharId, type Slot, STUN } from './data.ts'
import { rng } from './arena.ts'
import { createBot } from './bot.ts'
import { bounceTime, createState, DT, falls, IDLE, isChanneling, landIn, paceOf, step, willFall, type Input, type SimEvent, type State } from './sim.ts'

const IDS: CharId[] = ['bong', 'loxo', 'ta', 'muc', 'prince']
/** Các chiêu tự đánh người: bỏ chiêu tự tăng tốc và chiêu cường hóa đánh thường. */
const attacks = (id: CharId): Slot[] => ([0, 1, 2, 3] as const).filter(slot => CHARACTERS[id].skills[slot].power > 0 && CHARACTERS[id].skills[slot].kind !== 'empower')
const press = (slot: Slot, mx = 0, mz = 0): Input => ({ mx, mz, press: slot })
const near = (a: number, b: number, eps: number, msg?: string) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} khác ${b}`)
function run(s: State, seconds: number, a: Input = IDLE, b: Input = IDLE): SimEvent[] {
  const all: SimEvent[] = []
  for (let n = Math.round(seconds / DT); n > 0; n--) { step(s, [a, b]); all.push(...s.events) }
  return all
}
/** Đặt hai người cạnh nhau, Ult sẵn sàng. */
function duel(a: CharId, b: CharId, gap = 1): State {
  const s = createState(a, b)
  s.f[0].x = 6.5; s.f[1].x = 6.5 + gap
  s.f[0].cds = [0, 0, 0, 0]; s.f[1].cds = [0, 0, 0, 0]
  return s
}

test('nảy mãi đúng nhịp T = √(8h/g) + thời gian lún, và đúng độ cao h', () => {
  for (const id of IDS) {
    const s = createState(id, id)
    let top = 0, lands = 0
    for (let n = 0; n < 1200; n++) { step(s, [IDLE, IDLE]); top = Math.max(top, s.f[0].y); lands += s.events.filter(e => e.type === 'land' && e.who === 0).length }
    near(lands, 20 / bounceTime(id), 1, id)
    near(top, CHARACTERS[id].h, 0.01, id)
  }
})

test('quãng văng khớp công thức D ≈ v [t + T(1 − μ)/μ]', () => {
  for (const [id, expected] of [['bong', 7.07], ['loxo', 6.4], ['ta', 3.00], ['muc', 5.14], ['prince', 4.0]] as const) {
    const s = createState(id, id), f = s.f[0], c = CHARACTERS[id]
    f.x = 1.5; f.z = 0.5; f.y = c.h; f.vy = 0 // trúng ở đỉnh cú nảy, hàng 0 toàn ô thường
    f.kx = 7 / c.m; f.launched = true
    run(s, 15)
    near(f.x - 1.5, expected, 0.06, id)
  }
})

test('đang lún: quãng văng tạm dừng, vẫn tự đi được, trúng kỹ năng thì bật lên ngay', () => {
  const s = createState('ta', 'loxo')
  s.f[0].rest = 0.1; s.f[0].kx = 1
  run(s, 3 * DT); assert.equal(s.f[0].x, 6.5); assert.equal(s.f[0].y, 0)
  run(s, 1 * DT, { mx: 0, mz: 1, press: null }); assert.ok(s.f[0].z > 5.5); assert.equal(s.f[0].x, 6.5)
  const d = duel('ta', 'loxo')
  d.f[1].fx = -1
  step(d, [IDLE, press(1)])
  for (let n = 0; n < 30 && !d.events.some(e => e.type === 'hit'); n++) { d.f[0].rest = 0.1; d.f[0].y = 0; step(d, [IDLE, IDLE]) }
  assert.ok(d.f[0].launched); assert.equal(d.f[0].rest, 0)
})

const JUMP: Input = { mx: 0, mz: 0, press: null, jump: true }
/** Chạy tới sát cú đáp kế tiếp, còn cách chừng này giây. */
function toLanding(s: State, before: number): void {
  run(s, 0.25)
  while (s.f[0].rest > 0 || s.f[0].vy > 0 || landIn(s.f[0]) > before) step(s, [IDLE, IDLE])
}

test('nhún đúng nhịp: sớm hay trễ dưới 0,1 giây thì nảy cao hơn 30%, đi nhanh hơn 20%, chỉ một cú', () => {
  for (const id of IDS) for (const late of [false, true]) {
    const s = createState(id, id), c = CHARACTERS[id], f = s.f[0]
    toLanding(s, 0.07)
    if (late) { while (f.since > 0.05) step(s, [IDLE, IDLE]); run(s, 0.07) }
    step(s, [JUMP, IDLE])
    while (!f.boost && f.since > 0.05) step(s, [IDLE, IDLE])
    assert.ok(f.boost, `${id} trễ: ${late}`)
    const { x } = f
    run(s, 6 * DT, { mx: 1, mz: 0, press: null }); near(f.x - x, c.speed * 1.2 * 6 * DT, 0.001, id)
    let top = 0
    while (f.boost) { step(s, [IDLE, IDLE]); top = Math.max(top, f.y) }
    near(top, c.h * 1.3, 0.02, id)
  }
})

test('chiêu bấm trong cú nảy đúng nhịp đẩy mạnh hơn theo bậc chuỗi nhịp, kể cả khi trúng sau cú nảy đó', () => {
  const speed = (a: CharId, slot: Slot, streak: number) => {
    const s = duel(a, 'loxo')
    s.f[0].boost = streak > 0
    s.f[0].streak = streak
    s.f[1].fx = -1
    step(s, [press(slot), IDLE])
    s.f[0].boost = false
    for (let n = 0; n < 400; n++) {
      const e = s.events.find(e => e.type === 'hit')
      if (e?.type === 'hit') { assert.equal(e.timed, streak); return e.speed }
      s.f[1].x = s.f[0].x + 0.7; s.f[1].z = s.f[0].z; s.f[1].y = s.f[0].y // giữ đối thủ sát bên
      step(s, [IDLE, IDLE])
    }
    throw Error(`${a} ${slot} không trúng`)
  }
  for (const id of IDS) for (const slot of attacks(id)) for (const [streak, power] of [[1, 1.25], [2, 1.4], [3, 1.55]] as const) near(speed(id, slot, streak) / speed(id, slot, 0), power, 1e-6, `${id} ${slot} ${streak}`)
})

test('nhún lệch nhịp thì mất lượt, bấm lại ngay cũng không được; gõ liên tục cũng vậy', () => {
  const s = createState('bong', 'ta')
  toLanding(s, 0.2); step(s, [JUMP, IDLE]); run(s, 0.15)
  assert.ok(!run(s, 0.1, JUMP).some(e => e.type === 'timed'))
  for (const id of IDS) {
    const m = createState(id, id)
    assert.equal(run(m, 5, JUMP).filter(e => e.type === 'timed').length, 0, id)
  }
})

test('di chuyển theo tốc độ riêng, dừng ngay khi nhả phím', () => {
  for (const id of IDS) {
    const s = createState(id, id)
    run(s, 1, { mx: 1, mz: 0, press: null }); near(s.f[0].x - 6.5, CHARACTERS[id].speed, 0.01, id)
    const { x } = s.f[0]; run(s, 1); assert.equal(s.f[0].x, x)
  }
})

test('tự đi ra ngoài sàn thì rơi và thua', () => {
  const s = createState('bong', 'ta')
  run(s, 6, { mx: -1, mz: 0, press: null })
  assert.equal(s.winner, 1)
})

test('WASD ra đúng 8 hướng; phím ngược nhau và nhả phím thì giữ hướng cũ', () => {
  const s = createState('bong', 'ta'), f = s.f[0], h = Math.SQRT1_2
  const go = (mx: number, mz: number, seconds = 0.1) => { run(s, seconds, { mx, mz, press: null }); return [f.fx, f.fz] as const }
  for (const [mx, mz] of [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const) {
    const [x, z] = go(mx, mz), k = mx && mz ? h : 1
    near(x, mx * k, 1e-9); near(z, mz * k, 1e-9)
    assert.deepEqual(go(0, 0), [x, z])
  }
})

test('nhả hai phím chéo lệch nhau một chút vẫn giữ hướng chéo; giữ tiếp thì đổi', () => {
  const s = createState('bong', 'ta'), f = s.f[0]
  run(s, 0.1, { mx: 1, mz: -1, press: null }); run(s, 0.05, { mx: 1, mz: 0, press: null }); run(s, 0.3)
  assert.ok(f.fx > 0 && f.fz < 0)
  run(s, 0.1, { mx: 1, mz: 0, press: null }); assert.deepEqual([f.fx, f.fz], [1, 0])
})

test('chiêu bay đúng hướng đang nhìn, không tự chỉnh vào đối thủ; xoay được lúc diễn, khóa 0,1 giây trước khi ra đòn', () => {
  const s = duel('ta', 'bong', 1.4)
  s.f[1].z = 5.6
  step(s, [press(1, 1, 0), IDLE])
  assert.deepEqual([s.f[0].act!.dx, s.f[0].act!.dz], [1, 0])
  const up = { mx: 0, mz: -1, press: null }
  run(s, 0.1, up); assert.deepEqual([s.f[0].act!.dx, s.f[0].act!.dz], [0, -1])
  run(s, 0.1); run(s, 0.05, { mx: 1, mz: 0, press: null })
  assert.deepEqual([s.f[0].act!.dx, s.f[0].act!.dz], [0, -1]); assert.equal(s.f[0].act!.phase, 'windup')
})

test('một lần gõ một đòn; gõ liên tục không đánh nhanh hơn nhịp', () => {
  for (const id of IDS) {
    const s = duel(id, 'ta')
    step(s, [press(0), IDLE]); assert.equal(s.events.filter(e => e.type === 'cast').length, 1)
    assert.equal(run(s, 5).filter(e => e.type === 'cast').length, 0)
    const spam = run(duel(id, 'ta', 8), 10, press(0)).filter(e => e.type === 'cast' && e.who === 0).length
    assert.ok(spam <= Math.ceil(10 / CHARACTERS[id].skills[0].cd), `${id}: ${spam}`)
  }
})

test('đánh thường: đẩy nhẹ, không mất điều khiển, làm chậm 30% trong 0,5 giây', () => {
  const s = duel('ta', 'bong')
  step(s, [press(0), IDLE])
  const hits = run(s, 0.45).filter(e => e.type === 'hit')
  assert.equal(hits.length, 1); assert.equal(s.f[1].launched, false); assert.ok(s.f[1].kx > 0); assert.ok(s.f[1].slow > 0)
  const { z } = s.f[1]
  run(s, 6 * DT, IDLE, { mx: 0, mz: 1, press: null }); near(s.f[1].z - z, CHARACTERS.bong.speed * 0.7 * 6 * DT, 1e-6)
  run(s, 0.5); assert.equal(s.f[1].slow, 0)
})

test('không xét độ cao: đứng trong vùng là trúng, dù đang ở cao hay thấp', () => {
  for (const id of IDS) for (const slot of attacks(id)) {
    if (id === 'ta' && slot === 3) continue // sóng có luật riêng
    const s = duel(id, 'bong', 0.7)
    step(s, [press(slot), IDLE])
    let hit = false
    for (let n = 0; n < 240 && !hit; n++) { s.f[1].x = s.f[0].x + 0.7; s.f[1].z = s.f[0].z; s.f[1].y = 5; s.f[1].vy = 0; step(s, [IDLE, IDLE]); hit = s.events.some(e => e.type === 'hit') }
    assert.ok(hit, `${id} ${slot}`)
  }
})

test('combo: kỹ năng trúng khi còn đang văng mạnh thêm 20% mỗi đòn, tối đa 2 lần; hết văng thì tính lại', () => {
  const s = duel('loxo', 'loxo')
  const punch = () => {
    s.f[0].cds = [0, 0, 0, 0]; s.f[0].act = null; s.f[0].fx = 1; s.f[0].fz = 0
    step(s, [press(1), IDLE])
    for (;;) {
      s.f[0].x = 6; s.f[1].x = 7; s.f[1].z = s.f[0].z
      step(s, [IDLE, IDLE])
      const e = s.events.find(e => e.type === 'hit')
      if (e?.type === 'hit') return [e.combo, e.speed] as const
    }
  }
  s.f[1].launched = false
  const got = [1, 2, 3, 4].map(() => { const g = punch(); s.f[1].kx = 9; return g }) // giữ cho còn văng
  got.forEach(([n, k], i) => { assert.equal(n, i + 1); near(k / got[0]![1], [1, 1.2, 1.4, 1.4][i]!, 0.05) })
  s.f[1].kx = 0; s.f[1].kz = 0; run(s, 2); assert.equal(s.f[1].launched, false)
  assert.equal(punch()[0], 1)
})

const STORM = CHARACTERS.bong.skills[3].power
const HOLD: Input = { ...IDLE, hold: true }
/** Bông bắt đầu vận Mắt Bão, vẫn giữ phím, đối thủ ở sát. */
function storm(foe: CharId, channelled = 2.2): State {
  const s = duel('bong', foe)
  step(s, [press(3), IDLE])
  run(s, 0.8 + channelled, HOLD); assert.ok(isChanneling(s.f[0]))
  s.f[1].x = s.f[0].x + 1; s.f[1].z = s.f[0].z
  return s
}

test('đánh thường không ngắt Mắt Bão', () => {
  const s = storm('ta')
  s.f[1].fx = -1; s.f[0].y = 0.3; s.f[0].vy = 0; s.f[1].y = 0; s.f[1].vy = 0.1
  const e = [press(0)].flatMap(p => { step(s, [HOLD, p]); return s.events }).concat(run(s, 0.5, HOLD))
  assert.ok(e.some(v => v.type === 'cast')); assert.ok(!e.some(v => v.type === 'forced')); assert.ok(isChanneling(s.f[0]))
})

test('Mắt Bão: sau 2 giây đầu, kỹ năng đẩy ép bung ngay một lần, rồi Bông mới văng', () => {
  const s = storm('loxo', 2.5)
  s.f[1].fx = -1
  step(s, [HOLD, press(1)]); const e = [...s.events, ...run(s, 3, HOLD)]
  assert.equal(e.filter(v => v.type === 'forced').length, 1)
  assert.equal(e.filter(v => v.type === 'strike' && v.who === 0 && v.slot === 3).length, 1)
  const blast = e.find(v => v.type === 'hit' && v.who === 1)
  assert.ok(blast?.type === 'hit'); assert.ok(blast.speed > STORM * 0.45 && blast.speed < STORM * 0.72, `${blast.speed}`)
  assert.ok(e.some(v => v.type === 'hit' && v.who === 0))
})

test('Mắt Bão: 2 giây đầu không bị đẩy; lúc hít hơi thì vẫn bị đẩy', () => {
  const s = duel('bong', 'loxo')
  s.f[1].fx = -1
  step(s, [press(3), press(1)])
  assert.ok(run(s, 0.6, HOLD).some(e => e.type === 'hit' && e.who === 0))
  const c = storm('loxo', 0.5)
  c.f[1].fx = -1
  step(c, [HOLD, press(1)]); const e = [...c.events, ...run(c, 0.5, HOLD)]
  assert.ok(e.some(v => v.type === 'resist' && v.who === 0)); assert.ok(!e.some(v => v.type === 'forced')); assert.ok(isChanneling(c.f[0]))
})

/** Vận chừng này giây rồi thả, đối thủ đứng cách chừng này ô. */
function burst(seconds: number, gap: number): number {
  const s = duel('bong', 'loxo')
  step(s, [press(3), IDLE])
  for (let t = 0; t < 8; t += DT) {
    s.f[1].x = s.f[0].x + gap; s.f[1].z = s.f[0].z
    step(s, [t < 0.8 + seconds ? HOLD : IDLE, IDLE])
    const e = s.events.find(e => e.type === 'hit')
    if (e?.type === 'hit') return e.speed
  }
  return 0
}

test('Mắt Bão: thả ra là bung; vận càng lâu và đứng càng gần thì càng mạnh; quá 5 giây tự bung', () => {
  assert.ok(burst(0, 0.5) > STORM * 0.15 && burst(0, 0.5) < burst(2, 0.5)); assert.ok(burst(2, 0.5) < burst(4, 0.5))
  assert.ok(burst(4, 3.5) < burst(4, 2) && burst(4, 2) < burst(4, 0.5))
  near(burst(9, 0.01), STORM, STORM * 0.02); near(burst(9, 3.99), STORM * 0.3, STORM * 0.02)
  const s = duel('bong', 'ta', 8)
  step(s, [press(3), IDLE]); run(s, 0.8 + 5.2, HOLD); assert.equal(s.f[0].act, null)
})

test('Mắt Bão: càng gần tâm hút càng mạnh, ngoài 4 ô thì không hút; Bông đi chậm còn 70%', () => {
  const pulled = (gap: number) => {
    const s = storm('loxo', 0.2)
    s.f[1].x = s.f[0].x + gap
    const { x } = s.f[1]; step(s, [HOLD, IDLE]); return x - s.f[1].x
  }
  assert.ok(pulled(1) > pulled(2) && pulled(2) > pulled(3.8)); near(pulled(4), 1.5 * DT, 0.002); assert.equal(pulled(4.2), 0)
  const s = storm('ta', 0.2), { z } = s.f[0]
  run(s, 0.2, { ...HOLD, mz: 1 }); near(s.f[0].z - z, CHARACTERS.bong.speed * 0.7 * 0.2, 0.01)
})

test('Đại bác không khí: trúng tới 5 ô, Bông giật lùi nửa ô', () => {
  const s = duel('bong', 'ta', 4.8), { x } = s.f[0]
  step(s, [press(1), IDLE])
  assert.ok(run(s, 0.8).some(e => e.type === 'hit' && e.who === 1)); near(x - s.f[0].x, 0.5, 0.05)
})

test('Không thể ngăn cản thì vận tiếp và không bị đẩy', () => {
  const s = storm('loxo')
  s.f[0].unstoppable = 5; s.f[1].fx = -1
  step(s, [HOLD, press(1)]); const e = run(s, 0.4, HOLD)
  assert.ok(e.some(v => v.type === 'resist')); assert.ok(isChanneling(s.f[0])); assert.equal(s.f[0].kx, 0)
})

test('đang gồng Ult mà bị đẩy thì không mất Ult, không tung sớm', () => {
  const s = duel('ta', 'loxo')
  s.f[1].fx = -1
  step(s, [press(3), press(1)])
  const e = run(s, 0.35, HOLD); assert.ok(e.some(v => v.type === 'hit' && v.who === 0)); assert.equal(s.slams.length, 0)
  run(s, 0.1, HOLD); assert.ok(isChanneling(s.f[0]))
})

test('đang choáng thì không bắt đầu chiêu mới, hết choáng thì được dù còn văng', () => {
  const s = createState('bong', 'loxo')
  s.f[0].launched = true; s.f[0].stun = 0.35; s.f[0].kx = 5
  assert.ok(!run(s, 0.3, press(1)).some(e => e.type === 'cast' && e.who === 0))
  assert.ok(run(s, 0.1, press(1)).some(e => e.type === 'cast' && e.who === 0)); assert.ok(s.f[0].launched)
})

test('hai người cùng tung chiêu trong một bước: kết quả đối xứng', () => {
  for (const slot of [0, 1, 2, 3] as const) for (const id of IDS) {
    const s = duel(id, id)
    s.f[0].x = 9; s.f[1].x = 10; s.f[1].fx = -1
    s.f[0].z = 5; s.f[1].z = 6 // lệch hàng, vừa đi vừa ra chiêu
    step(s, [press(slot, 1, 1), press(slot, -1, -1)])
    for (let n = 0; n < 240; n++) step(s, [IDLE, IDLE])
    near(s.f[0].x - 9.5, 9.5 - s.f[1].x, 1e-6, `${id} ${slot}`); near(s.f[0].z - 5.5, 5.5 - s.f[1].z, 1e-6)
    assert.ok(s.winner === null || s.winner === 'draw')
  }
})

/** Tạ xoay búa chừng này giây, đối thủ bị giữ cách x ô dọc, z ô ngang cho tới lúc búa chạm sàn. */
function slam(seconds: number, x: number, z = 0, y?: number): { speed: number; at: number } {
  const s = duel('ta', 'loxo')
  step(s, [press(3), IDLE])
  for (let t = 0; t < 6; t += DT) {
    Object.assign(s.f[1], { x: s.f[0].x + x, z: s.f[0].z + z, kx: 0, kz: 0 }, y === undefined ? {} : { y, vy: 0 })
    step(s, [t < 0.4 + seconds ? HOLD : IDLE, IDLE])
    const e = s.events.find(e => e.type === 'hit' && e.slot === 3)
    if (e?.type === 'hit') return { speed: e.speed, at: s.t }
    if (s.events.some(e => e.type === 'strike' && e.slot === 3)) return { speed: 0, at: s.t }
  }
  assert.fail('búa không bổ')
}

test('Búa Xoay: thả ra thì bổ sau 0,5 giây; quá 3 giây tự bổ', () => {
  near(slam(1, 3).at, 0.4 + 1 + 0.5, 3 * DT); near(slam(9, 3).at, 0.4 + 3 + 0.5, 3 * DT)
})

test('Búa Xoay: xoay càng lâu thì đẩy càng mạnh, dải càng dài (4 tới 9 ô)', () => {
  near(slam(0, 3).speed, 5, 0.1); near(slam(1.5, 3).speed, 6.25, 0.1); near(slam(9, 3).speed, 7.5, 0.01)
  assert.ok(slam(0, 3.9).speed > 0); assert.equal(slam(0, 4.3).speed, 0)
  assert.ok(slam(9, 8.9).speed > 0); assert.equal(slam(9, 9.1).speed, 0)
})

test('Búa Xoay: bước ngang khỏi dải hoặc đứng sau lưng thì né được, nhảy cao thì không', () => {
  assert.equal(slam(1, 3, 1.6).speed, 0); assert.equal(slam(1, -1).speed, 0)
  assert.ok(slam(1, 3, 1.4).speed > 0); assert.ok(slam(1, 3, 0, 2).speed > 0)
})

test('Búa Xoay: thả rồi thì hướng đã khóa, Tạ quay đi búa vẫn bổ chỗ cũ', () => {
  const s = duel('ta', 'loxo', 3)
  step(s, [press(3), IDLE]); run(s, 0.6, HOLD); step(s, [IDLE, IDLE])
  assert.equal(s.slams.length, 1)
  const e = run(s, 0.6, { ...IDLE, mx: -1 }); assert.ok(e.some(v => v.type === 'hit' && v.who === 1 && v.slot === 3)); assert.ok(s.f[1].kx > 0)
})

test('Búa Xoay: lúc xoay chỉ gạt nhẹ và làm chậm người đứng sát; Tạ nặng hơn, đi chậm còn 70%', () => {
  const s = duel('ta', 'bong', 1)
  step(s, [press(3), IDLE]); const e = run(s, 1, HOLD)
  assert.ok(e.some(v => v.type === 'hit' && v.who === 1)); assert.ok(e.every(v => v.type !== 'hit' || v.slot === 0))
  assert.ok(!s.f[1].launched && s.f[1].x > 7.5); assert.ok(s.f[0].heavy > 0)
  const far = duel('ta', 'bong', 3)
  step(far, [press(3), IDLE]); assert.ok(!run(far, 1, HOLD).some(v => v.type === 'hit'))
  const { z } = far.f[0]; run(far, 0.2, { ...HOLD, mz: 1 }); near(far.f[0].z - z, CHARACTERS.ta.speed * 0.7 * 0.2, 0.01)
  run(far, 0.1); assert.equal(far.f[0].heavy, 0)
})

test('Búa Xoay: trúng kỹ năng thì phải bổ ngay với lực đang có, đánh thường thì không', () => {
  for (const slot of [0, 1] as const) {
    const s = duel('ta', 'loxo', 1)
    step(s, [press(3), IDLE]); run(s, 1, HOLD)
    Object.assign(s.f[1], { x: s.f[0].x + 1, z: s.f[0].z, y: s.f[0].y, fx: -1, fz: 0 })
    step(s, [HOLD, press(slot)]); const e = [...s.events, ...run(s, 0.8, HOLD)]
    assert.ok(e.some(v => v.type === 'hit' && v.who === 0))
    assert.equal(e.filter(v => v.type === 'forced').length, slot); assert.equal(e.filter(v => v.type === 'strike' && v.slot === 3).length, slot)
    assert.equal(isChanneling(s.f[0]), slot === 0)
  }
})

test('Sumo: tóm người trước mặt quăng qua đầu ra sau lưng, theo mọi hướng', () => {
  for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [Math.SQRT1_2, -Math.SQRT1_2]] as const) for (const to of IDS) {
    const s = createState('ta', to)
    Object.assign(s.f[0], { x: 8.5, z: 4.5, fx: x, fz: z, cds: [0, 0, 0, 0] })
    Object.assign(s.f[1], { x: 8.5 + x, z: 4.5 + z })
    step(s, [press(2), IDLE])
    for (let n = 0; n < 300 && (n < 30 || s.f[1].launched); n++) step(s, [IDLE, IDLE])
    assert.ok(!s.f[1].falling, 'giữa sàn thì trụ lại')
    const behind = -((s.f[1].x - s.f[0].x) * x + (s.f[1].z - s.f[0].z) * z)
    assert.ok(behind > 0.5, `${to} ${x},${z}: sau lưng ${behind.toFixed(2)} ô`)
  }
})

test('Sumo: chỉ quăng một người gần nhất; người đứng sau lưng hoặc ngoài tầm thì không sao', () => {
  assert.deepEqual(victims(crowd('ta', [1.3, 0], [0.9, 0.2], [-1, 0]), 2, 1), [2])
  assert.deepEqual(victims(crowd('ta', [-1, 0], [1.8, 0]), 2, 1), [])
})

test('Sumo: Tạ đứng sát mép, quay lưng ra ngoài thì quăng được đối thủ rơi', () => {
  for (const to of IDS) {
    const s = duel('ta', to)
    s.f[0].x = 0.7; s.f[1].x = 1.7
    step(s, [press(2), IDLE]); run(s, 4)
    assert.equal(s.winner, 0, to)
  }
})

test('máy cầm Tạ: xoay búa rồi thả trúng nhiều hơn trượt; máy khác biết bước ngang né', () => {
  const rate = (dodge: boolean) => {
    let hit = 0, all = 0
    for (let g = 0; g < 40; g++) {
      const random = rng(g + 1), s = createState('ta', 'loxo'), a = createBot(0, random), b = createBot(1, random)
      s.f[0].cds = [99, 99, 99, 0]
      while (s.winner === null && s.t < 20) {
        const foe = b(s); s.f[1].cds.fill(9)
        step(s, [a(s), dodge ? foe : IDLE])
        if (s.events.some(e => e.type === 'strike' && e.slot === 3)) { all++; if (s.events.some(e => e.type === 'hit' && e.slot === 3)) hit++; break }
      }
    }
    assert.ok(all >= 38, `chỉ bổ ${all}/40`)
    return hit / all
  }
  const still = rate(false), moving = rate(true)
  assert.ok(still > 0.9, `đứng yên trúng ${still}`); assert.ok(moving < still - 0.1 && moving > 0.3, `biết né trúng ${moving}`)
})

test('dự đoán knock out khớp với kết quả thật', () => {
  let count = 0
  for (const id of IDS) for (let v = 1; v <= 14; v++) {
    const s = createState('loxo', id)
    s.f[1].x = 9.5; s.f[1].kx = v; s.f[1].launched = true; s.f[0].x = 1.5
    const predicted = willFall(s, 1)
    assert.ok(!predicted || falls(s, 1)) // chắc chắn rơi thì đứng yên cũng rơi
    while (s.f[1].launched && !s.f[1].falling) step(s, [IDLE, { mx: -1, mz: 0, press: null }])
    if (predicted) assert.ok(s.f[1].falling, `${id} ${v}`)
    count += Number(predicted)
  }
  assert.ok(count > 0 && count < 14 * IDS.length)
})

test('choáng đúng giờ: 0,35 giây với kỹ năng, 0,6 giây với Ult; trúng lại thì tính lại từ đầu', () => {
  for (const [slot, time] of [[1, STUN.skill], [3, STUN.ult]] as const) {
    const s = duel('loxo', 'bong')
    step(s, [press(slot), IDLE])
    for (let n = 0; n < 120 && !s.f[1].stun; n++) step(s, [IDLE, IDLE])
    near(s.f[1].stun, time, 1e-6)
    let t = 0
    for (; s.f[1].stun; t += DT) step(s, [IDLE, IDLE])
    near(t, time, DT * 1.5)
  }
})

test('tự cứu: đòn vừa thì lái ngược là trụ lại, đòn mạnh vẫn rơi, lướt vào thì cứu được nhiều hơn', () => {
  const fate = (kx: number, input: Input) => {
    const s = createState('loxo', 'bong')
    Object.assign(s.f[1], { x: 13.5, kx, launched: true, stun: STUN.skill }); s.f[0].x = 1.5
    return falls(s, 1, input) ? 'rơi' : 'trụ'
  }
  const back: Input = { mx: -1, mz: 0, press: null }
  const first = (input: Input) => { for (let v = 1; v < 40; v += 0.25) if (fate(v, input) === 'rơi') return v; return 40 }
  assert.ok(first(IDLE) < first(back), 'lái ngược có ích')
  assert.ok(first(back) < first({ ...back, press: 2 }), 'lướt có ích')
  assert.equal(fate(20, { ...back, press: 2 }), 'rơi')
})

/** Người vừa trúng thẳng chiêu này, giữa cú nảy, cách mép phải chừng này ô. */
function struck(by: CharId, slot: Slot, to: CharId, gap: number): State {
  const s = createState('loxo', to), c = CHARACTERS[to], skill = CHARACTERS[by].skills[slot]
  const v = skill.power / c.m, a = (skill.angle * Math.PI) / 180
  Object.assign(s.f[1], { x: COLS - gap, y: c.h / 2, vy: v * Math.sin(a), kx: v * Math.cos(a), launched: true, stun: slot === 3 ? STUN.ult : STUN.skill, cds: [0, 0, 0, 99] })
  s.f[0].x = 1; s.f[0].z = 1
  return s
}

test('trúng thẳng Ult: ở giữa sàn thì còn cứu được, sát mép thì chắc chắn rơi', () => {
  for (const by of IDS) if (attacks(by).includes(3)) for (const to of IDS) {
    assert.ok(!willFall(struck(by, 3, to, COLS / 2), 1), `${by} → ${to} giữa sàn`)
    assert.ok(willFall(struck(by, 3, to, 1.5), 1), `${by} → ${to} sát mép`)
  }
})

test('chiêu cơ bản vẫn đẩy được người lái ngược', () => {
  for (const by of IDS) for (const slot of attacks(by)) if (slot === 1 || slot === 2) for (const to of IDS) {
    const s = struck(by, slot, to, COLS - 4)
    let far = 4
    for (let n = 0; n < 400 && s.f[1].launched; n++) { step(s, [IDLE, { mx: -1, mz: 0, press: null }]); far = Math.max(far, s.f[1].x) }
    assert.ok(far - 4 > ({ ta: 0.4, prince: 0.5 }[to as string] ?? 0.6), `${by} ${slot} → ${to}: ${(far - 4).toFixed(2)} ô`)
  }
})

// ---------- nhiều người
/** Người 0 đứng ở (8,5; 4,5) nhìn sang phải; những người khác đứng cách đó [x, z] ô. */
function crowd(char: CharId, ...at: [number, number][]): State {
  const s = createState(char, 'loxo', ...at.slice(1).map((): CharId => 'loxo'))
  Object.assign(s.f[0], { x: 8.5, z: 4.5, fx: 1, fz: 0, cds: [0, 0, 0, 0] })
  at.forEach(([x, z], n) => Object.assign(s.f[n + 1]!, { x: 8.5 + x, z: 4.5 + z }))
  return s
}
const idle = (s: State) => s.f.map(() => IDLE)
/** Ai trúng đòn, theo thứ tự số người, sau chừng này giây. */
function victims(s: State, slot: Slot, seconds: number): number[] {
  const got: number[] = []
  for (let n = 0; n < seconds / DT; n++) {
    step(s, [n === 0 ? press(slot) : IDLE, ...idle(s).slice(1)])
    for (const e of s.events) if (e.type === 'hit') { assert.equal(e.by, 0); got.push(e.who) }
  }
  return got.sort()
}

test('nhiều người: một chiêu trúng mọi người trong vùng, mỗi người một lần', () => {
  assert.deepEqual(victims(crowd('bong', [2, 0], [4, 0.5], [2, 3]), 1, 1), [1, 2]) // đại bác xuyên qua, bỏ người đứng ngoài
  assert.deepEqual(victims(crowd('bong', [1.5, 0.3], [3, -0.3], [-2, 0]), 2, 1), [1, 2]) // lướt qua hai người
  assert.deepEqual(victims(crowd('loxo', [1, 0], [2, 0], [-3.5, 0]), 3, 1.2), [1, 2]) // siêu nảy giáng xuống người gần nhất, lan sang người cạnh
  assert.deepEqual(victims(crowd('ta', [2, 0], [3.5, 1], [3, -3]), 3, 1.6), [1, 2]) // búa bổ trúng cả hai người trong dải
})

test('nhiều người: chỉ còn một người trên sàn mới thắng, rơi hết cùng lúc thì hòa', () => {
  const s = createState('bong', 'loxo', 'ta', 'loxo')
  const drop = (...who: number[]) => { for (const i of who) Object.assign(s.f[i]!, { x: -3, y: 0.01, vy: -1 }); for (let n = 0; n < 5; n++) step(s, idle(s)) }
  drop(1); assert.equal(s.winner, null)
  drop(0, 3); assert.equal(s.winner, 2)
  const d = createState('bong', 'loxo', 'ta')
  for (const f of d.f) Object.assign(f, { x: -3, y: 0.01, vy: -1 })
  for (let n = 0; n < 5; n++) step(d, idle(d))
  assert.equal(d.winner, 'draw')
})

test('nhiều người: bốn máy đấu với nhau tới khi còn một, chạy lại ra đúng kết quả cũ', () => {
  const play = (seed: number) => {
    const s = createState('bong', 'loxo', 'ta', 'bong'), random = rng(seed), bots = s.f.map((_, i) => createBot(i, random))
    while (s.winner === null && s.t < 300) step(s, bots.map(b => b(s)))
    return `${s.winner} ${s.t.toFixed(3)}`
  }
  for (const seed of [1, 2, 3]) { assert.equal(play(seed), play(seed)); assert.ok(!play(seed).startsWith('null')) }
})

test('chuỗi nhịp: đúng thì lên bậc tới 3 và hồi K, L; bỏ một nhịp tụt một bậc; bấm lệch thì mất hết', () => {
  for (const id of IDS) {
    const s = createState(id, id)
    s.f[0].cds[1] = s.f[0].cds[2] = 99
    const ult = s.f[0].cds[3]
    let back = 0
    for (const [streak, refund] of [[1, 0.25], [2, 0.25], [3, 0.5], [3, 0.5]] as const) {
      toLanding(s, 0.04); step(s, [JUMP, IDLE]); run(s, 0.15)
      back += refund
      assert.equal(s.f[0].streak, streak, id)
      near(s.f[0].cds[1], 99 - s.t - back, 0.03, id)
      near(s.f[0].cds[3], Math.max(0, ult - s.t), 0.03, 'Ult không hồi sớm')
    }
    toLanding(s, 0.04); run(s, 0.3); assert.equal(s.f[0].streak, 2, id)
    while (s.f[0].since < 0.15 || s.f[0].vy > 0 || landIn(s.f[0]) > 0.2 || landIn(s.f[0]) < 0.12) step(s, [IDLE, IDLE])
    step(s, [JUMP, IDLE])
    assert.ok(run(s, 0.4).some(e => e.type === 'offbeat'), id)
    assert.equal(s.f[0].streak, 0, id)
  }
})

// ---------- Lò Xo
/** Lò Xo nén chừng này giây, đối thủ bị giữ cách x ô dọc, z ô ngang. Trả về tốc độ văng, hoặc 0 nếu trượt. */
function spring(seconds: number, x: number, z = 0): number {
  const s = duel('loxo', 'loxo')
  step(s, [press(1), IDLE])
  for (let t = 0; t < 4; t += DT) {
    Object.assign(s.f[1], { x: s.f[0].x + x, z: s.f[0].z + z })
    step(s, [t < 0.2 + seconds ? HOLD : IDLE, IDLE])
    const e = s.events.find(e => e.type === 'hit')
    if (e?.type === 'hit') return e.speed
  }
  return 0
}

test('Đấm lò xo: nén lâu thì với xa và mạnh hơn, đầy sau 1 giây; càng gần càng văng xa', () => {
  const { power, early, rim, short, range, half } = CHARACTERS.loxo.skills[1]
  near(spring(0, 0), power * early!(0), 0.25); near(spring(1, 0), power * early!(1), 0.01)
  assert.equal(spring(1, 0), spring(1.8, 0)) // giữ thêm không mạnh hơn
  near(spring(1, range - 0.01) / spring(1, 0), rim!, 0.01)
  assert.ok(spring(1, 1) > spring(1, 2) && spring(1, 2) > spring(1, 3))
  assert.equal(spring(0, short! + 0.3), 0); assert.ok(spring(1, short! + 0.3) > 0)
  assert.equal(spring(1, range + 0.05), 0); assert.equal(spring(1, 1, half! + 0.05), 0)
})

test('Đấm lò xo: vừa nén vừa đi chậm và xoay được, quá 2 giây tự đấm, trúng kỹ năng thì đấm sớm', () => {
  const s = createState('loxo', 'ta'), f = s.f[0]
  f.cds = [0, 0, 0, 0]; s.f[1].x = 15; f.x = 4
  step(s, [press(1), IDLE]); run(s, 0.25, HOLD); assert.ok(isChanneling(f))
  const { z } = f
  run(s, 0.5, { mx: 0, mz: 1, press: null, hold: true })
  near(f.z - z, CHARACTERS.loxo.speed * 0.7 * 0.5, 0.01); assert.deepEqual([f.act!.dx, f.act!.dz], [0, 1])
  assert.equal(run(s, 1.5, HOLD).filter(e => e.type === 'strike' && e.who === 0).length, 1); assert.equal(f.act, null)

  const d = duel('loxo', 'ta')
  step(d, [press(1), press(1)])
  const e = run(d, 0.6, HOLD)
  assert.ok(e.some(v => v.type === 'forced' && v.who === 0)); assert.ok(e.some(v => v.type === 'hit' && v.who === 1))
})

test('Lên dây cót: đi nhanh hơn 60% trong 3 giây, không đánh ai, cộng dồn với lúc nén', () => {
  const s = duel('loxo', 'bong'), f = s.f[0], { speed } = CHARACTERS.loxo
  f.x = 2; s.f[1].x = 15
  step(s, [press(2), IDLE]); assert.ok(!run(s, 0.2).some(e => e.type === 'hit')); assert.ok(f.haste > 0)
  near(paceOf(f), speed * HASTE.speed, 1e-9)
  step(s, [press(1), IDLE]); run(s, 0.3, HOLD); near(paceOf(f), speed * HASTE.speed * 0.7, 1e-9)
  run(s, 3); assert.equal(f.haste, 0); near(paceOf(f), speed, 1e-9)
})
