/** Reads what simulators write (VCD, IEEE 1364): the signals first, and the changes of those that somebody has chosen. Such files can have hundreds of megabytes, so they are read in pieces. */
import { createReadStream } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import type { VcdMoment, VcdTrace, VcdView } from '../shared/types'

export interface VcdSignal { name: string; scope: string; width: number; real: boolean; /** What it is called in the file. Several can be one and the same. */ code: string }
export interface VcdHeader { signals: VcdSignal[]; /** Of one unit of time, in seconds. */ second: number }

/** Signals of its own that Vivado adds to what an ILA has captured. In such a file a unit of time is one sample, whatever it says. */
export const OF_ILA = ['_TRIGGER', '_WINDOW', '_GAP']

const UNITS: Record<string, number> = { s: 1, ms: 1e-3, us: 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 }

/** The text is read as bytes, so that places in it are places in the file. */
const words = (text: string) => (/[\x80-\xff]/.test(text) ? Buffer.from(text, 'latin1').toString() : text)
/** `null`: this is not all of it. */
export function readHeader(text: string): VcdHeader | null {
  const end = /\$enddefinitions\s+\$end/.exec(text)
  if (!end) return null
  const signals: VcdSignal[] = []
  const scopes: string[] = []
  let second = 1e-9
  for (const [, word, rest] of text.slice(0, end.index).matchAll(/\$(\w+)((?:\s+(?!\$end\b)\S+)*)\s+\$end(?!\S)/g)) {
    const parts = rest.trim().split(/\s+/)
    if (word === 'scope') scopes.push(parts[1] ?? '?')
    else if (word === 'upscope') scopes.pop()
    else if (word === 'timescale') { const m = /^(\d+(?:\.\d+)?)\s*([munpf]?s)$/.exec(parts.join('')); if (m) second = Number(m[1]) * UNITS[m[2]] }
    else if (word === 'var' && parts.length >= 4 && !/^(?:parameter|event|string)$/.test(parts[0])) {
      signals.push({ name: words(parts[3].replace(/^\\/, '') + parts.slice(4).join('')), scope: words(scopes.join('.')), width: Number(parts[1]) || 1, real: /^real/.test(parts[0]), code: parts[2] })
    }
  }
  return { signals, second }
}

/** The changes of one signal. For one of a single bit the values are letters, by their code. */
export interface Changes { times: Float64Array; bits: Uint8Array | null; words: string[]; count: number }
/** Of one signal, and of all of them, where a value of several bits takes as much memory as five of one. Whoever has more has to look at an earlier part. */
const MOST = 6_000_000
export const ROOM = 60_000_000
/** So many changes of a signal are handed out for a drawing. With more of them nobody would see anything in it. */
const DRAWN = 4000
const NUMBERED = 1 << 20
/** Each name is a number: its letters are digits. */
const numberOf = (code: string) => { let n = 0; for (let i = 0; i < code.length; i++) n = n * 94 + code.charCodeAt(i) - 32; return n }

/** A value of several bits. VHDL simulators write `X` and `Z`. */
const lettersOf = (b: Buffer, from: number, to: number) => b.toString('latin1', from, to).toLowerCase()
/** Moments, as opposed to signals that are called `#5`, whose name follows a value in the same line. */
const MOMENTS = /(?<=^|\s)(?<!(?:^|\s)[brs]\S*[ \t]+)#(\d+)(?=\s|$)/gi

/** Takes the part after the definitions, in pieces that end anywhere. */
export class VcdReader {
  readonly found = new Map<string, Changes>()
  time = 0
  /** Up to here everything has been kept. */
  until = Infinity
  private readonly near = new Int32Array(NUMBERED)
  private readonly far = new Map<number, number>()
  private readonly list: Changes[] = []
  private rest: Buffer | null = null
  private word: { from: number; to: number; text: string } | null = null
  private quiet = false
  /** What is left of `ROOM`. */
  room: number
  /** Nothing after this moment is read. */
  stopAt = Infinity
  /** Where in the pieces the first moment after that is. */
  stopped = -1
  private taken = 0
  private readonly lastOnly: boolean

