// Âm thanh tổng hợp tại chỗ, không cần tệp nào.
let ctx: AudioContext | null = null
let out: GainNode
let volume = 0.6

export function setVolume(v: number): void {
  volume = v
  if (ctx) out.gain.value = v * v * 0.5
}

/** Trình duyệt chỉ cho phát tiếng sau khi người chơi bấm gì đó. */
export function unlock(): void {
  if (!ctx) {
    ctx = new AudioContext()
    out = ctx.createGain()
    out.connect(ctx.destination)
    setVolume(volume)
  }
  void ctx.resume()
}

function tone(from: number, to: number, time: number, gain: number, type: OscillatorType = 'sine', delay = 0): void {
  if (!ctx || volume === 0) return
  const t = ctx.currentTime + delay
  const osc = ctx.createOscillator()
  const g = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(from, t)
  osc.frequency.exponentialRampToValueAtTime(to, t + time)
  g.gain.setValueAtTime(gain, t)
  g.gain.exponentialRampToValueAtTime(0.001, t + time)
  osc.connect(g).connect(out)
  osc.start(t)
  osc.stop(t + time)
}

function noise(time: number, gain: number, cutoff: number): void {
  if (!ctx || volume === 0) return
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * time), ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let n = 0; n < data.length; n++) data[n] = (Math.random() * 2 - 1) * (1 - n / data.length)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = cutoff
  const g = ctx.createGain()
  g.gain.value = gain
  source.connect(filter).connect(g).connect(out)
  source.start()
}

