/**
 * Fetching one large file as fast as the line allows. Many connections work on it at once, over one or several
 * sources. Whoever has finished takes half of what would take longest, so nothing waits for a slow connection. How
 * many there are is found by trying: more of them can also be slower. What has arrived is noted beside the file, so
 * that it goes on after a break or a restart. The file is only accepted with the right checksum, whoever sent it.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'

export interface Wanted { name: string; size: number; sha512: string }
/** `official` ones are where the file comes from; others are mirrors, which are trusted with nothing. */
export interface Source { url: string; official: boolean }
export interface Progress { done: number; official: number; mirrors: number }
export type Fetch = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>

export class DamagedFile extends Error {}
export class NoSource extends Error {}

const MAX = 32
const MAX_MIRROR = 8
/** A piece with less than this to go is not shared any more. */
const SMALL = 512 * 1024

interface Line extends Source {
  live: number
  /** Bytes per second of one connection, once known. */
  rate: number
  strikes: number
  restUntil: number
  out: boolean
  /** Sends the whole file whatever is asked for. */
  whole: boolean
}
interface Piece { start: number; at: number; to: number; worker: Worker | null; swaps: number }
interface Worker { line: Line; piece: Piece; stop: AbortController; since: number; last: number; heard: boolean; got: number; rate: number }

const sizeOf = async (path: string): Promise<number> => (await stat(path).catch(() => null))?.size ?? 0
async function sha512Of(path: string): Promise<string> {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('base64')
}

/** The ranges of an unfinished file that are there. */
async function noted(dir: string, w: Wanted): Promise<[number, number][]> {
  try {
    const { size, sha512, done } = JSON.parse(await readFile(join(dir, w.name + '.map'), 'utf8'))
    if (size !== w.size || sha512 !== w.sha512 || await sizeOf(join(dir, w.name + '.part')) === 0) return []
    const all = (done as [number, number][]).filter(([a, b]) => Number.isInteger(a) && Number.isInteger(b) && a >= 0 && a < b && b <= size).sort((x, y) => x[0] - y[0])
    return all.filter(([a], i) => !i || a >= all[i - 1][1])
  } catch { return [] }
}

/** How much of the file is there already. */
export async function already(w: Wanted, dir: string): Promise<number> {
  if (await sizeOf(join(dir, w.name)) === w.size) return w.size
  return (await noted(dir, w)).reduce((sum, [a, b]) => sum + b - a, 0)
}

/** Resolves with the path of the finished file. `pace` makes everything that waits quicker, for tests. */
export async function download(w: Wanted, dir: string, sources: Source[], fetch: Fetch, signal: AbortSignal, progress: (p: Progress) => void, pace = 1): Promise<string> {
  const path = join(dir, w.name)
  await mkdir(dir, { recursive: true })
  if (await sizeOf(path)) {
    if (await sha512Of(path) === w.sha512) return path
    await rm(path, { force: true })
  }
  for (let from = sources; ;) {
    await new Swarm(w, dir, from, fetch, signal, progress, pace).run()
    const right = await sha512Of(path + '.part') === w.sha512
    if (right) await rename(path + '.part', path)
    for (const f of await readdir(dir)) if (f !== w.name) await rm(join(dir, f), { force: true })
    if (right) return path
    // One of the mirrors has sent something else, and there is no telling which.
    const official = from.filter((s) => s.official)
    if (!official.length || official.length === from.length) throw new DamagedFile()
    from = official
  }
}

class Swarm {
  private lines: Line[]
  private pieces: Piece[] = []
  /** The connections that own a piece; `running` counts those that have been let go of but have not ended yet, too. */
  private workers = new Set<Worker>()
  private running = 0
  private file!: FileHandle
  private finish!: (e?: Error) => void
  private ended = false
  private lastError: Error | null = null
  /** How many connections there should be; what a smaller number achieved, and until when to be content with it. */
  private target: number
  private base: { n: number; speed: number } | null = null
  private changed = 0
  private content = 0
  private poor = 0
  private seen: [number, number][] = []
  private saved = 0
  private saving: Promise<void> = Promise.resolve()

  constructor(private w: Wanted, private dir: string, sources: Source[], private fetch: Fetch, private signal: AbortSignal, private progress: (p: Progress) => void, private pace: number) {
    this.lines = sources.map((s) => ({ ...s, live: 0, rate: 0, strikes: 0, restUntil: 0, out: false, whole: false }))
    this.target = Math.max(4, Math.min(8, this.lines.length))
  }

  private get done(): number { return this.pieces.reduce((sum, p) => sum + p.at - p.start, 0) }