  /** `lastOnly`: of each signal just what it is in the end. */
  constructor(signals: Iterable<Pick<VcdSignal, 'code' | 'width' | 'real'>>, room = ROOM, lastOnly = false) {
    this.room = room
    this.lastOnly = lastOnly
    for (const s of signals) {
      if (this.found.has(s.code)) continue
      const own: Changes = { times: new Float64Array(256), bits: s.width === 1 && !s.real ? new Uint8Array(256) : null, words: [], count: 0 }
      this.found.set(s.code, own)
      const n = numberOf(s.code)
      if (n < NUMBERED) this.near[n] = this.list.push(own)
      else this.far.set(n, this.list.push(own))
    }
  }

  push(piece: Buffer): void {
    if (this.stopped >= 0) return
    // The last word may go on in the next piece.
    let end = piece.length
    while (end > 0 && piece[end - 1] > 32) end--
    if (!end) { this.rest = this.rest ? Buffer.concat([this.rest, piece]) : Buffer.from(piece); return }
    const b = this.rest ? Buffer.concat([this.rest, piece.subarray(0, end)]) : piece.subarray(0, end)
    this.rest = end < piece.length ? Buffer.from(piece.subarray(end)) : null
    this.read(b)
  }
  end(): void { if (this.rest) { this.read(this.rest); this.rest = null } }

  private read(b: Buffer): void {
    if (this.stopped >= 0) return
    const { near, far, list } = this
    const long = b.length
    let i = 0
    while (i < long) {
      const c = b[i]
      if (c <= 32) { i++; continue }
      const from = i
      if (this.quiet) {
        // Whatever a comment says, it means nothing.
        while (i < long && b[i] > 32) i++
        if (i - from === 4 && b.toString('latin1', from, i) === '$end') this.quiet = false
      } else if (this.word) {
        // The name after a value of several bits.
        let n = 0
        while (i < long && b[i] > 32) n = n * 94 + b[i++] - 32
        const at = n < NUMBERED ? near[n] : far.get(n) ?? 0
        if (at) this.keep(list[at - 1], 0, this.word.text || lettersOf(b, this.word.from, this.word.to))
        this.word = null
      } else if (c === 35 /* # */) {
        let t = 0
        for (i++; i < long && b[i] > 32; i++) t = t * 10 + b[i] - 48
        if (t > this.stopAt) { this.stopped = this.taken + from; return }
        this.time = t
      } else if (c === 98 || c === 66 || c === 114 || c === 82 || c === 115 || c === 83 /* b r s */) {
        while (i < long && b[i] > 32) i++
        this.word = { from: from + 1, to: i, text: '' }
      } else if (c === 36 /* $ */) {
        while (i < long && b[i] > 32) i++
        const word = b.toString('latin1', from, i)
        if (word === '$comment') this.quiet = true
      } else {
        let n = 0
        for (i++; i < long && b[i] > 32; i++) n = n * 94 + b[i] - 32
        const at = n < NUMBERED ? near[n] : far.get(n) ?? 0
        if (at) this.keep(list[at - 1], c, '')
      }
    }
    this.taken += long
    if (this.word && !this.word.text) this.word.text = lettersOf(b, this.word.from, this.word.to)
  }

