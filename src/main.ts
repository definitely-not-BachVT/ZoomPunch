import { setVolume, sound, unlock } from './audio.ts'
import { hidden, rng } from './arena.ts'
import { createBot } from './bot.ts'
import { CHARACTERS, EVENTS, MODES, WARN, type CharId, type Mode, type Slot } from './data.ts'
import { advance, createDeathmatch, ranking, type Match } from './deathmatch.ts'
import { face, PEOPLE, pointsHtml, rankingHtml, resetScreen, showNews, sign, updateScreen } from './deathmatch-ui.ts'
import { ICONS } from './icons.ts'
import { View, ZOOM } from './render.ts'
import { cooldownOf, createMatch, DT, IDLE, isChanneling, skillOf, step, willFall, type Input, type SimEvent, type State } from './sim.ts'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const IDS = Object.keys(CHARACTERS) as CharId[]
const KEYS: Record<string, Slot> = { KeyJ: 0, KeyK: 1, KeyL: 2, KeyI: 3 }
const LETTERS = ['J', 'K', 'L', 'I']
const MOVES: Record<string, [number, number]> = { KeyW: [0, -1], KeyA: [-1, 0], KeyS: [0, 1], KeyD: [1, 0] }

const icon = (name: string, size: number) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!

// ---------- cài đặt, nhớ giữa các lần chơi
const settings = { zoom: 1, focus: true, events: true, light: false, autoLight: true, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, volume: 0.6, char: 'loxo' as CharId, match: 'duel' as Mode }
try {
  const saved: unknown = JSON.parse(localStorage.getItem('propunch') ?? '{}')
  if (saved && typeof saved === 'object') for (const k of Object.keys(settings) as (keyof typeof settings)[]) {
    const v = (saved as Record<string, unknown>)[k]
    if (typeof v === typeof settings[k]) Object.assign(settings, { [k]: v })
  }
} catch { /* bộ nhớ bị chặn hoặc hỏng: dùng mặc định */ }
settings.zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, settings.zoom))
if (!IDS.includes(settings.char)) settings.char = 'loxo'
if (!Object.hasOwn(MODES, settings.match)) settings.match = 'duel'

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
const held = new Set<string>()
let queued: Slot | null = null
let jump = false
let hold = false // đang giữ phím hoặc nút Ult
let view: View

function start(next: 'menu' | 'play'): void {
  mode = next
  paused = false
  const rest = IDS.filter(id => id !== settings.char)
  const dm = settings.match === 'deathmatch'
  // Ba máy là đủ ba nhân vật, thứ tự ngẫu nhiên
  const foes = dm ? IDS.map(id => ({ id, k: Math.random() })).sort((a, b) => a.k - b.k).map(o => o.id) : [pick(rest)]
  const seed = Math.floor(Math.random() * 2 ** 31)
  state = createMatch(settings.match, [settings.char, ...foes], settings.events ? seed : undefined)
  match = dm ? createDeathmatch(state.f.length) : null
  before = structuredClone(state)
  const random = rng(seed)
  bots = state.f.map((_, i) => (i === 0 && next !== 'menu' ? null : createBot(i, random)))
  clock = 0
  overFor = 0
  warned = -9
  flightStart = state.f.map(() => null)
  queued = null
  jump = false
  hold = false
  view.reset(state)
  view.shift = next === 'menu' ? 0.28 : 0
  $('pops').replaceChildren()
  tags = null
  resetScreen()
  document.body.classList.toggle('dm', match !== null)
  $('menu').hidden = next !== 'menu'
  $('hud').hidden = next !== 'play'
  if (next === 'play') buildHud()
  applySettings()
}

