import { setVolume, sound, unlock } from './audio.ts'
import { hidden, rng } from './arena.ts'
import { createBot } from './bot.ts'
import { CHARACTERS, EVENTS, MODES, WARN, type CharId, type Mode, type Slot } from './data.ts'
import { advance, createDeathmatch, ranking, type Match } from './deathmatch.ts'
import { face, PEOPLE, pointsHtml, rankingHtml, resetScreen, showNews, sign, updateScreen } from './deathmatch-ui.ts'
import { ICONS } from './icons.ts'
import { createLobby } from './lobby.ts'
import { NONE, pack, seenBy, type Keys, type Session } from './net.ts'
import { View, ZOOM } from './render.ts'
import { chargeOf, cooldownOf, createMatch, DT, flagNear, IDLE, inReach, isChanneling, isRallied, skillOf, step, willFall, type Input, type SimEvent, type State } from './sim.ts'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const IDS = Object.keys(CHARACTERS) as CharId[]
/** Bộ phím của một người. moves, skills, jump: mã phím; letters: chữ in trên nút, theo thứ tự chiêu; go, hop: chữ của phím di chuyển và phím nhún. */
type Pad = { moves: Record<string, [number, number]>; skills: Record<string, Slot>; jump: string; letters: string[]; go: string[]; hop: string }
const WASD = { KeyW: [0, -1], KeyA: [-1, 0], KeyS: [0, 1], KeyD: [1, 0] } satisfies Pad['moves']
const SOLO: Pad = { moves: WASD, skills: { KeyJ: 0, KeyK: 1, KeyL: 2, KeyI: 3 }, jump: 'Space', letters: ['J', 'K', 'L', 'I'], go: ['W', 'A', 'S', 'D'], hop: 'Cách' }
const DUO: Pad[] = [
  { moves: WASD, skills: { KeyF: 0, KeyG: 1, KeyH: 2, KeyR: 3 }, jump: 'Space', letters: ['F', 'G', 'H', 'R'], go: ['W', 'A', 'S', 'D'], hop: 'Cách' },
  { moves: { ArrowUp: [0, -1], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowRight: [1, 0] }, skills: SOLO.skills, jump: 'Enter', letters: SOLO.letters, go: ['↑', '←', '↓', '→'], hop: 'Enter' },
]

const icon = (name: string, size: number) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!

// ---------- cài đặt, nhớ giữa các lần chơi
const settings = { zoom: 1, focus: true, events: true, light: false, autoLight: true, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, volume: 0.6, char: 'loxo' as CharId, char2: 'bong' as CharId, match: 'duel' as Mode | 'duo' | 'online' }
try {
  const saved: unknown = JSON.parse(localStorage.getItem('propunch') ?? '{}')
  if (saved && typeof saved === 'object') for (const k of Object.keys(settings) as (keyof typeof settings)[]) {
    const v = (saved as Record<string, unknown>)[k]
    if (typeof v === typeof settings[k]) Object.assign(settings, { [k]: v })
  }
} catch { /* bộ nhớ bị chặn hoặc hỏng: dùng mặc định */ }
settings.zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, settings.zoom))
if (!IDS.includes(settings.char)) settings.char = 'loxo'
if (!IDS.includes(settings.char2)) settings.char2 = 'bong'
if (settings.match !== 'duo' && settings.match !== 'online' && !Object.hasOwn(MODES, settings.match)) settings.match = 'duel'

// Máy mà ngón tay là cách bấm chính thì không có bàn phím chung cho hai người
if (settings.match === 'duo' && matchMedia('(pointer: coarse)').matches) settings.match = 'duel'

/** Trận online đang chơi; null: không phải online. */
let online: Session | null = null
const isDuo = () => !online && settings.match === 'duo'
const pads = () => (isDuo() ? DUO : [SOLO])
/** Người chơi này trên màn hình gọi là gì. */
const called = (i: number) => (isDuo() ? `P${i + 1}` : !i ? 'Bạn' : online ? 'Đối thủ' : 'Máy')

function applySettings(): void {
  view.zoom = mode === 'menu' ? (match ? 0.85 : 1) : settings.zoom
  view.focusOn = settings.focus
  view.reduced = settings.reduced
  view.light = settings.light
  document.body.classList.toggle('reduced', settings.reduced)
  document.body.classList.toggle('far', mode !== 'menu' && settings.zoom < 0.8)
  setVolume(settings.volume)
  $<HTMLInputElement>('set-zoom').value = String(settings.zoom)
  $<HTMLInputElement>('set-focus').checked = settings.focus
  $<HTMLInputElement>('set-events').checked = settings.events
  $<HTMLInputElement>('set-light').checked = settings.light
  $<HTMLInputElement>('set-reduced').checked = settings.reduced
  $<HTMLInputElement>('set-volume').value = String(settings.volume)
  try { localStorage.setItem('propunch', JSON.stringify(settings)) } catch { /* không lưu được thì thôi */ }
}

