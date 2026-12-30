// Màn hình Deathmatch: bảng điểm, dòng diễn biến, chữ lớn, đếm ngược hồi sinh, bảng hạng. Luật nằm ở deathmatch.ts.
import { sound } from './audio.ts'
import { CHARACTERS, type CharId } from './data.ts'
import { POINTS, ranking, RULES, type Bonus, type Match, type News } from './deathmatch.ts'
import { assetUrl, COLORS } from './render.ts'

const $ = (id: string) => document.getElementById(id)!

/** Theo thứ tự trong trận. Mỗi người một ký hiệu riêng, để phân biệt mà không cần nhìn màu. */
export const PEOPLE = [
  { name: 'Bạn', shape: '<circle cx="12" cy="12" r="9"/>' },
  { name: 'Mít', shape: '<path d="M12 3L22 21H2Z"/>' },
  { name: 'Xoài', shape: '<path d="M3 3H21V21H3Z"/>' },
  { name: 'Ổi', shape: '<path d="M12 1L23 12L12 23L1 12Z"/>' },
]
const LABEL: Record<Bonus, string> = {
  firstBlood: 'First blood', revenge: 'Revenge', shutdown: 'Chặn chuỗi', double: 'Double', triple: 'Triple', quad: 'Quad', streak3: 'Đang hăng', streak5: 'Bất khả ngăn cản',
}
/** Được nhiều khoản cùng lúc thì chữ lớn lấy khoản đứng trước. */
const LOUDEST: Bonus[] = ['quad', 'triple', 'double', 'firstBlood', 'streak5', 'revenge', 'streak3', 'shutdown']
const FACE: Record<CharId, string> = { bong: '#f9dc93', loxo: '#bfe3e6', ta: '#efb3a6', muc: '#ffd3e0', prince: '#cfe3b4' }

export const face = (id: CharId) => `<img class="face" alt="" src="${assetUrl(`${id}-face`)}" style="background: ${FACE[id]}">`
export const sign = (i: number, size: number) => `<svg class="sign" aria-hidden="true" width="${size}" height="${size}" viewBox="-1 -1 26 26" fill="${COLORS[i]}" stroke="#2b2a33" stroke-width="3" stroke-linejoin="round">${PEOPLE[i]!.shape}</svg>`
const person = (i: number) => sign(i, 14) + PEOPLE[i]!.name
const signed = (points: number) => (points < 0 ? `−${-points}` : `+${points}`)

let shown = ''
export function resetScreen(): void {
  shown = ''
  $('feed').replaceChildren()
  $('shout').replaceChildren()
  $('respawn').hidden = true
}

/** Gọi mỗi khung hình; chỉ đụng tới trang khi có gì đổi. */
export function updateScreen(m: Match): void {
  const order = ranking(m)
  const seconds = Math.ceil(m.left)
  const wait = Math.ceil(m.players[0]!.respawn)
  const now = [seconds, m.overtime, wait, ...order, ...m.players.map(p => p.score)].join()
  if (now === shown) return
  shown = now
  const clock = $('clock')
  clock.textContent = m.overtime ? 'Đấu thêm' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  clock.className = m.overtime ? 'late extra' : seconds <= 10 ? 'late' : ''
  $('score').innerHTML = order.map(i => `<li${i ? '' : ' class="you"'}>${sign(i, 15)}${PEOPLE[i]!.name}<b>${m.players[i]!.score}</b></li>`).join('')
  $('respawn').hidden = wait === 0 || m.over
  $('respawn').firstElementChild!.textContent = String(wait)
}