function readInput(): Input {
  let mx = 0
  let mz = 0
  for (const code of held) { mx += MOVES[code]![0]; mz += MOVES[code]![1] }
  const input = { mx, mz, press: queued, jump, hold }
  queued = null
  jump = false
  return input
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
    if (audible && e.who === 0) sound.timed()
  } else if (e.type === 'cast' && e.slot === 3 && audible) {
    sound.charge()
    if (mine) pop(`${skillOf(f, 3).name}!`, f.x, 2.4, f.z)
  } else if (e.type === 'cast' && audible && skillOf(f, e.slot).recoil) sound.pull()
  else if (e.type === 'strike' && audible) {
    const { kind, recoil } = skillOf(f, e.slot)
    if (e.slot === 0) sound.basic()
    else if (recoil) sound.cannon()
    else if (kind === 'dash') sound.dash()
    else if (kind === 'channel') sound.deflate()
    else if (kind === 'spin') sound.crash()
    else if (kind === 'throw') sound.toss()
    else if (e.slot === 3) sound.ult()
    else sound.skill()
  } else if (e.type === 'hit') {
    if (audible) sound.hit(e.speed)
    if (e.combo > 1 && audible && mine) pop(`Combo x${e.combo}!`, f.x, 2.4, f.z)
    if (e.slot !== 0) flightStart[e.who] ??= { x: f.x, z: f.z }
  } else if (e.type === 'resist' && audible && mine) pop('Không đẩy được!', f.x, 2.4, f.z)
  else if (e.type === 'forced' && audible && mine) pop(f.char === 'ta' ? 'Bổ sớm!' : 'Bung sớm!', f.x, 2.4, f.z)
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

function tick(): void {
  before = structuredClone(state)
  step(state, bots.map(bot => (mode === 'over' ? IDLE : bot ? bot(state) : readInput())))
  state.events.forEach(onEvent)
  if (match) score(match)
  if (mode === 'menu') { if ((state.winner !== null || match?.over) && (overFor += DT) > 1.6) start('menu'); return }
  for (const [i, f] of state.f.entries()) if (isChanneling(f) && near(i)) { // tiếng hút gió hoặc tiếng búa vù vù, dồn dập dần
    const { t } = f.act!
    const full = t / skillOf(f, 3).active
    const beat = (at: number) => Math.floor(f.char === 'ta' ? 1.6 * at + 0.7 * at * at : at * 5)
    if (beat(t) !== beat(t - DT)) (f.char === 'ta' ? sound.whoosh : sound.suck)(full)
  }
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
    for (const e of state.events) if ((e.type === 'hit' && e.slot !== 0) || (e.type === 'land' && state.f[e.who]!.launched)) {
      // Nhiều người cùng sắp rơi thì ưu tiên người chơi, luôn đứng đầu danh sách
      const who = state.f.findIndex((_, i) => willFall(state, i))
      if (who < 0) continue
      view.focusFall(who)
      pop('Sắp văng!', state.f[who]!.x, 2.6, state.f[who]!.z)
      break
    }
  }
  if (mode === 'play' && (state.winner !== null || match?.over)) mode = 'over'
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
  $<HTMLDialogElement>('result').showModal()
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
  const { winner, f: [me, foe] } = state
  const [title, text] = winner === 'draw' ? ['Hòa!', 'Cả hai rơi cùng lúc.']
    : winner === 0 ? ['Bạn thắng!', `${CHARACTERS[foe.char].name} đã rơi khỏi sàn.`]
    : ['Máy thắng!', `${CHARACTERS[me.char].name} đã rơi khỏi sàn.`]
  $('result-title').textContent = title
  $('result-text').textContent = `${text} Trận dài ${Math.round(state.t)} giây.`
  if (winner === 0) sound.win()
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
let warned = -9 // lúc kêu bíp gần nhất
function updateTags(): void {
  if (mode === 'menu') { tags?.forEach(t => t.remove()); tags = null; return }
  tags ??= (match ? PEOPLE.map((p, i) => sign(i, 14) + p.name) : ['Bạn', 'Máy']).map((t, i) => {
    const el = document.createElement('div')
    el.className = i ? 'tag' : 'tag you'
    el.innerHTML = i ? t : 'Bạn'
    $('pops').append(el)
    return el
  })
  const me = tags[0]!
  if (view.danger && !me.classList.contains('danger') && !paused && state.t - warned > 0.6) { sound.danger(); warned = state.t }
  me.classList.toggle('danger', view.danger)
  const all = match !== null || settings.zoom <= 0.7 // nhìn gần thì chỉ cần nhãn của mình
  const at = state.f.map(f => view.project(f.x, f.y + (match ? 1.95 : 1.6), f.z))
  // Hai nhãn sát nhau thì tách ra hai bên
  const close = !match && all && Math.abs(at[0]!.x - at[1]!.x) < 60 && Math.abs(at[0]!.y - at[1]!.y) < 30
  tags.forEach((el, i) => {
    const push = close ? (i === (at[0]!.x <= at[1]!.x ? 0 : 1) ? -30 : 30) : 0
    el.style.left = `${at[i]!.x + push}px`
    el.style.top = `${i ? at[i]!.y : Math.max(52, at[i]!.y)}px` // nhãn của mình không ra khỏi mép trên
    el.hidden = state.f[i]!.falling || (i > 0 && !all) || (i > 0 && hidden(state.arena, state.f[i]!.x, state.f[i]!.z))
  })
}