// ---------- trạng thái
let mode: 'menu' | 'play' | 'over' = 'menu'
let paused = false
let state: State
let before: State
let match: Match | null = null // chỉ có trong Deathmatch
let bots: (ReturnType<typeof createBot> | null)[] // null: người chơi
let clock = 0
let overFor = 0
let flightStart: ({ x: number; z: number } | null)[] = []
let humans = 0 // mấy người đầu danh sách là người chơi
/** Phím từng người đang bấm. hold: các chiêu đang giữ phím hoặc nút. */
const hands = [0, 1].map(() => ({ held: new Set<string>(), queued: null as Slot | null, jump: false, hold: new Set<Slot>() }))
/** Hướng đang kéo cần điều khiển cảm ứng, dài 0 hoặc 1. */
const stick = { mx: 0, mz: 0 }
const letGo = () => { for (const h of hands) { h.held.clear(); h.hold.clear() }; stick.mx = stick.mz = 0 }
let view: View

/** stay: về màn hình chính mà vẫn ở trong phòng online. */
function start(next: 'menu' | 'play', session: Session | null = null, stay = false): void {
  mode = next
  // Rời trận online hoặc vào trận khác thì rời phòng; trận nền ở màn hình chính chạy lại thì phòng chờ vẫn giữ
  if (!session && !stay && (online || next === 'play')) lobby.leave()
  online = session
  paused = false
  const rest = IDS.filter(id => id !== settings.char)
  const dm = !online && settings.match === 'deathmatch'
  humans = next === 'menu' ? 0 : pads().length
  // Ba máy là ba nhân vật khác nhau, chọn ngẫu nhiên
  const foes = isDuo() ? [settings.char2] : dm ? IDS.map(id => ({ id, k: Math.random() })).sort((a, b) => a.k - b.k).slice(0, 3).map(o => o.id) : [pick(rest)]
  const seed = Math.floor(Math.random() * 2 ** 31)
  state = online ? seenBy(online.state, online.me) : createMatch(dm ? 'deathmatch' : 'duel', [settings.char, ...foes], settings.events ? seed : undefined)
  match = dm ? createDeathmatch(state.f.length) : null
  before = structuredClone(state)
  const random = rng(seed)
  bots = state.f.map((_, i) => (i < humans || online ? null : createBot(i, random)))
  clock = 0
  overFor = 0
  warned = -9
  lastStreak.fill(0)
  flightStart = state.f.map(() => null)
  letGo()
  for (const h of hands) { h.queued = null; h.jump = false }
  view.reset(state, isDuo())
  view.shift = next === 'menu' ? 0.28 : 0
  document.body.classList.toggle('home', next === 'menu')
  $('pops').replaceChildren()
  tags = null
  resetScreen()
  document.body.classList.toggle('dm', match !== null)
  document.body.classList.toggle('duo', isDuo())
  $('menu').hidden = next !== 'menu'
  $('hud').hidden = next !== 'play'
  if (next === 'play') buildHud()
  applySettings()
}

/** Phím người này đang bấm. Phím bấm nhanh còn nằm chờ tới khi gọi spend. */
function readKeys(i: number): Keys {
  const h = hands[i]!
  const { moves } = pads()[i]!
  let mx = 0
  let mz = 0
  for (const code of h.held) { mx += moves[code]![0]; mz += moves[code]![1] }
  if (i === 0) { mx += stick.mx; mz += stick.mz }
  return { mx, mz, press: h.queued, jump: h.jump, hold: h.hold }
}
function spend(i: number): void {
  hands[i]!.queued = null
  hands[i]!.jump = false
}
function readInput(i: number): Input {
  const keys = readKeys(i)
  spend(i)
  return { ...keys, hold: keys.hold.has(state.f[i]!.act?.slot ?? 0) }
}

/** Deathmatch: chỉ nghe tiếng của người ở gần, kẻo bốn người nảy cùng lúc thì ồn. */
const near = (i: number) => !match || Math.hypot(state.f[i]!.x - state.f[0].x, state.f[i]!.z - state.f[0].z) < 7

