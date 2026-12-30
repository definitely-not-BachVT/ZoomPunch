// Mọi con số cân bằng nằm ở đây. Đơn vị: ô và giây.
export type CharId = 'bong' | 'loxo' | 'ta' | 'muc' | 'prince'
export type Slot = 0 | 1 | 2 | 3 // 0 đánh thường, 1 và 2 kỹ năng cơ bản, 3 Ult

/** Đòn này làm gì người đang vận chiêu: không gì cả, ép tung ngay, hay hủy hẳn. */
export type Interrupt = 'none' | 'force' | 'cancel'

/**
 * melee: vùng hình quạt trước mặt. line: đường thẳng. dash: lao tới, chạm ai thì trúng.
 * throw: tóm người gần nhất trước mặt, quăng ra sau lưng. leap: nhảy tới chỗ đã khóa. channel: hút rồi bung. spin: xoay búa rồi bổ xuống một dải.
 * punch: giữ để nén, thả ra là đấm thẳng. haste: tự tăng tốc. toss: ném một vật bay thẳng, trúng người đầu tiên thì dừng.
 * dance: nhảy lên ngọn đinh ba cắm phía trước rồi đáp xuống. empower: mấy đòn đánh thường tiếp theo lấy lực và tầm của chiêu này.
 * flag: cắm cờ xa range ô, xem FLAG. guard: tự mặc giáp, xem GUARD. drag: chỉ dùng được khi cờ của mình trong range; kéo mình và người cản đường về cờ, rồi dậm sập vòng ô quanh đó, xem QUAKE.
 */
export type Kind = 'melee' | 'line' | 'dash' | 'throw' | 'leap' | 'channel' | 'spin' | 'punch' | 'haste' | 'toss' | 'dance' | 'empower' | 'flag' | 'guard' | 'drag'

export type Skill = {
  id: string
  name: string
  /** Tên ngắn trên nút, khi tên đầy đủ quá dài. */
  label?: string
  desc: string
  kind: Kind
  interrupt: Interrupt
  cd: number
  /** Thời gian diễn hoạt cảnh, xong là ra đòn ngay. */
  windup: number
  /** Thời gian ra đòn, lao, nhảy hoặc vận. */
  active: number
  power: number
  /** Góc hất lên, độ. */
  angle: number
  range: number
  /** Nửa bề rộng (line, dash, spin, punch, toss, drag). */
  half?: number
  /** spin, punch: vùng trúng dài chừng này nếu thả ngay, giữ đủ lâu thì dài bằng range. */
  short?: number
  /** Giữ chừng này giây là đầy; không có thì bằng active. */
  full?: number
  /** Riêng spin: từ lúc thả phím tới lúc búa chạm sàn, giây. Hướng đã khóa. */
  drop?: number
  /** Riêng spin: búa quét quanh người, mỗi vòng trúng mỗi người một lần, tính như đánh thường. */
  sweep?: { range: number; power: number; every: number }
  /** Hất sang bên thay vì tới trước. */
  sideways?: boolean
  /** Tốc độ hút ở rìa (channel) hoặc tốc độ bay (toss), tốc độ kéo (drag), ô/giây. */
  speed?: number
  /** Tốc độ hút ở tâm (channel). */
  core?: number
  /** Lực còn lại ở rìa, giảm đều từ tâm ra. Không có thì theo RIM. */
  rim?: number
  /** Bị giật lùi chừng này ô khi ra đòn. */
  recoil?: number
  /** Lực khi bung hoặc bổ, theo phần đã vận 0–1: thả phím sớm hay bị ép tung đều tính như nhau. Riêng từng chiêu. */
  early?: (done: number) => number
  /** Riêng dance: cú đáp làm chậm người trong range chừng time giây, không đẩy. */
  splash?: { range: number; time: number; speed: number }
  /** Đáp lệch khỏi chỗ cắm chừng này ô, theo phím đang giữ. */
  side?: number
  /** Riêng empower: cho mấy đòn, và để lâu quá chừng này giây thì mất. */
  blows?: { count: number; time: number }
  self?: 'unstoppable' | 'heavy'
  /** Miễn đẩy bao nhiêu giây đầu; không có thì suốt lúc ra chiêu. */
  immune?: number
}

