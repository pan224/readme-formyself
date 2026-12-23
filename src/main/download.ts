/**
 * Fetching one large file over a slow or unsteady line: in parts side by side, each going on where it stopped, also
 * after the app has been closed. The parts lie in `dir` until all are there and the whole has the right checksum.
 */
import { session } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

export interface Wanted { url: string; name: string; size: number; sha512: string }

const PARTS = 4
/** Slow is fine, silence is not. */
const SILENCE = 20_000
const TRIES = 6

const sizeOf = async (path: string): Promise<number> => (await stat(path).catch(() => null))?.size ?? 0
let sessions = 0
/**
 * Over a connection of its own. Within one session Chromium would send all parts over a single connection, and after
 * that has died without a word, every further try as well.
 */
export const freshFetch = (url: string, init: RequestInit): Promise<Response> => session.fromPartition(`update-${sessions++}`, { cache: false }).fetch(url, { cache: 'no-store', ...init })
const wait = (ms: number, signal: AbortSignal) => new Promise<void>((done) => { const t = setTimeout(done, ms); signal.addEventListener('abort', () => { clearTimeout(t); done() }, { once: true }) })

async function sha512Of(path: string): Promise<string> {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('base64')
}

/** How much of the file is there already. */
export async function already({ name, size }: Wanted, dir: string): Promise<number> {
  if (await sizeOf(join(dir, name))) return size
  let sum = 0
  for (const f of await readdir(dir).catch(() => [])) if (f.startsWith(name + '.part')) sum += await sizeOf(join(dir, f))
  return Math.min(sum, size)
}

/** Resolves with the path of the finished file. `progress` is told how many bytes are there. */
export async function download(w: Wanted, dir: string, signal: AbortSignal, progress: (done: number) => void, damaged: () => Error): Promise<string> {
  const path = join(dir, w.name)
  await mkdir(dir, { recursive: true })
  if (await sizeOf(path)) {
    if (await sha512Of(path) === w.sha512) return path
    await rm(path, { force: true })
  }
  const length = Math.ceil(w.size / PARTS)
  const parts = Array.from({ length: PARTS }, (_, i) => ({ i, path: `${path}.part${i}`, from: i * length, size: Math.max(0, Math.min(length, w.size - i * length)), done: 0 }))
  for (const p of parts) {
    p.done = await sizeOf(p.path)
    if (p.done > p.size) { await rm(p.path); p.done = 0 }
  }
  const tell = () => progress(parts.reduce((sum, p) => sum + p.done, 0))
  tell()

  // One part that fails for good ends the others.
  const all = new AbortController()
  const stop = () => all.abort()
  signal.addEventListener('abort', stop, { once: true })
  if (signal.aborted) stop()
  const fetchAll = async (p: (typeof parts)[number]) => {
    for (let failed = 0; p.done < p.size;) {
      const before = p.done
      const one = new AbortController()
      const stopOne = () => one.abort()
      all.signal.addEventListener('abort', stopOne, { once: true })
      let timer = setTimeout(stopOne, SILENCE)
      const out = await open(p.path, 'a')
      try {
        all.signal.throwIfAborted()
        const r = await freshFetch(w.url, { signal: one.signal, headers: { Range: `bytes=${p.from + p.done}-${p.from + p.size - 1}` } })
        // It will say the same the next time.
        if (r.status >= 400 && r.status < 500) failed = TRIES
        if ((r.status !== 206 && r.status !== 200) || !r.body) throw new Error(`HTTP ${r.status}`)
        // Something on the way does not know about parts and sends the whole file.
        let skip = r.status === 200 ? p.from + p.done : 0
        for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
          clearTimeout(timer)
          timer = setTimeout(stopOne, SILENCE)
          // Never more than was asked for: the parts are joined by their length.
          const piece = chunk.subarray(skip, skip + p.size - p.done)
          skip = Math.max(0, skip - chunk.length)
          if (piece.length) await out.writeFile(piece)
          p.done += piece.length
          tell()
          if (p.done === p.size) break
        }
        if (p.done < p.size) throw new Error('the connection ended early')
      } catch (e) {
        if (all.signal.aborted) throw e
        failed = p.done > before ? 1 : failed + 1
        if (failed >= TRIES) throw e
        await wait(500 * 2 ** failed, all.signal)
      } finally {
        clearTimeout(timer)
        all.signal.removeEventListener('abort', stopOne)
        await out.close()
      }
    }
  }
  try {
    const ended = await Promise.allSettled(parts.map((p) => fetchAll(p).catch((e) => { stop(); throw e })))
    // The first to fail stopped the others, whose errors only say so.
    const why = ended.flatMap((x) => (x.status === 'rejected' ? [x.reason as Error] : []))
    signal.throwIfAborted()
    if (why.length) throw why.find((e) => e.name !== 'AbortError') ?? why[0]
  } finally { signal.removeEventListener('abort', stop) }

  const whole = await open(path + '.whole', 'w')
  try { for (const p of parts) if (p.size) for await (const chunk of createReadStream(p.path)) await whole.writeFile(chunk as Buffer) } finally { await whole.close() }
  const right = await sha512Of(path + '.whole') === w.sha512
  if (right) await rename(path + '.whole', path)
  for (const f of await readdir(dir)) if (f !== w.name) await rm(join(dir, f), { force: true })
  if (!right) throw damaged()
  return path
}