function onEvent(e: SimEvent): void {
  view.handle(e, state)
  const f = state.f[e.who]!
  const audible = mode !== 'menu' && near(e.who)
  const mine = !match || e.who === 0 || (e.type === 'hit' && e.by === 0) // chữ bật ra chỉ cho việc của bạn
  if (e.type === 'land') {
    if (audible) sound.bounce[f.char]()
    const from = flightStart[e.who]
    if (from && !f.launched) {
      flightStart[e.who] = null
      const d = Math.round(Math.hypot(f.x - from.x, f.z - from.z))
      if (d >= 2 && audible && mine) pop(`Văng ${d} ô!`, f.x, 2, f.z)
    }
  } else if (e.type === 'timed') {
    if (e.who >= humans) return
    sound.timed(e.streak)
    if (e.streak > 1 && e.streak !== lastStreak[e.who]) pop(`Nhịp x${e.streak}!`, f.x, 0, f.z + 1.9)
    lastStreak[e.who] = e.streak
  } else if (e.type === 'offbeat') {
    if (e.who < humans) sound.offbeat()
  } else if (e.type === 'cast' && e.slot === 3 && audible) {
    sound.charge()
    if (mine) pop(`${skillOf(f, 3).name}!`, f.x, 2.4, f.z)
  } else if (e.type === 'cast' && audible && skillOf(f, e.slot).recoil) sound.pull()
  else if (e.type === 'cast' && audible && skillOf(f, e.slot).kind === 'dance') sound.dance()
  else if (e.type === 'stick' && audible) sound.stick()
  else if (e.type === 'strike' && audible) {
    const { kind, recoil } = skillOf(f, e.slot)
    if (e.zap || kind === 'empower') sound.zap()
    else if (e.slot === 0) (f.act?.rally ? sound.stab : sound.basic)()
    else if (kind === 'flag') sound.flag()
    else if (kind === 'guard') sound.armor()
    else if (kind === 'drag') sound.stomp()
    else if (recoil) sound.cannon()
    else if (kind === 'dash') sound.dash()
    else if (kind === 'punch') sound.spring(e.length! / skillOf(f, e.slot).range)
    else if (kind === 'haste') sound.haste()
    else if (kind === 'channel') sound.deflate()
    else if (kind === 'spin') sound.crash()
    else if (kind === 'throw') sound.toss()
    else if (kind === 'toss') sound.hurl()
    else if (kind === 'dance') sound.splash()
    else if (e.slot === 3) sound.ult()
    else sound.skill()
  } else if (e.type === 'hit') {
    if (audible) sound.hit(e.speed)
    if (e.combo > 1 && audible && mine) pop(`Combo x${e.combo}!`, f.x, 2.4, f.z)
    if (e.combo > 0) flightStart[e.who] ??= { x: f.x, z: f.z }
    else if (e.slot === 3) flightStart[e.who] = null // bị kéo về cờ, không phải văng
  } else if (e.type === 'resist' && audible && mine) pop('Không đẩy được!', f.x, 2.4, f.z)
  else if (e.type === 'forced' && audible && mine) pop({ ta: 'Bổ sớm!', bong: 'Bung sớm!', loxo: 'Đấm sớm!', muc: '', prince: '' }[f.char], f.x, 2.4, f.z)
  else if (e.type === 'break' && audible) {
    sound.shatter()
    if (mine) pop('Vỡ ô!', f.x, 2.4, f.z)
  } else if (e.type === 'bump' && audible) sound.bump()
  else if (e.type === 'smash' && audible) sound.smash()
  else if (e.type === 'fall' && audible) sound.fall()
}

function score(m: Match): void {
  advance(m, state)
  for (const n of m.news) flightStart[n.victim] = null
  for (const i of m.spawned) {
    before.f[i] = structuredClone(state.f[i]!) // không vẽ quãng đường từ chỗ rơi tới chỗ hồi sinh
    view.spawn(i)
    if (i === 0 && mode === 'play') sound.respawn()
  }
  if (mode === 'play' && m.news.length) showNews(m.news)
}

const lobby = createLobby({
  get inMenu() { return mode === 'menu' },
  get char() { return settings.char },
  choose: char => {
    settings.char = char
    $('roster').querySelector<HTMLInputElement>(`[value=${char}]`)!.checked = true
    applySettings()
  },
  seed: () => (settings.events ? Math.floor(Math.random() * 2 ** 31) : null),
  play: session => start('play', session),
  menu: () => {
    chooseMode('online')
    start('menu', null, true)
  },
  halt: () => {
    mode = 'over'
    overFor = 9 // đã có bảng báo riêng, không hiện bảng kết quả nữa
    $<HTMLDialogElement>('settings').close()
  },
})

function chooseMode(next: typeof settings.match): void {
  settings.match = next
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name=match]')) input.checked = input.value === next
  $('play').textContent = next === 'online' ? 'Tạo phòng' : 'Vào trận'
  $('open-join').hidden = next !== 'online'
}

/** Chạy trận online một bước; trả về false khi phải đứng chờ đối thủ. Hết trận vẫn chạy tiếp để máy kia chốt được kết quả. */
function tickOnline(s: Session): boolean {
  const news = s.tick(mode === 'over' ? NONE : pack(readKeys(0)))
  state = seenBy({ ...s.state, events: news }, s.me)
  before = s.waiting ? state : seenBy(s.before, s.me)
  if (!s.waiting) spend(0)
  state.events.forEach(onEvent)
  lobby.room?.pump()
  return !s.waiting
}