export const sound = {
  bounce: {
    bong: () => { noise(0.09, 0.12, 900); tone(300, 380, 0.1, 0.05) },
    loxo: () => { tone(150, 520, 0.16, 0.13, 'triangle', 0.04); tone(480, 300, 0.12, 0.07, 'triangle', 0.18) },
    ta: () => { noise(0.14, 0.7, 240); tone(95, 38, 0.24, 0.5) },
    muc: () => { noise(0.08, 0.2, 600); tone(240, 420, 0.12, 0.08) },
    prince: () => { noise(0.07, 0.25, 420); tone(200, 330, 0.13, 0.12) },
  },
  timed: (streak: number) => { const k = [1, 1, 1.19, 1.42][streak]!; tone(660 * k, 990 * k, 0.12, 0.16, 'triangle'); tone(990 * k, 1320 * k, 0.14, 0.12, 'triangle', 0.07) },
  offbeat: () => tone(220, 150, 0.12, 0.12, 'triangle'),
  pull: () => tone(260, 720, 0.13, 0.2, 'triangle'),
  cannon: () => { noise(0.35, 1, 520); tone(170, 34, 0.38, 0.75); noise(0.5, 0.25, 3200) },
  dash: () => { noise(0.3, 0.35, 2600); tone(300, 760, 0.22, 0.1) },
  /** Một nhịp hút gió; full 0–1 là đã vận bao nhiêu. */
  suck: (full: number) => { noise(0.3, 0.12 + 0.25 * full, 500 + 1800 * full); tone(110 + 170 * full, 150 + 260 * full, 0.26, 0.06 + 0.1 * full) },
  /** Búa vù qua một vòng; full 0–1 là đã xoay bao nhiêu, càng lâu càng cao và to. */
  whoosh: (full: number) => { noise(0.2, 0.3 + 0.35 * full, 700 + 1500 * full); tone(150 + 130 * full, 75 + 70 * full, 0.18, 0.12 + 0.08 * full, 'triangle') },
  /** Búa khổng lồ hiện ra, rồi chạm sàn. */
  giant: () => { tone(330, 990, 0.22, 0.2, 'triangle'); tone(660, 1320, 0.2, 0.1, 'triangle', 0.08) },
  crash: () => { noise(0.8, 1, 420); tone(130, 26, 0.7, 0.9); noise(0.25, 0.4, 2800); tone(540, 500, 0.5, 0.1, 'square') },
  /** Tạ tóm rồi quăng. */
  toss: () => { noise(0.1, 0.6, 500); tone(110, 70, 0.1, 0.4); tone(180, 640, 0.3, 0.22, 'triangle', 0.08) },
  /** Lò xo nén thêm một nấc, rồi báo đã đầy; full 0–1. */
  coil: (full: number) => tone(260 + 420 * full, 300 + 460 * full, 0.06, 0.1 + 0.1 * full, 'square'),
  ready: () => tone(1175, 1175, 0.12, 0.2, 'triangle'),
  /** Lò xo bung ra; full là phần tầm với đã dùng. */
  spring: (full: number) => { noise(0.16, 0.3 + 0.5 * full, 1600); tone(180 + 120 * full, 820 * full + 300, 0.18, 0.2 + 0.15 * full, 'triangle'); tone(620, 240, 0.2, 0.12, 'triangle', 0.12) },
  /** Mực: quăng đinh ba; đinh ba cắm vào tường; cắm xuống sàn rồi nhảy múa; đáp văng mực; điện xẹt. */
  hurl: () => { noise(0.2, 0.4, 2400); tone(230, 640, 0.18, 0.16, 'triangle') },
  stick: () => { noise(0.07, 0.6, 900); tone(330, 170, 0.1, 0.3, 'square'); tone(560, 520, 0.28, 0.08, 'triangle', 0.05) },
  dance: () => { noise(0.07, 0.5, 700); tone(260, 150, 0.09, 0.25, 'square'); [523, 659, 784, 659, 988, 784, 880, 1047].forEach((f, n) => tone(f, f * 1.04, 0.1, 0.14, 'triangle', 0.22 + n * 0.12)) },
  splash: () => { noise(0.35, 0.7, 800); tone(430, 90, 0.24, 0.25) },
  zap: () => { noise(0.18, 0.3, 6000); for (let n = 0; n < 5; n++) tone(1500 - n * 190, 320, 0.05, 0.13, 'sawtooth', n * 0.04) },
  /** Prince: thả cờ rồi cờ cắm phập xuống; khoác giáp; đâm mạnh gần cờ; giáo móc vào cờ rồi kéo; dậm sập sàn. */
  flag: () => { noise(0.16, 0.35, 2200); tone(260, 520, 0.2, 0.14, 'triangle'); tone(170, 60, 0.18, 0.45, 'sine', 0.3); [784, 1047].forEach((f, n) => tone(f, f, 0.16, 0.13, 'triangle', 0.34 + n * 0.09)) },
  armor: () => { noise(0.09, 0.4, 5000); [1240, 1660, 990].forEach((f, n) => tone(f, f * 0.96, 0.22, 0.09, 'square', n * 0.07)); tone(180, 120, 0.2, 0.3) },
  stab: () => { noise(0.12, 0.5, 3000); tone(420, 140, 0.13, 0.28, 'triangle') },
  hook: () => { noise(0.08, 0.5, 4000); tone(1400, 1100, 0.12, 0.16, 'square'); for (let n = 0; n < 5; n++) tone(300 + 70 * n, 380 + 70 * n, 0.06, 0.16, 'square', 0.06 + n * 0.06) },
  stomp: () => { noise(0.9, 1, 260); tone(110, 28, 0.8, 0.9); noise(0.3, 0.5, 1900) },
  haste: () => { for (let n = 0; n < 4; n++) tone(420 + 130 * n, 480 + 130 * n, 0.07, 0.14, 'square', n * 0.06) },
  deflate: () => { noise(0.7, 0.9, 1500); tone(900, 70, 0.7, 0.25, 'sawtooth') },
  basic: () => noise(0.08, 0.25, 2400),
  skill: () => { noise(0.16, 0.4, 1600); tone(420, 200, 0.12, 0.15, 'triangle') },
  charge: () => tone(120, 620, 0.55, 0.22, 'sawtooth'),
  ult: () => { noise(0.5, 0.9, 700); tone(160, 40, 0.5, 0.6) },
  hit: (speed: number) => { noise(0.1, Math.min(0.8, 0.2 + speed * 0.1), 1200); tone(220, 90, 0.14, Math.min(0.6, 0.15 + speed * 0.08), 'square') },
  fall: () => tone(700, 90, 0.9, 0.35, 'triangle'),
  kill: () => { tone(520, 780, 0.12, 0.24, 'triangle'); tone(780, 1170, 0.18, 0.2, 'triangle', 0.09) },
  /** Double, Triple, Quad: càng nhiều mạng càng nhiều nốt. */
  multi: (count: number) => { for (let n = 0; n <= count; n++) { const f = 440 * 1.26 ** n; tone(f, f * 1.03, 0.2, 0.24, 'square', n * 0.08) } },
  firstBlood: () => { tone(196, 98, 0.6, 0.35, 'sawtooth'); tone(784, 1047, 0.4, 0.22, 'triangle', 0.12) },
  revenge: () => { tone(330, 220, 0.14, 0.3, 'sawtooth'); tone(660, 880, 0.32, 0.26, 'triangle', 0.14) },
  respawn: () => tone(1100, 420, 0.5, 0.14),
  /** Báo sắp có biến cố trên sàn. */
  alarm: () => { for (const n of [0, 0.18]) tone(880, 860, 0.13, 0.2, 'square', n) },
  /** Bạn sắp đáp vào chỗ rơi. */
  danger: () => { for (const n of [0, 0.09]) tone(1480, 1480, 0.06, 0.22, 'square', n) },
  wind: () => { noise(0.9, 0.35, 900); tone(240, 330, 0.7, 0.04) },
  /** Một nhịp đất rung; ô nứt vỡ. */
  quake: () => { noise(0.8, 1, 200); tone(58, 34, 0.75, 0.6) },
  shatter: () => { noise(0.3, 0.7, 1800); tone(300, 60, 0.3, 0.4, 'square') },
  /** Văng vào tường; Ult phá tường; sấm rền trong mây. */
  bump: () => { noise(0.12, 0.7, 700); tone(210, 90, 0.16, 0.4, 'square') },
  smash: () => { noise(0.45, 1, 1300); tone(160, 40, 0.4, 0.5) },
  storm: () => { noise(1, 0.45, 160); tone(70, 45, 0.9, 0.25) },
  /** Khối tường trồi lên. */
  rise: () => { noise(0.35, 0.6, 350); tone(70, 160, 0.3, 0.35, 'triangle') },
  win: () => [523, 659, 784, 1047].forEach((f, n) => tone(f, f, 0.28, 0.3, 'triangle', n * 0.12)),
  lose: () => [392, 330, 262].forEach((f, n) => tone(f, f, 0.32, 0.3, 'triangle', n * 0.16)),
}