export type Character = {
  id: CharId
  name: string
  tagline: string
  /** Cân nặng, độ cao nảy, tốc độ rơi, độ bám, tốc độ di chuyển. */
  m: number
  h: number
  g: number
  mu: number
  speed: number
  /** Thời gian lún trên bạt trước khi bật lên lại, giây. */
  dwell: number
  /** Độ lõm của bạt khi đáp, chỉ là hình ảnh. */
  dent: number
  dust: 1 | 2 | 3
  skills: [Skill, Skill, Skill, Skill]
}

const HIT = 0.08
const ULT_CD = 20
/** Cờ của Prince cắm xa chừng này ô; phải đứng trong 3/4 quãng đó mới kéo về được. */
const FLAG_REACH = 8

export const CHARACTERS: Record<CharId, Character> = {
  bong: {
    id: 'bong', name: 'Bông', tagline: 'Nhẹ, nảy cao, dễ văng xa',
    m: 0.92, h: 1.6, g: 16, mu: 0.65, speed: 2.6, dwell: 0.04, dent: 0.08, dust: 1,
    skills: [
      { id: 'phuibong', name: 'Phủi bông', desc: 'Thò tay bông ra phủi.', kind: 'melee', interrupt: 'none', cd: 1 / 0.9, windup: 0.15, active: HIT, power: 0.4, angle: 0, range: 1.3 },
      { id: 'daibac', name: 'Đại bác không khí', desc: 'Lôi khẩu đại bác to hơn cả người ra rồi khai hỏa: cột khí thẳng 5 ô. Bông bị giật lùi nửa ô.', kind: 'line', interrupt: 'force', cd: 4, windup: 0.45, active: 0.15, power: 4, angle: 10, range: 5, half: 0.9, recoil: 0.5 },
      { id: 'luotmay', name: 'Lướt không khí', desc: 'Bẹp người lấy đà rồi trượt 3,5 ô, hất người trên đường lướt sang bên.', kind: 'dash', interrupt: 'force', cd: 4, windup: 0.2, active: 0.35, power: 4, angle: 20, range: 3.5, half: 0.75, sideways: true },
      { id: 'matbao', name: 'Mắt Bão', desc: 'Giữ phím để hút đối thủ trong 4 ô, thả ra là bung. Giữ càng lâu (tối đa 5 giây) và đối thủ càng gần thì đẩy càng mạnh. Chỉ 2 giây đầu là không ai ngăn được.', kind: 'channel', interrupt: 'force', cd: ULT_CD, power: 6.5, windup: 0.8, active: 5, angle: 15, range: 4, rim: 0.3, speed: 1.5, core: 4.5, self: 'unstoppable', immune: 2, early: done => 0.25 + 0.75 * done },
    ],
  },
  loxo: {
    id: 'loxo', name: 'Lò Xo', tagline: 'Cân bằng, dễ làm quen',
    m: 1, h: 1.2, g: 20, mu: 0.55, speed: 2.2, dwell: 0.07, dent: 0.12, dust: 2,
    skills: [
      { id: 'cungdau', name: 'Cụng đầu', desc: 'Gập lò xo rồi bật đầu tới.', kind: 'melee', interrupt: 'none', cd: 1 / 0.75, windup: 0.2, active: HIT, power: 0.5, angle: 0, range: 1.3 },
      { id: 'damloxo', name: 'Đấm lò xo', desc: 'Giữ phím để nén lò xo, thả ra là đấm. Nén càng lâu (tối đa 1 giây) thì với càng xa và càng mạnh; đối thủ càng gần càng văng xa.', kind: 'punch', interrupt: 'force', cd: 2.5, windup: 0.2, active: 2, full: 1, power: 4.6, early: done => 1 + 0.6 * done, rim: 0.6, angle: 0, short: 1.5, range: 3.5, half: 0.75 },
      { id: 'daycot', name: 'Lên dây cót', desc: 'Đi nhanh hơn 60% trong 3 giây, mỗi cú nảy bay xa hơn hẳn.', kind: 'haste', interrupt: 'none', cd: 6, windup: 0.1, active: HIT, power: 0, angle: 0, range: 0 },
      { id: 'sieunay', name: 'Siêu nảy', desc: 'Giáng xuống chỗ đối thủ vừa đứng, tối đa 5 ô, đẩy mọi người trong 2 ô.', kind: 'leap', interrupt: 'force', cd: ULT_CD, power: 6.8, windup: 0.5, active: 0.35, angle: 20, range: 2, self: 'unstoppable' },
    ],
  },
  ta: {
    id: 'ta', name: 'Tạ', tagline: 'Nặng, nảy thấp, khó đẩy',
    m: 1.05, h: 0.6, g: 26, mu: 0.65, speed: 1.6, dwell: 0.16, dent: 0.4, dust: 3,
    skills: [
      { id: 'quaixich', name: 'Quai xích', desc: 'Vung quả tạ nhỏ bên hông.', kind: 'melee', interrupt: 'none', cd: 1 / 0.55, windup: 0.35, active: HIT, power: 0.6, angle: 0, range: 1.5 },
      { id: 'hucvai', name: 'Húc vai', desc: 'Lao tới 2 ô, đẩy người trước mặt.', kind: 'dash', interrupt: 'force', cd: 3, windup: 0.3, active: 0.22, power: 2.9, angle: 0, range: 2, half: 0.75 },
      { id: 'sumo', name: 'Sumo', desc: 'Tóm đối thủ trước mặt, quăng qua đầu ra sau lưng.', kind: 'throw', interrupt: 'force', cd: 4, windup: 0.25, active: HIT, power: 3.5, angle: 45, range: 1.5 },
      { id: 'buaxoay', name: 'Búa Xoay', desc: 'Giữ phím để xoay búa, gạt người đứng sát ra. Thả ra là búa khổng lồ bổ xuống một dải rộng 3 ô. Xoay càng lâu (tối đa 3 giây) thì dải càng dài và đẩy càng mạnh. Bước ngang để né.', kind: 'spin', interrupt: 'force', cd: ULT_CD, power: 7.5, windup: 0.4, active: 3, angle: 15, range: 9, short: 4, half: 1.5, drop: 0.5, sweep: { range: 1.8, power: 0.7, every: 0.5 }, self: 'heavy', early: done => (5 + 2.5 * done) / 7.5 },
    ],
  },
  muc: {
    id: 'muc', name: 'Mực', tagline: 'Nhanh, quăng đinh ba',
    m: 0.98, h: 1.2, g: 20, mu: 0.65, speed: 2.4, dwell: 0.05, dent: 0.1, dust: 1,
    skills: [
      { id: 'damdinhba', name: 'Đâm đinh ba', desc: 'Đâm đinh ba tới trước.', kind: 'melee', interrupt: 'none', cd: 1 / 0.85, windup: 0.17, active: HIT, power: 0.5, angle: 0, range: 1.8 },
      { id: 'quangdinhba', name: 'Quăng đinh ba', desc: 'Quăng đinh ba bay thẳng hết sàn, đẩy văng người đầu tiên trúng phải.', kind: 'toss', interrupt: 'force', cd: 5, windup: 0.25, active: HIT, power: 4, angle: 15, range: 25, half: 0.6, speed: 18 },
      { id: 'tungtang', name: 'Tung tăng', desc: 'Cắm đinh ba xuống sàn rồi nhảy lên ngọn múa, 1,5 giây không ai chạm được. Giữ phím hướng để chọn chỗ đáp quanh đinh ba. Đáp xuống thì làm chậm mạnh người đứng gần trong 2 giây.', kind: 'dance', interrupt: 'none', cd: 9, windup: 0, active: 1.5, power: 0, angle: 0, range: 2.5, side: 1.5, splash: { range: 2.2, time: 2, speed: 0.4 }, self: 'unstoppable' },
      { id: 'thuyquai', name: 'Đinh ba thủy quái', desc: 'Ba đòn đánh thường tiếp theo giật điện, đẩy văng rất xa. Đánh trượt vẫn mất lượt, để quá 8 giây thì hết.', kind: 'empower', interrupt: 'force', cd: ULT_CD, windup: 0.3, active: HIT, power: 6.5, angle: 20, range: 2.1, blows: { count: 3, time: 8 } },
    ],
  },
  prince: {
    id: 'prince', name: 'Prince', tagline: 'Hơi nặng, đánh quanh lá cờ',
    m: 1.1, h: 0.9, g: 20, mu: 0.65, speed: 2.1, dwell: 0.07, dent: 0.14, dust: 2,
    skills: [
      { id: 'damgiao', name: 'Đâm giáo', desc: 'Đâm ngọn giáo móc gai tới trước.', kind: 'melee', interrupt: 'none', cd: 1 / 0.8, windup: 0.22, active: HIT, power: 0.55, angle: 0, range: 1.9 },
      { id: 'hoangky', name: 'Hoàng kỳ', desc: 'Cắm cờ cách 8 ô, đứng 10 giây. Đứng trong vòng quanh cờ thì đánh thường nhanh hơn 70% và đẩy văng đối thủ.', kind: 'flag', interrupt: 'none', cd: 10, windup: 0.25, active: HIT, power: 0, angle: 0, range: FLAG_REACH },
      { id: 'giap', name: 'Giáp bảo vệ', label: 'Giáp', desc: 'Mặc giáp 3 giây: nặng hơn, bám sàn hơn, rất khó bị đẩy.', kind: 'guard', interrupt: 'none', cd: 9, windup: 0.1, active: HIT, power: 0, angle: 0, range: 0 },
      { id: 'keoco', name: 'Kéo Cờ Chấn Địa', label: 'Kéo cờ', desc: 'Chỉ dùng được khi cách cờ không quá 6 ô. Giáo móc vào cờ, kéo Prince và người cản đường về đó, rồi Prince nhảy dậm sập vòng ô xung quanh trong 4 giây. Không đẩy ai.', kind: 'drag', interrupt: 'force', cd: ULT_CD, windup: 0.35, active: 1.1, power: 0, angle: 0, range: FLAG_REACH * 0.75, half: 0.8, speed: 12 },
    ],
  },
}

