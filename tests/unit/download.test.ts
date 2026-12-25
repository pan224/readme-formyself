/** The download engine against a server on this computer that behaves like bad lines and bad mirrors. */
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, type TestContext } from 'vitest'
import { already, DamagedFile, download, type Progress } from '../../src/main/download'

const file = Buffer.alloc(12_000_000)
for (let i = 0; i < file.length; i += 4) file.writeUInt32LE((i * 2654435761) % 4294967296, i)
const wanted = { name: 'Setup.exe', size: file.length, sha512: createHash('sha512').update(file).digest('base64') }

/** How the server treats a request, by the first part of its path. `speed` is in bytes per second and connection. */
interface Way { speed?: number; status?: number; dead?: boolean; wrong?: boolean; whole?: boolean; breaks?: number; size?: number; crowd?: number }
const from = (base: string, ids: string[]) => ids.map((id) => ({ url: base + id, official: id === 'official' }))
const PACE = 20
/** Milliseconds from one piece of an answer to the next. */
const WAIT = 20

/** A server and a folder for one test, so that they can run side by side. `onTestFinished` is that of the test: the one to import belongs to whichever test began last. */
async function place({ onTestFinished }: TestContext, ways: Record<string, Way>) {
  const dir = mkdtempSync(join(tmpdir(), 'cinnabar-download-'))
  const open: Record<string, number> = {}
  const most: Record<string, number> = {}
  const sent: Record<string, number> = {}
  const requests: string[] = []
  const at = { ways, dir, most, sent, requests, down: false, server: null as unknown as Server }
  at.server = createServer(async (req, res) => {
    const id = req.url!.slice(1)
    const way = at.ways[id] ?? {}
    requests.push(`${id} ${req.headers.range}`)
    if (at.down) { req.socket.destroy(); return }
    if (way.dead) return
    if (way.status) { res.statusCode = way.status; res.end('no'); return }
    const m = way.whole ? null : /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '')
    const [from, to] = m ? [+m[1], +m[2] + 1] : [0, file.length]
    if (m) { res.statusCode = 206; res.setHeader('content-range', `bytes ${from}-${to - 1}/${way.size ?? file.length}`) }
    res.setHeader('content-length', to - from)
    open[id] = (open[id] ?? 0) + 1
    most[id] = Math.max(most[id] ?? 0, open[id])
    res.on('close', () => { open[id]-- })
    const breaks = way.breaks ? way.breaks-- > 0 : false
    for (let i = from, next = 0; i < to && !res.destroyed; i = next) {
      // Beyond `crowd` connections all of them together get slower.
      const speed = way.speed && way.crowd && open[id] > way.crowd ? (way.speed * way.crowd * way.crowd) / open[id] ** 2 : way.speed
      // All lines wait equally often, so that a busy computer, where a wait takes longer, makes all of them slower alike.
      next = Math.min(to, i + (speed ? Math.ceil(speed * WAIT / 1000) : 65536))
      if (breaks && i > from + 50_000) { res.destroy(); return }
      const data = Buffer.from(file.subarray(i, next))
      if (way.wrong) data[7] ^= 1
      // What only waits here when somebody hangs up has not been sent.
      if (!res.write(data)) await new Promise<void>((r) => { const go = () => { res.off('drain', go).off('close', go); r() }; res.on('drain', go).on('close', go) })
      if (res.destroyed) return
      sent[id] = (sent[id] ?? 0) + data.length
      if (speed) await new Promise((r) => setTimeout(r, WAIT))
    }
    res.end()
  })
  await new Promise<void>((r) => at.server.listen(0, '127.0.0.1', r))
  onTestFinished(() => { at.server.closeAllConnections(); at.server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) })
  const base = `http://127.0.0.1:${(at.server.address() as AddressInfo).port}/`
  const run = (ids: string[], o: { signal?: AbortSignal; progress?: (p: Progress) => void } = {}) => download(wanted, dir, from(base, ids), (url, init) => fetch(url, init), o.signal ?? new AbortController().signal, o.progress ?? (() => {}), PACE)
  return Object.assign(at, { run, good: (path: string) => readFileSync(path).equals(file) && readdirSync(dir).join() === wanted.name })
}