  private keep(own: Changes, bit: number, word: string): void {
    if (!bit && own.bits) bit = word.charCodeAt(0)
    if (bit > 64 && bit < 91) bit += 32
    if (this.lastOnly) { own.count = 1; if (own.bits) own.bits[0] = bit; else own.words[0] = word; return }
    // In the same moment only the last counts, and what does not change is no change.
    let k = own.count
    if (k && own.times[k - 1] === this.time) k--
    if (k && (own.bits ? own.bits[k - 1] === bit : own.words[k - 1] === word)) { own.count = k; own.words.length = own.bits ? 0 : k; return }
    if (k >= MOST || this.room <= 0) { this.until = Math.min(this.until, this.time); return }
    if (k === own.times.length) {
      const [times, bits] = [new Float64Array(k * 2), own.bits && new Uint8Array(k * 2)]
      times.set(own.times); own.times = times
      if (bits) { bits.set(own.bits!); own.bits = bits }
    }
    own.times[k] = this.time
    if (own.bits) own.bits[k] = bit
    else own.words[k] = word
    if (k === own.count) this.room -= own.bits ? 1 : 5
    own.count = k + 1
  }
}

const valueAt = (c: Changes, i: number) => (i < 0 ? 'x' : c.bits ? String.fromCharCode(c.bits[i]) : c.words[i])
/** The last change that is not later. */
export function lastBefore(c: Changes, time: number): number {
  let [a, b] = [0, c.count]
  while (a < b) { const m = (a + b) >> 1; if (c.times[m] <= time) a = m + 1; else b = m }
  return a - 1
}

/** Rising edges from the last one before `at` on. */
export function risesFrom(c: Changes, at: number, count: number): number[] {
  const out: number[] = []
  if (!c.bits) return out
  let i = lastBefore(c, at)
  while (i >= 0 && c.bits[i] !== 49) i--
  for (i = Math.max(0, i); i < c.count && out.length < count; i++) if (c.bits[i] === 49) out.push(c.times[i])
  return out
}
/** How long a cycle of a clock is, or 0 if it is none. `pauses`: somebody says that it is one, and it need not go on all the time. */
export function cycleOf(rises: number[], pauses = false): number {
  if (rises.length < (pauses ? 2 : 3)) return 0
  const gaps = rises.slice(1).map((t, i) => t - rises[i]).sort((a, b) => a - b)
  const usual = gaps[gaps.length >> 1]
  return usual > 0 && pauses ? usual : usual > 0 && gaps[0] > usual * 0.98 && gaps.at(-1)! < usual * 1.02 ? usual : 0
}

/** What clocks are called: clk, clock, sck, adc_ck, mck1; not ack or lock. */
const NAMED = /cl(?:oc)?k|(?:^|_)[a-z]?(?<!a)ck(?![a-z])/i
/** What a design does again and again can be as regular as a clock, but is hardly ever high for half of the time. */
function isEven(c: Changes, at: number, cycle: number, off: number): boolean {
  const rise = risesFrom(c, at, 1)[0]
  const high = (c.times[lastBefore(c, rise) + 1] - rise) / cycle
  return Math.abs(high - 0.5) < off
}

export class VcdFile {
  header!: VcdHeader
  /** The first and the last moment in it. One that was recorded in the middle of a simulation does not begin with 0. */
  start = 0
  end = 0
  size = 0
  /** Changes that cannot be shown come after this. */
  until = Infinity
  private begin = 0
  private room = ROOM
  private readonly known = new Map<string, Changes>()
  private busy: Promise<unknown> = Promise.resolve()
  readonly path: string
  /** The file that somebody has chosen, if this one was packed in it. */
  readonly original: string
  constructor(path: string, original = path) { this.path = path; this.original = original }
  /** Where the signals are that Vivado adds; none if this is no capture. */
  private get added(): number[] {
    const at = OF_ILA.map((name) => this.header.signals.findIndex((s) => s.name === name && s.width === 1))
    return at.includes(-1) ? [] : at
  }
  get ila(): boolean { return this.added.length > 0 }

  /** The trigger, and where a capture goes on after a pause that nobody has recorded. */
  async moments(from = -Infinity, to = Infinity): Promise<VcdMoment[]> {
    if (!this.ila) return []
    const [trigger, ...pauses] = await this.load(this.added)
    const out: VcdMoment[] = []
    for (let i = 0; i < trigger.count; i++) if (trigger.bits![i] === 49) out.push({ at: trigger.times[i], kind: 'trigger' })
    // Another window begins, or there is a gap.
    pauses.forEach((p, k) => { for (let i = 1; i < p.count; i++) if ((!k || p.bits![i] === 49) && !out.some((m) => m.kind === 'pause' && m.at === p.times[i])) out.push({ at: p.times[i], kind: 'pause' }) })
    return out.filter((m) => m.at >= from && m.at < to).sort((a, b) => a.at - b.at)
  }

