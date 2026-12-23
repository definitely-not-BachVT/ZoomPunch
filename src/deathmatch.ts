// Luật Deathmatch: hồi sinh, tính điểm, hết giờ. Chạy sau mỗi bước của sim.ts, không biết gì về hình ảnh.
import { isSafe } from './arena.ts'
import { CHARACTERS, MODES } from './data.ts'
import { createFighter, DT, snap8, type State } from './sim.ts'

export const RULES = {
  time: 180,
  respawn: 2,
  /** Miễn đẩy chừng này giây kể từ lúc đáp xuống. */
  shield: 1.5,
  /** Đẩy trúng trong khoảng này trước khi rơi thì mới được tính. */
  credit: 5,
  /** Hai mạng cách nhau dưới chừng này giây là liên tiếp. */
  multi: 4,
}
export const POINTS = { kill: 100, assist: 50, self: -50, firstBlood: 50, revenge: 50, shutdown: 50, double: 50, triple: 100, quad: 150, streak3: 50, streak5: 100 }
export type Bonus = 'firstBlood' | 'revenge' | 'shutdown' | 'double' | 'triple' | 'quad' | 'streak3' | 'streak5'

export type Player = {
  score: number
  kills: number
  assists: number
  deaths: number
  /** Số mạng từ lần chết gần nhất, và chuỗi dài nhất trận. */
  streak: number
  best: number
  /** Còn bao lâu nữa hồi sinh; 0: đang trên sàn. */
  respawn: number
  /** Người vừa hạ mình, để tính Revenge. */
  killedBy: number | null
  /** Số mạng liên tiếp và lúc hạ người gần nhất. */
  multi: number
  lastKill: number
  /** Lần cuối mỗi người đẩy trúng mình, theo số thứ tự. */
  hitAt: (number | null)[]
}

/** Một người vừa rơi. killer null: tự rơi. */
export type News = { victim: number; killer: number | null; assists: number[]; bonuses: Bonus[] }

export type Match = {
  players: Player[]
  left: number
  /** Hết giờ mà hạng nhất bằng điểm: đấu tới khi có người dẫn trước. */
  overtime: boolean
  over: boolean
  /** Tin của bước vừa rồi. */
  news: News[]
  /** Những người vừa hồi sinh trong bước vừa rồi. */
  spawned: number[]
}

export function createDeathmatch(count: number): Match {
  return {
    players: Array.from({ length: count }, () => ({
      score: 0, kills: 0, assists: 0, deaths: 0, streak: 0, best: 0, respawn: 0, killedBy: null, multi: 0, lastKill: -99, hitAt: Array<null>(count).fill(null),
    })),
    left: RULES.time, overtime: false, over: false, news: [], spawned: [],
  }
}

/** Số thứ tự người chơi theo hạng; bằng điểm thì xét hạ gục, rồi ít chết hơn. */
export const ranking = (m: Match): number[] =>
  m.players.map((_, i) => i).sort((a, b) => {
    const [p, q] = [m.players[a]!, m.players[b]!]
    return q.score - p.score || q.kills - p.kills || p.deaths - q.deaths
  })

export function advance(m: Match, s: State): void {
  m.news = []
  m.spawned = []
  if (m.over) return
  for (const e of s.events) if (e.type === 'hit') m.players[e.who]!.hitAt[e.by] = s.t

  // Hai người hạ nhau cùng lúc thì cả hai đều được tính: xét theo tình hình trước bước này
  const falls = s.events.flatMap(e => (e.type === 'fall' ? [e.who] : []))
  const streaks = m.players.map(p => p.streak)
  const quiet = m.players.every(p => p.kills === 0)
  for (const victim of falls) m.news.push(score(m, s.t, victim, streaks[victim]!, quiet))
  for (const victim of falls) {
    const p = m.players[victim]!
    p.deaths++
    p.killedBy = m.news.find(n => n.victim === victim)!.killer ?? p.killedBy
    p.streak = 0
    p.respawn = RULES.respawn
    p.hitAt.fill(null)
  }

  m.players.forEach((p, i) => {
    if (p.respawn <= 0 || falls.includes(i)) return
    p.respawn = Math.max(0, p.respawn - DT)
    if (p.respawn > 1e-9) return
    p.respawn = 0
    respawn(s, i)
    m.spawned.push(i)
  })

  m.left = Math.max(0, m.left - DT)
  if (m.left > 1e-9) return
  m.left = 0
  const top = Math.max(...m.players.map(p => p.score))
  m.over = m.players.filter(p => p.score === top).length === 1
  m.overtime = !m.over
}

function score(m: Match, t: number, victim: number, streak: number, quiet: boolean): News {
  const v = m.players[victim]!
  const recent = v.hitAt.flatMap((at, i) => (at !== null && i !== victim && t - at <= RULES.credit ? [{ i, at }] : [])).sort((a, b) => b.at - a.at)
  const killer = recent[0]?.i ?? null
  if (killer === null) {
    v.score += POINTS.self
    return { victim, killer, assists: [], bonuses: [] }
  }
  const assists = recent.slice(1).map(r => r.i)
  for (const i of assists) { m.players[i]!.assists++; m.players[i]!.score += POINTS.assist }

  const k = m.players[killer]!
  k.kills++
  k.streak++
  k.best = Math.max(k.best, k.streak)
  k.multi = t - k.lastKill < RULES.multi ? k.multi + 1 : 1
  k.lastKill = t
  const bonuses: Bonus[] = []
  if (quiet) bonuses.push('firstBlood')
  if (k.multi > 1) bonuses.push(k.multi === 2 ? 'double' : k.multi === 3 ? 'triple' : 'quad')
  if (k.killedBy === victim) { bonuses.push('revenge'); k.killedBy = null }
  if (streak >= 3) bonuses.push('shutdown')
  if (k.streak === 3) bonuses.push('streak3')
  if (k.streak === 5) bonuses.push('streak5')
  k.score += POINTS.kill + bonuses.reduce((sum, b) => sum + POINTS[b], 0)
  return { victim, killer, assists, bonuses }
}

/** Thả xuống từ trên cao ở chỗ xa mọi người nhất, cách mép ít nhất 3 ô. Giữ thời gian hồi chiêu. */
function respawn(s: State, i: number): void {
  const { cols, rows } = MODES[s.mode]
  const others = s.f.filter((f, n) => n !== i && !f.falling)
  let best = { x: cols / 2, z: rows / 2, d: -1 }
  for (let x = 3.5; x < cols - 3; x++) for (let z = 3.5; z < rows - 3; z++) {
    if (!isSafe(s.arena, x, z)) continue
    const d = Math.min(99, ...others.map(o => Math.hypot(o.x - x, o.z - z)))
    if (d > best.d) best = { x, z, d }
  }
  const old = s.f[i]!
  const f = createFighter(old.char, best.x, best.z, 1)
  ;[f.fx, f.fz] = snap8(cols / 2 - best.x, rows / 2 - best.z)
  f.cds = [...old.cds]
  f.y = 5
  f.vy = 0
  f.shield = Math.sqrt((2 * f.y) / CHARACTERS[f.char].g) + RULES.shield
  s.f[i] = f
}