  async run(): Promise<void> {
    const have = await noted(this.dir, this.w)
    this.file = await open(join(this.dir, this.w.name + '.part'), have.length ? 'r+' : 'w')
    let at = 0
    for (const [from, to] of [...have, [this.w.size, this.w.size]]) {
      if (from > at) this.pieces.push({ start: at, at, to: from, worker: null, swaps: 0 })
      if (to > from) this.pieces.push({ start: from, at: to, to, worker: null, swaps: 0 })
      at = to
    }
    const stop = () => this.finish(new DOMException('stopped', 'AbortError'))
    let timer: NodeJS.Timeout | undefined
    try {
      await new Promise<void>((done, fail) => {
        this.finish = (e) => { if (this.ended) return; this.ended = true; if (e) fail(e); else done() }
        if (this.signal.aborted) { stop(); return }
        this.signal.addEventListener('abort', stop, { once: true })
        this.changed = Date.now()
        timer = setInterval(() => this.tick(), 250 / this.pace)
        this.fill()
      })
    } finally {
      clearInterval(timer)
      this.signal.removeEventListener('abort', stop)
      for (const x of [...this.workers]) this.leave(x)
      // Writes that have begun still need the file.
      while (this.running) await new Promise((r) => setTimeout(r, 5))
      await this.save()
      await this.file.close()
    }
  }

  private save(): Promise<void> {
    this.saved = Date.now()
    const done: [number, number][] = []
    for (const p of [...this.pieces].sort((a, b) => a.start - b.start)) {
      if (p.at === p.start) continue
      const last = done.at(-1)
      if (last && last[1] === p.start) last[1] = p.at
      else done.push([p.start, p.at])
    }
    const path = join(this.dir, this.w.name + '.map')
    const text = JSON.stringify({ size: this.w.size, sha512: this.w.sha512, done })
    return (this.saving = this.saving.then(async () => { await writeFile(path + '.new', text); await rename(path + '.new', path) }).catch(() => {}))
  }

  private tick(): void {
    const now = Date.now()
    const { pace } = this
    for (const x of [...this.workers]) {
      const s = Math.max(0.1, ((now - x.since) / 1000) * pace)
      // Counted from the first byte on; the wait before it is the same for all.
      if (x.heard) { x.rate = (x.got / s) * pace; x.line.rate = x.line.rate ? x.line.rate * 0.9 + x.rate * 0.1 : x.rate }
      if (now - x.last > (x.heard ? 10_000 : 16_000) / pace) this.drop(x, new Error('no answer'))
    }
    this.seen = [...this.seen.filter(([at]) => now - at <= 3000 / pace), [now, this.done]]
    this.adjust(now)
    this.fill()
    if (now - this.saved > 1000 / pace) void this.save()
    this.tell()
  }
  private tell(): void {
    const official = [...this.workers].filter((x) => x.line.official).length
    this.progress({ done: this.done, official, mirrors: this.workers.size - official })
  }

  /** Tries more connections as long as that makes it faster, and goes back if it does not. */
  private adjust(now: number): void {
    const { pace } = this
    // New connections need some seconds to come up to speed.
    if (now - this.changed < 7000 / pace || this.seen.length < 4) return
    const [[t0, d0], [t1, d1]] = [this.seen[0], this.seen.at(-1)!]
    const speed = (d1 - d0) / Math.max(1, t1 - t0)
    const set = (n: number) => { this.target = Math.max(2, Math.min(MAX, n)); this.changed = now }
    const more = () => set(this.target + Math.max(2, Math.ceil(this.target / 2)))
    if (!this.base) { this.base = { n: this.target, speed }; more(); return }
    if (this.target > this.base.n) {
      if (speed > this.base.speed * 1.12) { this.base = { n: this.target, speed }; if (this.target < MAX) more(); return }
      set(this.base.n)
      this.content = now + 25_000 / pace
      while (this.workers.size > this.target) this.dropSlowest()
      return
    }
    this.poor = speed < this.base.speed / 2 ? this.poor + 1 : 0
    // The line has become worse, perhaps from too many connections.
    if (this.poor > 12) {
      this.poor = 0
      set(Math.floor(this.target * 0.6))
      this.base = null
      while (this.workers.size > this.target) this.dropSlowest()
      return
    }
    this.base.speed = this.base.speed * 0.9 + speed * 0.1
    if (now > this.content) more()
  }
  private dropSlowest(): void {
    const slowest = [...this.workers].sort((a, b) => a.rate - b.rate)[0]
    this.leave(slowest)
  }