function tick(): void {
  if (online) { if (!tickOnline(online)) return }
  else {
    before = structuredClone(state)
    step(state, bots.map((bot, i) => (mode === 'over' ? IDLE : bot ? bot(state) : readInput(i))))
    state.events.forEach(onEvent)
  }
  if (match) score(match)
  if (mode === 'menu') { if ((state.winner !== null || match?.over) && (overFor += DT) > 1.6) start('menu'); return }
  for (const [i, f] of state.f.entries()) if (isChanneling(f) && near(i)) { // tiếng hút gió, búa vù vù hoặc lò xo nén, dồn dập dần
    const { t } = f.act!
    const skill = skillOf(f, f.act!.slot)
    const full = chargeOf(skill, f.act!)
    if (skill.kind === 'punch' && full === 1) { if (t < skill.full! + 1.5 * DT) sound.ready(); continue }
    const beat = (at: number) => Math.floor(skill.kind === 'spin' ? 1.6 * at + 0.7 * at * at : at * (skill.kind === 'punch' ? 9 : 5))
    if (beat(t) !== beat(t - DT)) (skill.kind === 'spin' ? sound.whoosh : skill.kind === 'punch' ? sound.coil : sound.suck)(full)
  }
  for (const [i, f] of state.f.entries()) if (f.act?.phase === 'active' && f.act.t === 0 && skillOf(f, f.act.slot).kind === 'drag' && near(i)) sound.hook()
  for (const w of state.slams) if (w.left > skillOf(state.f[w.owner]!, 3).drop! - 1.5 * DT && near(w.owner)) sound.giant()
  for (const h of state.arena.on) {
    if (h.warn > WARN - 1.5 * DT) sound.alarm()
    else if (h.warn <= 0 && Math.floor(h.left / 0.7) !== Math.floor((h.left - DT) / 0.7)) {
      if (h.kind === 'wall') { if (h.left > EVENTS.wall.time - 0.3) sound.rise() }
      else ({ wind: sound.wind, quake: sound.quake, storm: sound.storm })[h.kind]()
    }
  }
  if (mode === 'play' && !match && !view.focusing) {
    // Xét lại mỗi lần chạm sàn: có khi lúc trúng đòn còn cứu được, lát sau thì không
    for (const e of state.events) if ((e.type === 'hit' && e.combo > 0) || (e.type === 'land' && state.f[e.who]!.launched)) {
      // Nhiều người cùng sắp rơi thì ưu tiên người chơi, luôn đứng đầu danh sách
      const who = state.f.findIndex((_, i) => willFall(state, i))
      if (who < 0) continue
      view.focusFall(who)
      pop('Sắp văng!', state.f[who]!.x, 2.6, state.f[who]!.z)
      break
    }
  }
  // Online thì chỉ tin kết quả đã chốt, vì trận đang vẽ có thể còn phần đoán
  if (mode === 'play' && ((online?.final ?? state).winner !== null || match?.over)) mode = 'over'
  if (mode === 'over') {
    const was = overFor
    overFor += DT
    if (was < 1.3 && overFor >= 1.3) showResult()
  }
}

function showResult(): void {
  $('result').classList.toggle('wide', match !== null)
  $('result-table').innerHTML = match ? rankingHtml(match, state.f.map(f => f.char)) : ''
  if (match) showRanking(match)
  else showWinner()
  lobby.renderResult()
  $<HTMLDialogElement>('result').showModal()
  if (isDuo()) $('result').focus() // hai người đang bấm Enter và phím cách liên tục, đừng để lỡ vào ván mới
}

function showRanking(m: Match): void {
  const order = ranking(m)
  const place = order.indexOf(0)
  const other = order[place ? 0 : 1]!
  const gap = Math.abs(m.players[0]!.score - m.players[other]!.score)
  $('result-title').textContent = `Bạn về ${['nhất', 'nhì', 'thứ ba', 'thứ tư'][place]}!`
  $('result-text').textContent = `${place ? 'Kém' : 'Hơn'} ${PEOPLE[other]!.name} ${gap} điểm sau 3 phút${m.overtime ? ' và đấu thêm' : ''}.`
  if (place === 0) sound.win()
  else sound.lose()
}

function showWinner(): void {
  const { winner, f: [me, foe] } = online ? seenBy(online.final, online.me) : state
  const [title, text] = winner === 'draw' ? ['Hòa!', 'Cả hai rơi cùng lúc.']
    : isDuo() ? [`${called(winner!)} thắng!`, `${called(1 - winner!)} đã rơi khỏi sàn.`]
    : winner === 0 ? ['Bạn thắng!', `${CHARACTERS[foe.char].name} đã rơi khỏi sàn.`]
    : online ? ['Bạn thua!', 'Bạn đã rơi khỏi sàn.']
    : [`${called(1)} thắng!`, `${CHARACTERS[me.char].name} đã rơi khỏi sàn.`]
  $('result-title').textContent = title
  $('result-text').textContent = `${text} Trận dài ${Math.round(state.t)} giây.`
  if (winner === 0 || (isDuo() && winner !== 'draw')) sound.win()
  else sound.lose()
}

// ---------- chữ bật ra và nhãn trên đầu
function pop(text: string, x: number, y: number, z: number): void {
  const p = view.project(x, y, z)
  const el = document.createElement('div')
  el.className = 'pop'
  el.textContent = text
  el.style.left = `${Math.min(innerWidth - 120, Math.max(120, p.x))}px`
  el.style.top = `${Math.max(100, p.y)}px`
  $('pops').append(el)
  setTimeout(() => el.remove(), 900)
}

