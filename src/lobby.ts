// Giao diện online: tạo phòng, nhập mã, phòng chờ, báo mất mạng, đấu lại. Phần nối mạng nằm ở room.ts.
import { sound, unlock } from './audio.ts'
import { CHARACTERS, type CharId } from './data.ts'
import { face } from './deathmatch-ui.ts'
import { ICONS } from './icons.ts'
import type { Session } from './net.ts'
import { CODE } from './room-codes.ts'
import { newCode, newKey, Room, type End } from './room.ts'

/** Những việc của trò chơi mà phòng chờ cần gọi. */
type Game = {
  readonly inMenu: boolean
  readonly char: CharId
  choose: (char: CharId) => void
  /** Số sinh mặt sàn cho ván mới; null: sàn cố định. */
  seed: () => number | null
  play: (session: Session) => void
  /** Về màn hình chính nhưng không rời phòng. */
  menu: () => void
  /** Trận dừng giữa chừng: đứng yên, nhường chỗ cho bảng báo. */
  halt: () => void
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const dialog = (id: string) => $<HTMLDialogElement>(id)
const icon = (name: string, size: number) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`

const REFUSED: Partial<Record<End, string>> = {
  missing: 'Không có phòng nào mang mã này. Xem lại mã, hoặc nhờ bạn gửi lại link.',
  full: 'Phòng này đã đủ hai người. Nhờ bạn tạo phòng khác.',
}
const why = (end: End, playing: boolean): [title: string, text: string] => {
  if (end === 'left') return playing ? ['Đối thủ đã rời trận', 'Bạn thắng ván này.'] : ['Đối thủ đã rời phòng', 'Tạo phòng mới rồi gửi link cho bạn của bạn.']
  // Đang đấu mà quay lại thấy hết chỗ, hết phòng: đối thủ đã hết giờ chờ mình
  if (end === 'lost' || (playing && REFUSED[end])) return playing ? ['Bạn thua vì mất mạng', 'Đối thủ thắng ván này.'] : ['Bạn mất mạng quá lâu', 'Phòng đã đóng.']
  if (end === 'split') return ['Trận bị dừng', 'Hai máy không khớp nhau nên ván này không tính.']
  if (end === 'version') return ['Hai máy khác bản game', 'Cả hai tải lại trang rồi vào phòng mới.']
  if (end === 'replaced') return ['Phòng đang mở ở thẻ khác', 'Chơi tiếp ở thẻ đó.']
  return ['Máy chủ đã ngắt kết nối', 'Tạo phòng mới để chơi tiếp.']
}

/** Ghế của mình trong phòng, nhớ theo thẻ để tải lại trang vẫn vào đúng chỗ. */
type Seat = { code: string; me: 0 | 1; key: string }
const STORE = 'propunch-room'
function remembered(code: string): Seat | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(STORE) ?? 'null') as Seat | null
    return s?.code === code && (s.me === 0 || s.me === 1) && typeof s.key === 'string' ? s : null
  } catch { return null }
}
function remember(seat: Seat | null): void {
  history.replaceState(null, '', seat ? `#${seat.code}` : location.pathname + location.search)
  try {
    if (seat) sessionStorage.setItem(STORE, JSON.stringify(seat))
    else sessionStorage.removeItem(STORE)
  } catch { /* không lưu được thì tải lại trang sẽ mất chỗ */ }
}

/** Mã người chơi gõ hoặc dán vào; dán cả link cũng được. */
const readCode = (text: string): string => text.toUpperCase().split('#').pop()!.replace(/[^A-Z0-9]/g, '')