describe.concurrent('the download', () => {
  it('uses several connections, and the file is right', async (test) => {
    const t = await place(test, { official: { speed: 6_000_000 } })
    const seen: number[] = []
    expect(t.good(await t.run(['official'], { progress: (p) => seen.push(p.done) }))).toBe(true)
    expect(t.most.official).toBeGreaterThanOrEqual(4)
    expect(seen.every((x, i) => !i || x >= seen[i - 1])).toBe(true)
    // Hardly anything is fetched twice.
    expect(t.sent.official).toBeLessThan(file.length * 1.15)
  })
  it('does not ask again for a file that is there', async (test) => {
    const t = await place(test, {})
    await t.run(['official'])
    t.requests.length = 0
    expect(t.good(await t.run(['official']))).toBe(true)
    expect(t.requests).toEqual([])
    expect(await already(wanted, t.dir)).toBe(file.length)
  })
  it('goes on where it was stopped', async (test) => {
    const t = await place(test, { official: { speed: 1_500_000 } })
    const stop = new AbortController()
    await expect(t.run(['official'], { signal: stop.signal, progress: (p) => { if (p.done > file.length / 3) stop.abort() } })).rejects.toThrow()
    const have = await already(wanted, t.dir)
    expect(have).toBeGreaterThan(file.length / 3)
    for (const k of Object.keys(t.sent)) delete t.sent[k]
    t.ways.official = {}
    expect(t.good(await t.run(['official']))).toBe(true)
    expect(t.sent.official).toBeLessThan((file.length - have) * 1.2 + 500_000)
  })
  it('does not trust notes that do not belong to the file', async (test) => {
    const t = await place(test, { official: { speed: 1_500_000 } })
    const stop = new AbortController()
    await expect(t.run(['official'], { signal: stop.signal, progress: (p) => { if (p.done > 1_000_000) stop.abort() } })).rejects.toThrow()
    expect(await already({ ...wanted, sha512: 'x' }, t.dir)).toBe(0)
    expect(await already({ ...wanted, size: 5 }, t.dir)).toBe(0)
  })
  it('takes most from whoever is fastest', async (test) => {
    const t = await place(test, { official: { speed: 300_000 }, slow: { speed: 200_000 }, fast: { speed: 4_000_000 } })
    expect(t.good(await t.run(['official', 'slow', 'fast']))).toBe(true)
    expect(t.sent.fast).toBeGreaterThan(file.length * 0.6)
  }, 20_000)
  it('gets over breaks, silence, refusals and pages in place of the file', async (test) => {
    const t = await place(test, { official: { speed: 4_000_000, breaks: 3 }, silent: { dead: true }, gone: { status: 404 }, busy: { status: 429 }, page: { whole: true }, old: { size: 99 } })
    expect(t.good(await t.run(['silent', 'gone', 'busy', 'page', 'old', 'official']))).toBe(true)
    // What is of no use for certain is not asked again and again.
    for (const id of ['gone', 'page', 'old']) expect(t.requests.filter((r) => r.startsWith(id)).length, id).toBeLessThanOrEqual(2)
  })
  it('waits for a network that goes away for a while', async (test) => {
    const t = await place(test, { official: { speed: 1_500_000 } })
    let gone = false
    const progress = (p: Progress) => {
      if (gone || p.done < file.length / 4) return
      gone = t.down = true
      t.server.closeAllConnections()
      setTimeout(() => { t.down = false }, 700)
    }
    expect(t.good(await t.run(['official'], { progress }))).toBe(true)
    expect(gone).toBe(true)
  }, 20_000)
  it('starts over from the source itself when a mirror has sent something else', async (test) => {
    const t = await place(test, { official: { speed: 3_000_000 }, wrong: { wrong: true, speed: 3_000_000 } })
    expect(t.good(await t.run(['official', 'wrong']))).toBe(true)
    expect(t.sent.official).toBeGreaterThanOrEqual(file.length)
  }, 20_000)
  it('throws away a file that is wrong at the source, or that only mirrors have sent', async (test) => {
    const t = await place(test, { official: { wrong: true }, wrong: { wrong: true } })
    await expect(t.run(['official'])).rejects.toBeInstanceOf(DamagedFile)
    await expect(t.run(['wrong'])).rejects.toBeInstanceOf(DamagedFile)
    expect(readdirSync(t.dir)).toEqual([])
  })
  it('makes do with a server that always sends everything', async (test) => {
    const t = await place(test, { official: { whole: true } })
    expect(t.good(await t.run(['official']))).toBe(true)
  })
  it('gives up when nobody has the file, and says why', async (test) => {
    const t = await place(test, { official: { status: 404 }, gone: { status: 403 } })
    await expect(t.run(['official', 'gone'])).rejects.toThrow(/HTTP 40/)
  })
  it('stays with few connections where more make it slower', async (test) => {
    const t = await place(test, { official: { speed: 700_000, crowd: 5 } })
    const threads: number[] = []
    expect(t.good(await t.run(['official'], { progress: (p) => threads.push(p.official) }))).toBe(true)
    const late = threads.slice(-Math.floor(threads.length / 2))
    // It keeps trying more now and then, but does not end up where the next test does.
    expect(late.reduce((a, b) => a + b, 0) / late.length).toBeLessThan(12)
  }, 20_000)
  it('uses more connections where that makes it faster', async (test) => {
    const t = await place(test, { official: { speed: 150_000 } })
    let top = 0
    expect(t.good(await t.run(['official'], { progress: (p) => { top = Math.max(top, p.official) } }))).toBe(true)
    expect(top).toBeGreaterThanOrEqual(12)
  }, 30_000)
})