let tags: HTMLElement[] | null = null
/** Bậc chuỗi nhịp vừa báo của từng người chơi, để ở bậc cao nhất không nhắc mãi. */
const lastStreak = [0, 0]
let warned = -9 // lúc kêu bíp gần nhất
const OVERLAP = { x: 60, y: 30, push: 30 }
const OVERLAP_DUO = { x: 84, y: 48, push: 42 } // nhãn của người chơi to hơn nhãn máy
function updateTags(): void {
  if (mode === 'menu') { tags?.forEach(t => t.remove()); tags = null; return }
  tags ??= (match ? PEOPLE.map((p, i) => sign(i, 14) + p.name) : state.f.map((_, i) => called(i))).map((t, i) => {
    const el = document.createElement('div')
    el.className = i >= humans ? 'tag' : i ? 'tag you two' : 'tag you'
    el.innerHTML = i || isDuo() ? t : 'Bạn'
    $('pops').append(el)
    return el
  })
  tags.slice(0, humans).forEach((el, i) => {
    const danger = view.danger[i]!
    if (danger && !el.classList.contains('danger') && !paused && state.t - warned > 0.6) { sound.danger(); warned = state.t }
    el.classList.toggle('danger', danger)
  })
  const all = match !== null || humans === 2 || settings.zoom <= 0.7 // nhìn gần thì chỉ cần nhãn của mình
  const at = state.f.map(f => view.project(f.x, f.y + (match ? 1.95 : 1.6), f.z))
  // Hai nhãn sát nhau thì tách ra hai bên
  const gap = humans === 2 ? OVERLAP_DUO : OVERLAP
  const close = !match && all && Math.abs(at[0]!.x - at[1]!.x) < gap.x && Math.abs(at[0]!.y - at[1]!.y) < gap.y
  tags.forEach((el, i) => {
    const push = close ? (i === (at[0]!.x <= at[1]!.x ? 0 : 1) ? -gap.push : gap.push) : 0
    el.style.left = `${at[i]!.x + push}px`
    el.style.top = `${i >= humans ? at[i]!.y : Math.max(52, at[i]!.y)}px` // nhãn của mình không ra khỏi mép trên
    el.hidden = state.f[i]!.falling || (i > 0 && !all) || (i >= humans && hidden(state.arena, state.f[i]!.x, state.f[i]!.z))
  })
}

// ---------- giao diện trong trận
type SkillView = { who: number; slot: Slot; button: HTMLButtonElement; veil: HTMLElement; left: HTMLElement; shown: string; /** Chấm đếm đòn cường hóa còn lại, và nhãn đổi theo. */ pips: HTMLElement | null; label: HTMLElement; text: string }
let skillViews: SkillView[] = []
let effectViews: { el: HTMLElement; shown: string }[] = []

/** Chiêu đang thiếu điều kiện gì; '' là dùng được. */
const lacking = (who: number, slot: Slot): string => (inReach(state, who, slot) ? '' : flagNear(state, who, Infinity) ? 'Xa cờ quá' : 'Chưa có cờ')
/** Người chơi bấm một chiêu. */
function press(who: number, slot: Slot): void {
  hands[who]!.queued = slot
  const f = state.f[who]!
  const why = lacking(who, slot)
  if (why && !f.falling) pop(`${why}!`, f.x, 3.4, f.z)
}

function buildHud(): void {
  ;(['me', 'foe'] as const).forEach((id, i) => {
    const c = CHARACTERS[state.f[i]!.char]
    $(id).innerHTML = `${face(c.id)}<div><i>${called(i)}</i><b>${c.name}</b></div><div class="effects"></div>`
  })
  effectViews = [...document.querySelectorAll<HTMLElement>('.effects')].map(el => ({ el, shown: '' }))
  // Chung máy thì P1 ở góc trái, P2 ở góc phải, đúng chỗ ngồi
  const rows = isDuo() ? [$('skills-left'), $('skills')] : [$('skills')]
  $('skills-left').replaceChildren()
  $('skills').replaceChildren()
  // Nút đánh thường và nhún chỉ hiện trên máy cảm ứng
  const extra = ([['nhun', 'Nhún', () => { hands[0]!.jump = true }], ['danh', 'Đánh', () => { hands[0]!.queued = 0 }]] as const).map(([name, label, run]) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `skill finger ${name}`
    button.innerHTML = `<span class="disc">${icon(name, 40)}</span><span class="label">${label}</span>`
    button.addEventListener('pointerdown', e => { e.preventDefault(); run() })
    button.addEventListener('click', e => { if (e.detail === 0) run() })
    return button
  })
  $('hint').innerHTML = pads().map(p => `<p>${p.go.map(k => `<kbd>${k}</kbd>`).join('')} di chuyển <kbd>${p.letters[0]}</kbd> đánh thường <kbd>${p.hop}</kbd> nhún</p>`).join('')
  skillViews = pads().flatMap(({ letters }, who) => ([1, 2, 3] as const).map(slot => {
    const skill = skillOf(state.f[who]!, slot)
    const h = hands[who]!
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `skill${slot === 3 ? ' ult' : ''}${skill.kind === 'drag' ? ' needs' : ''}`
    button.title = skill.desc
    button.innerHTML = `<kbd aria-hidden="true">${letters[slot]}</kbd><span class="disc">${icon(skill.id, slot === 3 ? 52 : 42)}<span class="veil"></span><span class="left"></span></span>${skill.blows ? `<span class="pips" hidden>${'<i></i>'.repeat(skill.blows.count)}</span>` : ''}<span class="label">${skill.label ?? skill.name}</span>`
    button.setAttribute('aria-keyshortcuts', letters[slot]!)
    // Bấm chuột không giữ tiêu điểm, để phím cách và Enter không vô tình ra chiêu
    button.addEventListener('pointerdown', e => { e.preventDefault(); button.setPointerCapture(e.pointerId); press(who, slot); h.hold.add(slot) })
    // Chỉ ngón đang giữ chính nút này nhấc lên mới tính là thả; ngón lái nhấc lên thì không
    button.addEventListener('lostpointercapture', () => h.hold.delete(slot))
    button.addEventListener('click', e => { if (e.detail === 0) press(who, slot) })
    rows[who]!.append(button)
    return { who, slot, button, veil: button.querySelector<HTMLElement>('.veil')!, left: button.querySelector<HTMLElement>('.left')!, shown: '', pips: button.querySelector<HTMLElement>('.pips'), label: button.querySelector<HTMLElement>('.label')!, text: skill.label ?? skill.name }
  }))
  $('skills').append(...extra)
}