  async open(): Promise<this> {
    const file = await open(this.path)
    try {
      const { size } = await file.stat()
      this.size = size
      const pieces: string[] = []
      let last = ''
      const piece = Buffer.alloc(1 << 20)
      for (let at = 0; ;) {
        const { bytesRead } = await file.read(piece, 0, piece.length, at)
        pieces.push(piece.toString('latin1', 0, bytesRead))
        // The word may be cut in two.
        last = last.slice(-60) + pieces.at(-1)
        at += bytesRead
        // Long before that it would have said so.
        if (at === bytesRead && !/\$(?:date|version|comment|timescale|scope|var|enddefinitions)\b/.test(last)) throw new Error('not a VCD')
        if (last.includes('$enddefinitions')) {
          const text = pieces.join('')
          const header = readHeader(text)
          const end = /\$enddefinitions\s+\$end/.exec(text)
          if (header && end) { this.header = header; this.begin = end.index + end[0].length; break }
        }
        if (!bytesRead || at > 256e6) throw new Error('not a VCD')
      }
      const { bytesRead } = await file.read(piece, 0, 1 << 16, this.begin)
      this.start = Number(piece.toString('latin1', 0, bytesRead).replace(/\$comment\s[^]*?\$end(?!\S)/g, '').matchAll(MOMENTS).next().value?.[1] ?? 0)
      for (let back = 1 << 16; ; back *= 8) {
        const from = Math.max(this.begin, size - back)
        const tail = Buffer.alloc(size - from)
        await file.read(tail, 0, tail.length, from)
        const text = tail.toString('latin1')
        const all = [...text.matchAll(MOMENTS)]
        // A simulation that was stopped by force can end in the middle of a number.
        const last = all.at(-1)
        const cut = !!last && last.index + last[0].length === text.length
        const moment = cut && (all.length > 1 || from > this.begin) ? all.at(-2) : last
        if (moment) this.end = Number(moment[1])
        if (moment || from === this.begin) return this
      }
    } finally { await file.close() }
  }

  /** The changes of these signals. What has been read before is not read again. */
  load(ids: number[]): Promise<Changes[]> {
    const signals = ids.map((i) => this.header.signals[i])
    const run = this.busy.then(async () => {
      const missing = signals.filter((s) => !this.known.has(s.code))
      if (missing.length) {
        const reader = new VcdReader(missing, this.room)
        const file = await open(this.path)
        try { for await (const piece of file.createReadStream({ start: this.begin, highWaterMark: 1 << 20, autoClose: false })) reader.push(piece as Buffer) } finally { await file.close() }
        reader.end()
        this.room = reader.room
        this.until = Math.min(this.until, reader.until)
        for (const [code, c] of reader.found) this.known.set(code, c)
      }
      return signals.map((s) => this.known.get(s.code)!)
    })
    this.busy = run.catch(() => {})
    return run
  }