export function showNews(news: readonly News[]): void {
  const gains: string[] = []
  const bonuses: Bonus[] = []
  let kills = 0
  for (const n of news) {
    const line = document.createElement('p')
    const note = LOUDEST.find(b => n.bonuses.includes(b))
    line.innerHTML = n.killer === null ? `${person(n.victim)} <em>tự rơi</em>` : `${person(n.killer)} <i>hạ</i> ${person(n.victim)}${note ? ` <em>${LABEL[note]}</em>` : ''}`
    $('feed').append(line)
    while ($('feed').childElementCount > 4) $('feed').firstElementChild!.remove()
    setTimeout(() => line.remove(), 6000)

    if (n.victim === 0) $('respawn').lastElementChild!.innerHTML = n.killer === null ? 'Bạn tự rơi' : `${person(n.killer)} vừa hạ bạn`
    if (n.killer === 0) {
      kills++
      bonuses.push(...n.bonuses)
      gains.push(`Hạ gục ${signed(POINTS.kill)}`, ...n.bonuses.map(b => `${LABEL[b]} ${signed(POINTS[b])}`))
    } else if (n.assists.includes(0)) gains.push(`Hỗ trợ ${signed(POINTS.assist)}`)
    else if (n.victim === 0 && n.killer === null) gains.push(`Tự rơi ${signed(POINTS.self)}`)
  }
  if (!gains.length) return
  const best = LOUDEST.find(b => bonuses.includes(b))
  const title = best ? LABEL[best] : kills ? 'Hạ gục' : ''
  const el = document.createElement('div')
  el.innerHTML = `${title ? `<strong>${title}!</strong>` : ''}<p>${gains.map(g => `<span>${g}</span>`).join('')}</p>`
  $('shout').replaceChildren(el)
  setTimeout(() => el.remove(), 1800)
  if (!kills) return
  if (best === 'double' || best === 'triple' || best === 'quad') sound.multi({ double: 2, triple: 3, quad: 4 }[best])
  else if (best === 'firstBlood') sound.firstBlood()
  else if (best === 'revenge') sound.revenge()
  else sound.kill()
}

export function rankingHtml(m: Match, chars: readonly CharId[]): string {
  const rows = ranking(m).map((i, n) => {
    const p = m.players[i]!
    return `<tr${i ? '' : ' class="you"'}><td>${n + 1}</td><th scope="row" class="who"><div>${face(chars[i]!)}${sign(i, 20)}<span>${PEOPLE[i]!.name}<small>${CHARACTERS[chars[i]!].name}</small></span></div></th>`
      + [p.kills, p.assists, p.deaths, p.best, p.score].map(v => `<td>${v}</td>`).join('') + '</tr>'
  })
  return `<table><thead><tr><th colspan="2">Người chơi</th><th>Hạ gục</th><th>Hỗ trợ</th><th>Chết</th><th>Chuỗi dài nhất</th><th>Điểm</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
}

export function pointsHtml(): string {
  const rows: [string, string, number][] = [
    ['Hạ gục', `Đẩy trúng cuối cùng, trong ${RULES.credit} giây trước khi rơi`, POINTS.kill],
    ['Hỗ trợ', `Cũng đẩy trúng người đó trong ${RULES.credit} giây ấy`, POINTS.assist],
    ['First blood', 'Mạng đầu tiên của trận', POINTS.firstBlood],
    ['Revenge', 'Hạ đúng người vừa hạ bạn', POINTS.revenge],
    ['Tự rơi', `Không ai đẩy trong ${RULES.credit} giây`, POINTS.self],
    ['Double', `2 mạng, cách nhau dưới ${RULES.multi} giây`, POINTS.double],
    ['Triple', '3 mạng liên tiếp', POINTS.triple],
    ['Quad', 'Từ mạng thứ 4 liên tiếp', POINTS.quad],
    ['Đang hăng', '3 mạng mà chưa chết', POINTS.streak3],
    ['Bất khả ngăn cản', '5 mạng mà chưa chết', POINTS.streak5],
    ['Chặn chuỗi', 'Hạ người đang có chuỗi từ 3 mạng', POINTS.shutdown],
  ]
  return `<h3>Điểm trong Deathmatch</h3><dl>${rows.map(([a, b, p]) => `<div><dt>${a}</dt><dd>${b}</dd><dd${p < 0 ? ' class="minus"' : ''}>${signed(p)}</dd></div>`).join('')}</dl>`
}