/** Bảng báo biến cố: nền vàng đếm ngược lúc sắp tới, nền giấy lúc đang diễn ra. */
let bannerShown = ''
function updateBanner(): void {
  const html = state.arena.on.map(h => {
    const { name, icon: image } = EVENTS[h.kind]
    const turn = (Math.atan2(h.dz, h.dx) * 180) / Math.PI
    return `<div class="${h.warn > WARN / 2 ? 'soon new' : h.warn > 0 ? 'soon' : ''}">${icon(image, 24)}<span>${name}${h.warn > 0 ? ` sắp tới <b>${Math.ceil(h.warn)}</b>` : ''}</span>${h.kind === 'wind' ? `<i style="rotate: ${turn}deg">${icon('huong', 22)}</i>` : ''}</div>`
  }).join('')
  if (html !== bannerShown) $('event').innerHTML = bannerShown = html
}

function updateHud(): void {
  if (mode === 'menu') return
  updateBanner()
  lobby.update()
  if (match) updateScreen(match)
  skillViews.forEach(v => {
    const f = state.f[v.who]!
    const cd = f.cds[v.slot]
    v.veil.style.transform = `scaleY(${cd / cooldownOf(state, f, v.slot)})`
    const shown = cd > 0 ? String(Math.ceil(cd)) : ''
    if (shown !== v.shown) v.left.textContent = v.shown = shown
    const skill = skillOf(f, v.slot)
    const why = lacking(v.who, v.slot)
    v.button.classList.toggle('lit', skill.kind === 'drag' && !why && cd <= 0)
    const text = v.pips && f.zaps ? `Còn ${f.zaps} đòn` : why || (skill.label ?? skill.name)
    if (text === v.text) return
    v.text = text
    v.label.style.minWidth = `${v.label.offsetWidth}px` // đổi chữ mà các nút không xê dịch
    v.label.textContent = text
    v.button.classList.toggle('dim', !!why)
    v.button.setAttribute('aria-disabled', String(!!why))
    if (!v.pips) return
    v.pips.hidden = !f.zaps
    ;[...v.pips.children].forEach((el, n) => el.classList.toggle('on', n < f.zaps))
  })
  effectViews.forEach((v, i) => {
    const f = state.f[i]!
    const on = [isRallied(state, i) && 'danhnhanh', f.guard > 0 && 'giap', f.zaps > 0 && 'giatdien', f.unstoppable > 0 && 'khongthengan', f.heavy > 0 && 'nang', f.haste > 0 && 'nhanh', f.slow > 0 && 'cham'].filter(Boolean) as string[]
    const shown = on.join()
    if (shown !== v.shown) { v.shown = shown; v.el.innerHTML = on.map(n => `<span class="${n}">${icon(n, 22)}</span>`).join('') }
  })
  $('hint').classList.toggle('gone', state.t > 6)
}

function setZoom(z: number): void {
  settings.zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round(z * 100) / 100))
  applySettings()
}

function openSettings(): void {
  if (mode === 'over') return
  paused = mode === 'play' && !online // online thì đối thủ vẫn đang chơi, không dừng được
  letGo()
  $('keys').innerHTML = keysHtml()
  $('settings-title').textContent = paused ? 'Tạm dừng' : 'Cài đặt'
  $('resume').textContent = paused ? 'Chơi tiếp' : 'Xong'
  $('quit').hidden = mode !== 'play'
  const d = $<HTMLDialogElement>('settings')
  if (!d.open) d.showModal()
}

/** Bảng phím; chung máy thì phím P1 bên trái, P2 bên phải. */
function keysHtml(): string {
  const key = (keys: string[]) => keys.map(k => `<kbd>${k}</kbd>`).join('')
  const does: [(p: Pad) => string[], string][] = [
    [p => p.go, isDuo() ? 'Di chuyển' : 'Bay theo hướng'], [p => [p.hop], isDuo() ? 'Nhún' : 'Nhún lúc vòng chân sáng vàng'], [p => [p.letters[0]!], 'Đánh thường'], [p => [p.letters[1]!], 'Kỹ năng cơ bản 1 (Lò Xo: giữ rồi thả)'], [p => [p.letters[2]!], 'Kỹ năng cơ bản 2'],
    [p => [p.letters[3]!], isDuo() ? 'Ult (Bông, Tạ: giữ rồi thả)' : 'Ult. Bông và Tạ phải giữ phím, thả ra mới tung chiêu'],
  ]
  return (isDuo() ? '<div class="who-keys"><b>P1</b><b>P2</b></div>' : '')
    + does.map(([of, text]) => `<div>${pads().map(p => `<dt>${key(of(p))}</dt>`).join(`<dd>${text}</dd>`)}${isDuo() ? '' : `<dd>${text}</dd>`}</div>`).join('')
    + `<div><dt>${key(['Cuộn chuột'])}</dt><dd>Nhìn gần hoặc xa</dd></div><div><dt>${key(['Esc'])}</dt><dd>Tạm dừng</dd></div>`
}