/** Siêu nảy với xa nhất chừng này ô. */
export const LEAP_REACH = 5
/** Nặng: nhân cân nặng và độ bám. */
export const HEAVY = { m: 1.5, mu: 1.3 }
/** Chiêu tỏa tròn: đủ lực trong nửa bán kính trong, ra tới rìa còn chừng này. Nhờ vậy chạy né có ích. */
export const RIM = 0.4
/** Chậm hơn tốc độ này lúc chạm sàn thì coi như hết văng. */
export const RECOVER = 1
/** Gõ sớm chừng này giây vẫn được nhận. */
export const BUFFER = 0.12
/** Nhả hai phím chéo lệch nhau dưới chừng này giây vẫn giữ hướng chéo. */
export const DIAGONAL_GRACE = 0.08
/** Đang vận chiêu thì chỉ còn đi nhanh chừng này. */
export const CHANNEL_SPEED = 0.7
/** Lúc diễn vẫn xoay được hướng, tới khi còn chừng này giây thì khóa. */
export const AIM_LOCK = 0.1
/** Choáng: trúng kỹ năng hoặc Ult thì mất điều khiển chừng này giây. Hết choáng vẫn còn văng nhưng lái và ra chiêu được. */
export const STUN = { skill: 0.35, ult: 0.6 }
/** Đang văng thì chỉ còn lái được chừng này, để chiêu cơ bản vẫn đẩy được người lái ngược. */
export const DRIFT = 0.5
/** Trúng kỹ năng khi còn đang văng: mỗi đòn mạnh thêm step, cộng tối đa max lần. */
export const COMBO = { step: 0.2, max: 2 }
/** Trúng đánh thường thì đi chậm lại một lúc. */
export const SLOW = { time: 0.5, speed: 0.7 }
/** Lên dây cót: đi nhanh hơn chừng này lần. */
export const HASTE = { time: 3, speed: 1.6 }
/** Cờ của Prince: đứng bao lâu, và đứng trong range ô thì đánh thường nhanh hơn rate lần, đẩy văng như một chiêu với lực và góc này. */
export const FLAG = { time: 10, range: 4.5, rate: 1.7, power: 4.5, angle: 20 }
/** Giáp của Prince: nhân cân nặng và độ bám trong time giây. */
export const GUARD = { time: 3, m: 1.6, mu: 1.5 }
/** Cú dậm ở cờ: nhảy cao h ô trong jump giây, rồi vòng ô cách ô cờ ring ô sập time giây. */
export const QUAKE = { h: 1.6, jump: 0.6, ring: 2, time: 4 }
/** Nhún đúng nhịp: bấm lệch lúc chạm sàn không quá window giây thì cú nảy đó cao và nhanh hơn chừng này lần, chiêu bấm trong lúc đó mạnh hơn.
 * power và refund tính theo bậc chuỗi nhịp 0–3: chiêu mạnh hơn mấy lần, và mỗi lần nhún đúng thì hai kỹ năng K, L hồi sớm mấy giây. */