export function createLobby(game: Game) {
  let room: Room | null = null
  let seat: Seat | null = null
  let shown: 'lobby' | 'join' | 'result' | null = null

  function show(id: typeof shown): void {
    shown = id
    for (const other of ['lobby', 'join', 'result']) if (other !== id) dialog(other).close()
    if (id && !dialog(id).open) dialog(id).showModal()
  }

  function open(next: Seat): void {
    leave()
    seat = next
    remember(next)
    // onEnd có thể tới từ phòng cũ, nên chỉ nghe phòng đang mở
    const mine: Room = new Room({
      ...next, url: location.origin.replace('http', 'ws'), build: import.meta.env.BUILD as string,
      onChange: () => { if (mine === room) render() },
      onStart: s => { game.play(s); show(null) },
      onEnd: (end, playing) => { if (mine === room) ended(end, playing) },
    })
    room = mine
    room.pick(game.char)
    show('lobby')
    render()
  }

  const create = () => open({ code: newCode(), me: 0, key: newKey() })
  function join(code: string): void {
    if (!CODE.test(code)) return ask(code, 'Mã phòng có 6 chữ và số, không có 0, O, 1, I, L.')
    open(remembered(code) ?? { code, me: 1, key: newKey() })
  }

  function leave(): void {
    const old = room
    room = null
    if (!old) return
    old.leave()
    remember(null)
  }

  function ended(end: End, playing: boolean): void {
    remember(null)
    if (end === 'taken') return create() // trùng mã với phòng khác
    const refused = REFUSED[end]
    if (refused && !playing) { game.menu(); return ask(seat!.code, refused) }
    if (!playing && !game.inMenu) return renderResult() // ván đã xong rồi mới có người đi: giữ nguyên bảng kết quả
    if (playing) {
      game.halt()
      if (end === 'left') sound.win()
      else sound.lose()
    }
    const [title, text] = why(end, playing)
    $('result').classList.remove('wide')
    $('result-table').replaceChildren()
    $('result-title').textContent = title
    $('result-text').textContent = text
    show('result')
    renderResult()
    $('result-note').hidden = true
  }

  function ask(code = '', error = ''): void {
    const input = $<HTMLInputElement>('join-code')
    input.value = code
    $('join-error').textContent = error
    $('join-error').hidden = !error
    input.setAttribute('aria-invalid', String(!!error))
    show('join')
    input.focus()
  }

  function seatHtml(who: string, char: CharId | null, empty: string, status: string, ready: boolean): string {
    if (!char) return `<div class="seat empty"><b>Ghế trống</b><span>${empty}</span></div>`
    return `<div class="seat"><i>${who}</i>${face(char)}<b>${CHARACTERS[char].name}</b><span${ready ? ' class="ok"' : ''}>${ready ? icon('check', 20) : ''}${status}</span></div>`
  }

  function render(): void {
    if (!room || room.ended) return
    if (shown !== 'lobby') return renderResult()
    const { linked, here, mineReady, theirsReady, theirChar, stuck } = room
    const host = seat!.me === 0
    const inviting = host && !theirChar
    $('lobby-title').textContent = inviting ? 'Mời bạn vào phòng' : !host && !linked && !theirChar ? 'Đang vào phòng…' : 'Phòng chờ'
    $('lobby-code').innerHTML = [...seat!.code].map(c => `<b>${c}</b>`).join('')
    $('lobby-code').setAttribute('aria-label', `Mã phòng ${[...seat!.code].join(' ')}`)
    $('lobby-help').hidden = !inviting || stuck
    const error = stuck ? 'Không vào được máy chủ online. Có thể mạng của bạn đang yếu, hoặc máy chủ đã hết lượt chơi hôm nay. Game vẫn đang thử lại.' : ''
    if ($('lobby-error').textContent !== error) $('lobby-error').textContent = error
    $('lobby-error').hidden = !stuck
    const html = seatHtml('Bạn', game.char, '', !linked ? 'Đang nối mạng…' : mineReady ? 'Sẵn sàng' : 'Chưa sẵn sàng', linked && mineReady)
      + '<div class="vs" aria-hidden="true">VS</div>'
      + seatHtml('Đối thủ', theirChar, host ? 'Chờ bạn của bạn vào' : 'Chờ chủ phòng quay lại', !here ? 'Đang mất mạng' : theirsReady ? 'Sẵn sàng' : 'Chưa sẵn sàng', here && theirsReady)
    if ($('seats').innerHTML !== html) $('seats').innerHTML = html
    const pick = $<HTMLFieldSetElement>('pick')
    pick.hidden = inviting
    pick.disabled = mineReady
    pick.querySelector<HTMLInputElement>(`[value=${game.char}]`)!.checked = true
    $('share').hidden = !inviting
    $<HTMLButtonElement>('share').disabled = !linked // phòng chưa có thật thì đừng gửi link
    const ready = $<HTMLButtonElement>('ready')
    ready.hidden = inviting
    ready.disabled = mineReady || !here
    ready.textContent = mineReady ? 'Đang chờ đối thủ…' : 'Sẵn sàng'
  }

  /** Các nút của bảng kết quả; không phải online thì trả về như cũ. */
  function renderResult(): void {
    const again = $<HTMLButtonElement>('again')
    const live = room && !room.ended ? room : null
    const waiting = live?.mineReady ?? false
    again.textContent = waiting ? 'Đang chờ đối thủ…' : room?.ended ? 'Tạo phòng mới' : 'Đấu lại'
    again.disabled = live ? waiting || !live.here : false
    $('change').hidden = !live
    $<HTMLButtonElement>('change').disabled = waiting // đã sẵn sàng thì đối thủ có thể vào trận bất cứ lúc nào
    $('home').textContent = live ? 'Rời phòng' : 'Về màn hình chính'
    const note = !room ? '' : room.ended ? why(room.ended, false)[0] : !room.here ? 'Đối thủ không còn trong phòng.' : room.theirsReady ? 'Đối thủ muốn đấu lại!' : ''
    $('result-note').textContent = note
    $('result-note').hidden = !note
  }

  function ready(): void {
    unlock() // khách vào bằng link có khi chỉ bấm mỗi nút này
    room!.ready(game.char, game.seed())
    render()
    if (shown === 'lobby') $('lobby').focus() // nút vừa bấm bị khóa, đừng để tiêu điểm nhảy sang Rời phòng
    else if (!game.inMenu) $('result').focus()
  }
  function again(): void {
    if (room && !room.ended) return ready()
    game.menu()
    create()
  }

  async function share(): Promise<void> {
    const url = `${location.origin}${location.pathname}#${seat!.code}`
    const label = $('share-label')
    if (phone) return navigator.share({ title: 'ProPunch', text: 'Vào đấu với mình!', url }).catch(() => {}) // người chơi đóng bảng chia sẻ
    try {
      await navigator.clipboard.writeText(url)
      label.textContent = 'Đã chép'
      setTimeout(() => { label.textContent = 'Chép link' }, 2000)
    } catch { $('lobby-help').textContent = `Trình duyệt không cho chép. Gửi link này: ${url}` }
  }

  let bar = ''
  /** Gọi mỗi khung hình: báo ai đang vắng và còn mấy giây. */
  function update(): void {
    const away = game.inMenu ? null : room?.away
    const html = !away ? '' : `<b aria-hidden="true">${away.left}</b><div>` + (away.me
      ? '<strong>Bạn mất mạng</strong><span>Đang nối lại. Hết giờ thì bạn thua</span>'
      : `<strong>${room!.here ? 'Đang chờ đối thủ' : 'Đối thủ mất mạng'}</strong><span>Hết giờ thì bạn thắng</span>`) + '</div>'
    if (html === bar) return
    bar = html
    $('link').innerHTML = html
    $('link').hidden = !html
  }

  const phone = matchMedia('(pointer: coarse)').matches && 'share' in navigator
  $('share').innerHTML = `${icon('link', 24)}<span id="share-label" aria-live="polite">${phone ? 'Gửi link' : 'Chép link'}</span>`
  $('pick').insertAdjacentHTML('beforeend', Object.values(CHARACTERS).map(c => `<label class="choice"><input class="hidden" type="radio" name="pick" value="${c.id}">${face(c.id)}<span class="name">${c.name}</span></label>`).join(''))
  $('pick').addEventListener('change', e => {
    game.choose((e.target as HTMLInputElement).value as CharId)
    room?.pick(game.char)
    render()
  })
  $('share').addEventListener('click', () => void share())
  $('ready').addEventListener('click', ready)
  $('lobby-leave').addEventListener('click', () => { leave(); show(null) })
  $('change').addEventListener('click', () => { game.menu(); show('lobby'); render() })
  $('join-form').addEventListener('submit', e => { e.preventDefault(); join(readCode($<HTMLInputElement>('join-code').value)) })
  $('join-code').addEventListener('input', () => { $('join-error').hidden = true; $('join-code').removeAttribute('aria-invalid') })
  $('join-cancel').addEventListener('click', () => show(null))
  dialog('lobby').addEventListener('cancel', e => e.preventDefault()) // lỡ bấm Esc thì không mất phòng
  dialog('lobby').addEventListener('close', () => { if (shown === 'lobby' && !dialog('lobby').open) { leave(); shown = null } })

  /** Mở trang bằng link mời, hoặc tải lại trang khi đang trong phòng. */
  function fromLink(): void {
    const code = readCode(location.hash)
    if (code && code !== (room && !room.ended ? seat?.code : '')) { game.menu(); join(code) }
  }
  addEventListener('hashchange', fromLink)

  return { get room() { return room }, create, ask, leave, again, update, fromLink, renderResult }
}