function skillsHtml(id: CharId, letters: string[], who: string): string {
  const c = CHARACTERS[id]
  return `<h3>${who}${c.name}</h3>` + c.skills.map((s, n) =>
    `<div class="how-skill"><span class="dot ${n === 0 ? 'basic' : n === 3 ? 'ult' : ''}">${icon(n === 0 ? 'danh' : s.id, 26)}</span><div><b>${s.name}<span class="key"> (${letters[n]})</span></b><small>${s.desc}</small></div></div>`).join('')
}

function showHow(): void {
  $('how-skills').innerHTML = pads().map(({ letters }, i) => skillsHtml(i ? settings.char2 : settings.char, letters, isDuo() ? `P${i + 1}: ` : '')).join('')
  const crack = { name: 'Ô nứt', icon: 'nut', desc: 'Có sẵn từ đầu ván. Tạ đáp một lần là vỡ, Lò Xo và Prince hai lần, Bông và Mực ba lần.' }
  $('how-events').innerHTML = '<h3>Sàn biến động</h3><p>Mỗi ván một mặt sàn khác. Biến cố nào cũng báo trước 2 giây. Tắt được trong Cài đặt.</p><div>' + [...Object.values(EVENTS), crack].map(e =>
    `<div class="how-skill"><span class="dot basic">${icon(e.icon, 26)}</span><div><b>${e.name}</b><small>${e.desc}</small></div></div>`).join('') + '</div>'
  $('how-points').innerHTML = pointsHtml()
  $<HTMLDialogElement>('how').showModal()
}

/** Cần điều khiển: chạm đâu trong vùng trái thì tâm nằm ở đó, kéo quá tâm một chút là đi hết tốc độ như bấm phím. */
function wireStick(): void {
  const zone = $('stick')
  const base = zone.querySelector('i')!
  const REACH = 44
  let finger: number | null = null
  let x0 = 0
  let y0 = 0
  const steer = (e: PointerEvent) => {
    const x = e.clientX - x0
    const y = e.clientY - y0
    const d = Math.hypot(x, y)
    const on = d > 12
    stick.mx = on ? x / d : 0
    stick.mz = on ? y / d : 0
    const k = Math.min(1, REACH / Math.max(1, d))
    base.style.setProperty('--x', `${x * k}px`)
    base.style.setProperty('--y', `${y * k}px`)
  }
  zone.addEventListener('pointerdown', e => {
    if (finger !== null) return
    e.preventDefault()
    finger = e.pointerId
    zone.setPointerCapture(finger)
    x0 = e.clientX
    y0 = e.clientY
    const box = zone.getBoundingClientRect()
    base.style.left = `${x0 - box.x}px`
    base.style.top = `${y0 - box.y}px`
    steer(e)
  })
  zone.addEventListener('pointermove', e => { if (e.pointerId === finger) steer(e) })
  zone.addEventListener('lostpointercapture', e => {
    if (e.pointerId !== finger) return
    finger = null
    stick.mx = stick.mz = 0
    base.removeAttribute('style')
  })
}