export const TIMED = { window: 0.1, h: 1.3, speed: 1.2, power: [1, 1.25, 1.4, 1.55], refund: [0, 0.25, 0.25, 0.5] } as const
export const MAX_STREAK = 3

// . ô thường, i ô băng, r ô cao su, n ô nứt
export const ARENA = [
  '...................',
  '...................',
  '..ii.....r.....ii..',
  '..i.............i..',
  '...................',
  '.....r...i...r.....',
  '...................',
  '..i.............i..',
  '..ii.....r.....ii..',
  '...................',
  '...................',
]
export const COLS = ARENA[0]!.length
export const ROWS = ARENA.length

const BIG_ARENA = [
  '.....................',
  '.....................',
  '..ii.............ii..',
  '..i...............i..',
  '.....r.........r.....',
  '.....................',
  '...r......i......r...',
  '.....................',
  '.....r.........r.....',
  '..i...............i..',
  '..ii.............ii..',
  '.....................',
  '.....................',
]
export type Mode = 'duel' | 'deathmatch'
/** Luật riêng của từng chế độ. ring: đứng cách giữa sàn bao xa lúc vào trận; power: nhân lực K, L, Ult của từng nhân vật; cd: nhân thời gian hồi. events: biến cố đầu diễn ra lúc nào, các lần sau cách nhau bao lâu. */
export const MODES: Record<Mode, { events: { first: number; gap: readonly [number, number]; /** Từ giây này trở đi dồn dập hơn, hai biến cố có thể chồng nhau. */ rush?: { after: number; gap: readonly [number, number] }; /** Động đất làm mất nhiều nhất chừng này ô. */ holes: number }; tiles: readonly string[]; cols: number; rows: number; ring: number; power: Record<CharId, number>; cd: number }> = {
  duel: { tiles: ARENA, cols: COLS, rows: ROWS, ring: 3, power: { bong: 1, loxo: 1, ta: 1, muc: 1, prince: 1 }, cd: 1, events: { first: 6, gap: [8, 10], holes: 7 } },
  deathmatch: { tiles: BIG_ARENA, cols: 21, rows: 13, ring: 4.5, power: { bong: 1.5, loxo: 1.5, ta: 2, muc: 1.5, prince: 1.5 }, cd: 0.6, events: { first: 15, gap: [15, 20], rush: { after: 120, gap: [4, 8] }, holes: 10 } },
}
export const GRIP: Record<string, number> = { '.': 1, i: 0.5, r: 1.5, n: 1 }
/** Sàn ngẫu nhiên: mỗi loại ô có chừng này cặp đối xứng qua tâm. */
export const LAYOUT: Record<Mode, Record<string, number>> = { duel: { i: 8, r: 4, n: 3 }, deathmatch: { i: 9, r: 5, n: 3 } }
/** Ô nứt: mỗi lần đáp cộng thêm chừng này phần, đủ full thì vỡ ngay dưới chân. */
export const CRACK = { full: 6, load: { bong: 2, loxo: 3, ta: 6, muc: 2, prince: 3 } as Record<CharId, number> }
/** Ô mất bao lâu thì mọc lại, giây. */
export const REGROW = 8
export type EventKind = 'wind' | 'quake' | 'wall' | 'storm'
/** Báo trước mọi biến cố chừng này giây. */
export const WARN = 2
/** Biến cố trên sàn. time: kéo dài bao lâu; speed: gió đẩy mọi người, ô/giây, phải chậm hơn người đi chậm nhất; hop: nảy cao gấp chừng này; min, max: số khối tường; bounce: văng vào tường thì bật lại với phần tốc độ này. */
export const EVENTS = {
  wind: { name: 'Gió', icon: 'gio', desc: 'Đẩy mọi người theo hướng mũi tên. Đánh xuôi gió thì văng xa hơn.', time: 5, speed: 0.8 },
  quake: { name: 'Động đất', icon: 'dat', desc: 'Mọi người nảy cao hơn. Ô đỏ nứt rơi xuống, 8 giây sau mọc lại.', time: 2, hop: 1.4 },
  wall: { name: 'Tường', icon: 'tuong', desc: 'Mọc lên ở ô đỏ. Chặn người và kỹ năng, văng vào thì bật lại. Ult phá được.', time: 10, min: 2, max: 4, bounce: 0.5 },
  storm: { name: 'Mây bão', icon: 'may', desc: 'Che người bên trong. Vòng chân của bạn vẫn hiện, máy cũng không thấy bạn.', time: 6 },
} as const satisfies Record<EventKind, { name: string; icon: string; time: number } & Record<string, unknown>>