  /**
   * What these signals do in `cells` cycles from the last edge of the clock before `at`. `clock` is one of them, or -1 for none;
   * without it the most likely one is taken. Without any the time goes in even steps. -2: a cell is one unit of time, which is what
   * a capture without a clock among its signals is best shown by.
   */
  async view(ids: number[], at: number, cells: number, clock?: number): Promise<VcdView> {
    const all = await this.load(ids)
    const { signals, second } = this.header
    const cycle = (i: number) => (i < 0 ? 0 : cycleOf(risesFrom(all[i], at, 17), clock !== undefined))
    const byName = ids.map((id, i) => ({ i, named: NAMED.test(signals[id].name) })).filter(({ i }) => all[i].bits).sort((a, b) => Number(b.named) - Number(a.named))
    const own = clock === undefined ? byName.find(({ i, named }) => cycle(i) && (named || !this.ila) && isEven(all[i], at, cycle(i), named ? 0.3 : 0.1))?.i ?? -1 : ids.indexOf(clock)
    let step = cycle(own)
    let from = at
    const single = !step && (clock === -2 || clock === undefined && this.ila)
    if (step) from = risesFrom(all[own], at, 1)[0]
    else if (single) step = 1
    else {
      // As long as it takes for something to happen a few times, in a round number.
      const next = all.flatMap((c) => { const i = lastBefore(c, at) + 1; return Array.from({ length: 8 }, (_v, k) => c.times[i + k]).slice(0, Math.max(0, c.count - i)) }).sort((a, b) => a - b)
      const span = Math.max(1, ((next[Math.min(next.length - 1, 11)] ?? this.end) - at) / cells)
      const ten = 10 ** Math.floor(Math.log10(span))
      step = ten * ([1, 2, 5, 10].find((n) => n * ten >= span * 0.999) ?? 10)
    }
    const to = from + step * cells
    const traces = all.map((c, k): VcdTrace => {
      const first = lastBefore(c, from)
      const changes: [number, string][] = []
      for (let i = first + 1; i < c.count && c.times[i] < to && changes.length <= DRAWN; i++) changes.push([c.times[i], valueAt(c, i)])
      const s = signals[ids[k]]
      return { id: ids[k], name: s.name, width: s.width, real: s.real, start: valueAt(c, first), changes, many: changes.length > DRAWN }
    })
    return { from, step, cells, second, clock: single ? -2 : own < 0 || !cycle(own) ? -1 : ids[own], traces, moments: await this.moments(from, to), until: Number.isFinite(this.until) ? this.until : null }
  }

  /** Writes a file of its own with all signals between two moments, which are as in this one. */
  async cut(from: number, to: number, target: string): Promise<void> {
    const reader = new VcdReader(this.header.signals, 0, true)
    const scan = async (r: VcdReader, at: number, until: number) => {
      r.stopAt = until
      for await (const piece of createReadStream(this.path, { start: at, highWaterMark: 1 << 20 })) { r.push(piece as Buffer); if (r.stopped >= 0) return at + r.stopped }
      r.end()
      return r.stopped < 0 ? this.size : at + r.stopped
    }
    const first = await scan(reader, this.begin, from)
    const rest = new VcdReader([])
    const last = first < this.size ? await scan(rest, first, to) : first
    const values = this.header.signals.flatMap(({ code, real }) => {
      const c = reader.found.get(code)!
      if (!c.count) return []
      // Several signals can be the same.
      c.count = 0
      return [c.bits ? String.fromCharCode(c.bits[0]) + code : `${real ? 'r' : 'b'}${c.words[0]} ${code}`]
    })
    const out: FileHandle = await open(target, 'wx')
    const copy = async (start: number, end: number) => { if (end > start) for await (const piece of createReadStream(this.path, { start, end: end - 1, highWaterMark: 1 << 20 })) await out.write(piece as Buffer) }
    try {
      await copy(0, this.begin)
      await out.write(`\n$comment Cut out of a longer simulation by Cinnabar $end\n#${from}\n$dumpvars\n${values.join('\n')}\n$end\n`)
      await copy(first, last)
      if (to > Math.max(rest.time, from)) await out.write(`\n#${to}\n`)
    } finally { await out.close() }
  }

  /** The next change of a signal after a moment, or the one before it. */
  async next(id: number, at: number, way: 1 | -1): Promise<number | null> {
    const [c] = await this.load([id])
    const i = lastBefore(c, at)
    if (way > 0) return i + 1 < c.count ? c.times[i + 1] : null
    return i >= 0 && c.times[i] < at ? c.times[i] : i > 0 ? c.times[i - 1] : null
  }
}