function wire(): void {
  document.querySelector('.logo')!.innerHTML = [...'ProPunch'].map((c, k) => {
    const a = k < 3 ? 0 : (k - 3) / 4
    return `<span aria-hidden="true" style="top: ${-1.6 * a * (1 - a)}em; color: var(${k < 3 ? '--paper' : '--yellow'})${c === 'P' ? '; font-size: 1.28em' : ''}">${c}</span>`
  }).join('')
  for (const [box, key] of [['roster', 'char'], ['roster2', 'char2']] as const) {
    $(box).insertAdjacentHTML('beforeend', IDS.map(id => {
    const c = CHARACTERS[id]
    return `<label class="choice"><input class="hidden" type="radio" name="${key}" value="${id}"${id === settings[key] ? ' checked' : ''}>${face(id)}<span><span class="name">${c.name}</span><small>${c.tagline}</small></span></label>`
    }).join(''))
    $(box).addEventListener('change', e => { settings[key] = (e.target as HTMLInputElement).value as CharId; start('menu') })
  }
  chooseMode(settings.match)
  $('modes').addEventListener('change', e => { chooseMode((e.target as HTMLInputElement).value as typeof settings.match); start('menu') })
  $('pause').innerHTML = icon('pause', 24)
  $('zoom-in').innerHTML = icon('plus', 24)
  $('zoom-out').innerHTML = icon('minus', 24)

  const click = (id: string, run: () => void) => $(id).addEventListener('click', e => { unlock(); run(); (e.currentTarget as HTMLElement).blur() })
  click('play', () => { if (settings.match === 'online') lobby.create(); else start('play') })
  click('open-join', () => lobby.ask())
  click('open-settings', openSettings)
  click('open-how', showHow)
  click('close-how', () => $<HTMLDialogElement>('how').close())
  click('pause', openSettings)
  click('zoom-in', () => setZoom(settings.zoom * 1.2))
  click('zoom-out', () => setZoom(settings.zoom / 1.2))
  click('resume', () => $<HTMLDialogElement>('settings').close())
  click('quit', () => { $<HTMLDialogElement>('settings').close(); start('menu') })
  click('again', () => { if (settings.match === 'online') { lobby.again(); return }; $<HTMLDialogElement>('result').close(); start('play') })
  click('home', () => { $<HTMLDialogElement>('result').close(); start('menu') })
  $('settings').addEventListener('close', () => { paused = false })
  // Esc ở bảng kết quả: về màn hình chính. Hai nút kia đã đổi mode trước khi sự kiện này tới.
  $('result').addEventListener('close', () => { if (mode === 'over') start('menu') })

  $('set-zoom').addEventListener('input', e => setZoom(Number((e.target as HTMLInputElement).value)))
  $('set-focus').addEventListener('change', e => { settings.focus = (e.target as HTMLInputElement).checked; applySettings() })
  $('set-events').addEventListener('change', e => {
    settings.events = (e.target as HTMLInputElement).checked
    applySettings()
    if (mode === 'menu') start('menu') // đang đánh dở thì để ván sau
  })
  $('set-light').addEventListener('change', e => {
    settings.light = (e.target as HTMLInputElement).checked
    settings.autoLight = false // người chơi đã tự chọn thì không tự đổi nữa
    applySettings()
  })
  $('set-reduced').addEventListener('change', e => { settings.reduced = (e.target as HTMLInputElement).checked; applySettings() })
  $('set-volume').addEventListener('input', e => { settings.volume = Number((e.target as HTMLInputElement).value); applySettings() })

  // Chạm thì hiện nút cảm ứng, gõ phím thì giấu đi: máy tính bảng có bàn phím dùng được cả hai
  const touch = (on: boolean) => document.body.classList.toggle('touch', on)
  touch(matchMedia('(pointer: coarse)').matches)
  addEventListener('pointerdown', e => { if (e.pointerType === 'touch' && !isDuo()) touch(true) }, { capture: true })

  // Dùng mã phím vật lý, nên bộ gõ tiếng Việt không làm hỏng W A S D
  addEventListener('keydown', e => {
    if (mode !== 'play' || $<HTMLDialogElement>('settings').open || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.code === 'Escape') { e.preventDefault(); openSettings(); return }
    pads().forEach((p, i) => {
      const h = hands[i]!
      const slot = p.skills[e.code]
      if (e.code in p.moves) h.held.add(e.code)
      else if (e.code === p.jump) { if (!e.repeat) h.jump = true }
      else if (slot !== undefined) {
        if (!e.repeat) press(i, slot)
        h.hold.add(slot)
      }
      else return
      touch(false)
      e.preventDefault()
    })
  })
  addEventListener('keyup', e => pads().forEach((p, i) => { hands[i]!.held.delete(e.code); const slot = p.skills[e.code]; if (slot !== undefined) hands[i]!.hold.delete(slot) }))
  addEventListener('blur', letGo)
  wireStick()
  document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'play' && !online) openSettings() })
  $('stage').addEventListener('wheel', e => { e.preventDefault(); if (mode !== 'menu') setZoom(settings.zoom * Math.exp(-e.deltaY * 0.0012)) }, { passive: false })
  addEventListener('resize', () => view.resize(innerWidth, innerHeight))
}

/** Máy chạy dưới 45 khung hình/giây suốt 4 giây chơi thì tự bật đồ họa nhẹ. */
let slow = 0
let smooth = 1 / 60
function watchSpeed(gap: number): void {
  if (mode !== 'play' || paused || settings.light || !settings.autoLight || gap > 0.5) return // khựng lâu là do chuyển thẻ, không phải máy yếu
  smooth += (gap - smooth) * 0.05
  slow = smooth > 1 / 45 ? slow + gap : 0
  if (slow < 4) return
  settings.light = true
  applySettings()
}

let last = 0
function frame(now: number): void {
  requestAnimationFrame(frame)
  // Khựng lâu thì bỏ qua phần thời gian thừa, không chạy bù
  const dt = Math.min(0.1, (now - last) / 1000)
  watchSpeed((now - last) / 1000)
  last = now
  if (!paused) for (clock += dt; clock >= DT; clock -= DT) tick()
  view.render(state, before, clock / DT, paused ? 0 : dt, humans)
  updateHud()
  updateTags()
}

try {
  view = await View.create($<HTMLCanvasElement>('stage'))
  view.resize(innerWidth, innerHeight)
  wire()
  start('menu')
  lobby.fromLink()
  if (import.meta.env.DEV) Object.assign(window, { pp: { get state() { return state }, get mode() { return mode }, get paused() { return paused }, get match() { return match }, view, lobby } })
  requestAnimationFrame(t => { last = t; frame(t) })
} catch (error) {
  console.error(error)
  $('fatal').textContent = 'Không mở được trò chơi. Trình duyệt cần bật WebGL 2; hãy thử bản mới của Edge, Chrome hoặc Firefox.'
  $('fatal').hidden = false
}