// ---------- giao diện trong trận
type SkillView = { button: HTMLButtonElement; veil: HTMLElement; left: HTMLElement; shown: string }
let skillViews: SkillView[] = []
let effectViews: { el: HTMLElement; shown: string }[] = []

function buildHud(): void {
  ;(['me', 'foe'] as const).forEach((id, i) => {
    const c = CHARACTERS[state.f[i]!.char]
    $(id).innerHTML = `${face(c.id)}<div><i>${i ? 'Máy' : 'Bạn'}</i><b>${c.name}</b></div><div class="effects"></div>`
  })
  effectViews = [...document.querySelectorAll<HTMLElement>('.effects')].map(el => ({ el, shown: '' }))
  $('skills').replaceChildren()
  skillViews = ([1, 2, 3] as const).map(slot => {
    const skill = skillOf(state.f[0], slot)
    const button = document.createElement('button')
    button.type = 'button'
    button.className = slot === 3 ? 'skill ult' : 'skill'
    button.title = skill.desc
    button.innerHTML = `<kbd aria-hidden="true">${LETTERS[slot]}</kbd><span class="disc">${icon(skill.id, slot === 3 ? 52 : 42)}<span class="veil"></span><span class="left"></span></span><span class="label">${skill.name}</span>`
    button.setAttribute('aria-keyshortcuts', LETTERS[slot]!)
    // Bấm chuột không giữ tiêu điểm, để phím cách và Enter không vô tình ra chiêu
    button.addEventListener('pointerdown', e => { e.preventDefault(); queued = slot; if (slot === 3) hold = true })
    button.addEventListener('click', e => { if (e.detail === 0) queued = slot })
    $('skills').append(button)
    return { button, veil: button.querySelector<HTMLElement>('.veil')!, left: button.querySelector<HTMLElement>('.left')!, shown: '' }
  })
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
  if (match) updateScreen(match)
  skillViews.forEach((v, n) => {
    const slot = (n + 1) as Slot
    const cd = state.f[0].cds[slot]
    v.veil.style.transform = `scaleY(${cd / cooldownOf(state, state.f[0], slot)})`
    const shown = cd > 0 ? String(Math.ceil(cd)) : ''
    if (shown !== v.shown) v.left.textContent = v.shown = shown
  })
  effectViews.forEach((v, i) => {
    const f = state.f[i]!
    const on = [f.unstoppable > 0 && 'khongthengan', f.heavy > 0 && 'nang', f.airborne && 'trenkhong', f.slow > 0 && 'cham'].filter(Boolean) as string[]
    const shown = on.join()
    if (shown !== v.shown) { v.shown = shown; v.el.innerHTML = on.map(n => `<span>${icon(n, 22)}</span>`).join('') }
  })
  $('hint').classList.toggle('gone', state.t > 6)
}

function setZoom(z: number): void {
  settings.zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round(z * 100) / 100))
  applySettings()
}

function openSettings(): void {
  if (mode === 'over') return
  paused = mode === 'play'
  held.clear()
  hold = false
  $('settings-title').textContent = paused ? 'Tạm dừng' : 'Cài đặt'
  $('resume').textContent = paused ? 'Chơi tiếp' : 'Xong'
  $('quit').hidden = !paused
  const d = $<HTMLDialogElement>('settings')
  if (!d.open) d.showModal()
}

