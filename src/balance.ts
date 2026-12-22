// Cho máy đấu máy để đo cân bằng: `npm run balance`
import { CHARACTERS, type CharId } from './data.ts'
import { createBot, rng } from './bot.ts'
import { createState, step } from './sim.ts'

const GAMES = 300
const LIMIT = 300 // giây
const IDS = Object.keys(CHARACTERS) as CharId[]

for (const a of IDS) for (const b of IDS.slice(IDS.indexOf(a))) {
  let wins = 0, draws = 0, unfinished = 0, byUlt = 0
  const times: number[] = []
  for (let g = 0; g < GAMES; g++) {
    // Đổi bên mỗi ván
    const flip = g % 2 === 1
    const random = rng(g + 1)
    const s = flip ? createState(b, a) : createState(a, b)
    const bots = [createBot(0, random), createBot(1, random)] as const
    let last = 0
    while (s.winner === null && s.t < LIMIT) {
      step(s, [bots[0](s), bots[1](s)])
      for (const e of s.events) if (e.type === 'hit') last = e.slot
    }
    if (s.winner === null) { unfinished++; continue }
    times.push(s.t)
    if (last === 3) byUlt++
    if (s.winner === 'draw') draws++
    else if ((s.winner === 0) !== flip) wins++
  }
  times.sort((x, y) => x - y)
  const at = (q: number) => times[Math.floor(q * times.length)]?.toFixed(0) ?? '-'
  const pct = (n: number) => `${Math.round((100 * n) / GAMES)}%`
  console.log(`${CHARACTERS[a].name} gặp ${CHARACTERS[b].name}: ${CHARACTERS[a].name} thắng ${pct(wins)}, hòa ${pct(draws)}, quá ${LIMIT} giây ${pct(unfinished)}; dài ${at(0.1)}/${at(0.5)}/${at(0.9)} giây (10/50/90%); đòn cuối là Ult ${pct(byUlt)}`)
}