  private pickLine(now: number): Line | null {
    let all = this.lines.filter((l) => !l.out && l.restUntil <= now && l.live < (l.whole ? 1 : l.official ? MAX : MAX_MIRROR))
    if (this.lines.some((l) => !l.out && !l.whole)) all = all.filter((l) => !l.whole)
    // One connection for each that is not known yet; after that, whoever is fastest.
    const score = (l: Line) => (l.rate || l.live ? l.rate : Infinity)
    return all.sort((a, b) => (score(b) === score(a) ? a.live - b.live || +b.official - +a.official : score(b) - score(a)))[0] ?? null
  }
  private pickPiece(): Piece | null {
    const free = this.pieces.find((p) => !p.worker && p.at < p.to)
    if (free) return free
    const known = [...this.workers].filter((x) => x.rate)
    const usual = known.reduce((sum, x) => sum + x.rate, 0) / known.length || 1
    const time = (p: Piece) => (p.to - p.at) / (p.worker!.rate || usual)
    const busy = this.pieces.filter((p) => p.worker && p.at < p.to).sort((a, b) => time(b) - time(a))
    const slow = busy.find((p) => p.to - p.at > SMALL)
    if (slow) {
      const middle = slow.at + Math.ceil((slow.to - slow.at) / 2)
      const half: Piece = { start: middle, at: middle, to: slow.to, worker: null, swaps: 0 }
      slow.to = middle
      this.pieces.push(half)
      return half
    }
    // Only crumbs are left. One that would still take long is given to somebody else.
    const best = Math.max(...this.lines.map((l) => l.rate))
    const stuck = busy.find((p) => p.swaps < 3 && Date.now() - p.worker!.since > 5000 / this.pace && time(p) > 6 && best > p.worker!.rate * 3)
    if (stuck) { stuck.swaps++; this.leave(stuck.worker!) }
    return null
  }

  private fill(): void {
    if (this.ended) return
    if (this.pieces.every((p) => p.at >= p.to)) { this.finish(); return }
    const now = Date.now()
    while (this.workers.size < this.target) {
      const line = this.pickLine(now)
      const piece = line && this.pickPiece()
      if (!piece) break
      const x: Worker = { line, piece, stop: new AbortController(), since: now, last: now, heard: false, got: 0, rate: 0 }
      piece.worker = x
      line.live++
      this.workers.add(x)
      this.running++
      void this.work(x)
    }
    if (!this.workers.size && this.lines.every((l) => l.out)) this.finish(this.lastError ?? new NoSource())
  }

  /** Ends a connection that is not at fault. */
  private leave(x: Worker): void { this.free(x); x.stop.abort() }
  private free(x: Worker): void {
    if (x.piece.worker !== x) return
    x.piece.worker = null
    x.line.live--
    this.workers.delete(x)
  }
  private drop(x: Worker, e: Error, forGood = false): void {
    if (x.piece.worker !== x) return
    const { line } = x
    this.free(x)
    x.stop.abort()
    this.lastError = e
    if (forGood) line.out = true
    // When the network goes away, all connections end at once; that counts as one failure.
    if (Date.now() < line.restUntil) return
    line.strikes++
    line.restUntil = Date.now() + (500 * 2 ** Math.min(line.strikes, 5)) / this.pace
    if (line.strikes >= (line.official ? 8 : 4)) line.out = true
  }

  private async work(x: Worker): Promise<void> {
    const { line, piece } = x
    try {
      const r = await this.fetch(line.url, { signal: x.stop.signal, headers: { Range: `bytes=${piece.at}-${piece.to - 1}` } })
      let skip = 0
      if (r.status === 206) {
        // A mirror may have an older file of that name.
        if (r.headers.get('content-range')?.replace(/^bytes (\d+)-\d+\/(\d+)$/, '$1/$2') !== `${piece.at}/${this.w.size}`) { this.drop(x, new Error('another file'), true); return }
      } else if (r.status === 200 && line.official) {
        // Something on the way does not know about parts.
        line.whole = true
        skip = piece.at
      } else { this.drop(x, new Error(`HTTP ${r.status}`), r.status < 500 && r.status !== 429 && r.status !== 408); return }
      if (!r.body) throw new Error('empty answer')
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        if (piece.worker !== x) return
        const now = Date.now()
        if (!x.heard) { x.heard = true; x.since = now }
        x.last = now
        const data = chunk.subarray(skip, skip + piece.to - piece.at)
        skip = Math.max(0, skip - chunk.length)
        if (data.length) {
          await this.file.write(data, 0, data.length, piece.at)
          if (piece.worker !== x) return
          x.got += data.length
          // The end may have come closer meanwhile.
          piece.at = Math.min(piece.at + data.length, piece.to)
          if (x.got > SMALL) line.strikes = 0
        }
        if (piece.at >= piece.to) break
      }
      if (piece.at < piece.to) throw new Error('the connection ended early')
      line.strikes = 0
      this.free(x)
    } catch (e) {
      this.drop(x, e as Error)
    } finally {
      this.free(x)
      this.running--
      x.stop.abort()
      this.fill()
    }
  }
}