function showHow(): void {
  const c = CHARACTERS[settings.char]
  $('how-skills').innerHTML = `<h3>${c.name}</h3>` + c.skills.map((s, n) =>
    `<div class="how-skill"><span class="dot ${n === 0 ? 'basic' : n === 3 ? 'ult' : ''}">${n === 0 ? 'J' : icon(s.id, 26)}</span><div><b>${s.name} (${LETTERS[n]})</b><small>${s.desc}</small></div></div>`).join('')
  const crack = { name: 'Ô nứt', icon: 'nut', desc: 'Có sẵn từ đầu ván. Tạ đáp một lần là vỡ, Lò Xo hai lần, Bông ba lần.' }
  $('how-events').innerHTML = '<h3>Sàn biến động</h3><p>Mỗi ván một mặt sàn khác. Biến cố nào cũng báo trước 2 giây. Tắt được trong Cài đặt.</p><div>' + [...Object.values(EVENTS), crack].map(e =>
    `<div class="how-skill"><span class="dot basic">${icon(e.icon, 26)}</span><div><b>${e.name}</b><small>${e.desc}</small></div></div>`).join('') + '</div>'
  $('how-points').innerHTML = pointsHtml()
  $<HTMLDialogElement>('how').showModal()
}

function wire(): void {
  document.querySelector('.logo')!.innerHTML = [...'ProPunch'].map((c, k) => {
    const a = k < 3 ? 0 : (k - 3) / 4
    return `<span aria-hidden="true" style="top: ${-1.6 * a * (1 - a)}em; color: var(${k < 3 ? '--paper' : '--yellow'})${c === 'P' ? '; font-size: 1.28em' : ''}">${c}</span>`
  }).join('')
  $('roster').insertAdjacentHTML('beforeend', IDS.map(id => {
    const c = CHARACTERS[id]
    return `<label class="choice"><input class="hidden" type="radio" name="char" value="${id}"${id === settings.char ? ' checked' : ''}>${face(id)}<span><span class="name">${c.name}</span><small>${c.tagline}</small></span></label>`
  }).join(''))
  $('roster').addEventListener('change', e => { settings.char = (e.target as HTMLInputElement).value as CharId; start('menu') })
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name=match]')) input.checked = input.value === settings.match
  $('modes').addEventListener('change', e => { settings.match = (e.target as HTMLInputElement).value as Mode; start('menu') })
  $('pause').innerHTML = icon('pause', 24)
  $('zoom-in').innerHTML = icon('plus', 24)
  $('zoom-out').innerHTML = icon('minus', 24)

  const click = (id: string, run: () => void) => $(id).addEventListener('click', e => { unlock(); run(); (e.currentTarget as HTMLElement).blur() })
  click('play', () => start('play'))
  click('open-settings', openSettings)
  click('open-how', showHow)
  click('close-how', () => $<HTMLDialogElement>('how').close())
  click('pause', openSettings)
  click('zoom-in', () => setZoom(settings.zoom * 1.2))
  click('zoom-out', () => setZoom(settings.zoom / 1.2))
  click('resume', () => $<HTMLDialogElement>('settings').close())
  click('quit', () => { $<HTMLDialogElement>('settings').close(); start('menu') })
  click('again', () => { $<HTMLDialogElement>('result').close(); start('play') })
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

  // Dùng mã phím vật lý, nên bộ gõ tiếng Việt không làm hỏng W A S D
  addEventListener('keydown', e => {
    if (mode !== 'play' || paused || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.code === 'Escape') { e.preventDefault(); openSettings(); return }
    if (e.code in MOVES) held.add(e.code)
    else if (e.code === 'Space') { if (!e.repeat) jump = true }
    else if (e.code in KEYS) {
      if (!e.repeat) queued = KEYS[e.code]!
      if (KEYS[e.code] === 3) hold = true
    }
    else return
    e.preventDefault()
  })
  addEventListener('keyup', e => { held.delete(e.code); if (KEYS[e.code] === 3) hold = false })
  addEventListener('blur', () => { held.clear(); hold = false })
  for (const up of ['pointerup', 'pointercancel']) addEventListener(up, () => { hold = false })
  document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'play') openSettings() })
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
  view.render(state, before, clock / DT, paused ? 0 : dt, mode === 'menu' ? null : 0)
  updateHud()
  updateTags()
}

try {
  view = await View.create($<HTMLCanvasElement>('stage'))
  view.resize(innerWidth, innerHeight)
  wire()
  start('menu')
  if (import.meta.env.DEV) Object.assign(window, { pp: { get state() { return state }, get mode() { return mode }, get paused() { return paused }, get match() { return match }, view } })
  requestAnimationFrame(t => { last = t; frame(t) })
} catch (error) {
  console.error(error)
  $('fatal').textContent = 'Không mở được trò chơi. Trình duyệt cần bật WebGL 2; hãy thử bản mới của Edge, Chrome hoặc Firefox.'
  $('fatal').hidden = false
}
