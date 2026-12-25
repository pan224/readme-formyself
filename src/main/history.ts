/**
 * Earlier versions of documents, kept in a folder of the app: nothing appears beside the documents. Every document has
 * a folder named after its path, with that path in `path.txt` and each version as a file whose name says when the text
 * was written, when it was replaced, and how many characters it has. Pictures are not kept, but the app renames them as
 * chapters change, and their folder with the document: `names.json` says when and how, so that a version shows them where
 * they are now. Knows nothing of Electron.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import { bytesOf, textOf } from '../shared/bytes'
import { addressKey, mapAddresses } from '../shared/addresses'
import { countChars } from '../shared/count'
import type { DocVersion, ImageMove } from '../shared/types'

interface Kept extends DocVersion {
  /** When it was replaced by the next text. How long it is kept counts from here: a text from years ago that is changed today was still in use yesterday. */
  replaced: number
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Of texts that were saved in a row, one is kept for each of these spans. */
const GAP = HOUR / 6
/** For one document, in bytes. Only texts with pictures in them come near it. */
const MOST = 64 * 1024 * 1024
const LONGEST = 20_000_000
const NAME = /^(\d+)-(\d+)-(\d+)\.gz$/

/** File names of pictures as they stand in the text, before and after, and when they changed. */
interface Renaming {
  time: number
  names: Record<string, string>
  /** Or files that went to another folder: their paths, as seen from the document. */
  files?: Record<string, string>
  /** Or addresses of links, by `addressKey`, after something was moved that they lead to, or the document itself. */
  addresses?: Record<string, string>
  /** What was replaced from here on is the text from before that change of addresses, and shows them as they were. */
  since?: number
}
/** Two pictures may have changed names with each other, so all of one time are replaced at once. */
const rewrite = (text: string, { names }: Renaming): string => {
  const old = Object.keys(names).sort((a, b) => b.length - a.length).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return old.length ? text.replace(new RegExp(`(?<=[/\\\\])(?:${old.join('|')})`, 'g'), (x) => names[x]) : text
}

export const plain = (text: string): string => text.replace(/\r\n?/g, '\n')

/** Whether a text is worth keeping when `next` takes its place at `now`. `last` is when the newest version was written. */
export function worthKeeping(written: number, now: number, last: number | null, chars: number, next: number): boolean {
  // It is what somebody left in the evening, or one of many that were saved while writing.
  if (last === null || now - written >= GAP || written - last >= GAP) return true
  // Much was deleted, perhaps by mistake.
  return chars - next >= Math.min(200, Math.max(20, chars / 5))
}

const dayOf = (time: number): number => { const d = new Date(time); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY) }

/** The versions that are not needed any more: all of the last day stay, then the last of each day for a month, then the last of each week for a year. */
export function outdated<T extends { replaced: number }>(versions: T[], now: number): T[] {
  const seen = new Set<string>()
  return [...versions].sort((a, b) => b.replaced - a.replaced).filter(({ replaced }) => {
    const age = now - replaced
    if (age < DAY) return false
    if (age >= 365 * DAY) return true
    const day = dayOf(replaced)
    const span = age < 30 * DAY ? `day ${day}` : `week ${Math.floor((day + 3) / 7)}`
    if (seen.has(span)) return true
    seen.add(span)
    return false
  })
}

export class History {
  private turn: Promise<unknown> = Promise.resolve()
  /** `withFiles` changes the addresses in the text of a document whose files have moved. */
  constructor(private root: string, private withFiles: (text: string, doc: string, moves: ImageMove[]) => string = (text) => text) {}

  /** One after the other: a rename must not come between two steps of something else. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.turn.then(work)
    this.turn = done.catch(() => { /* whoever asked is told */ })
    return done
  }
  /** Resolves when nothing is being written any more. */
  async done(): Promise<void> { for (let was; was !== this.turn;) { was = this.turn; await was } }

  private folder(path: string): string { return join(this.root, createHash('sha256').update(path.toLowerCase()).digest('hex').slice(0, 24)) }
  private async read(folder: string): Promise<Kept[]> {
    const names = await readdir(folder).catch(() => [])
    return names.flatMap((id): Kept[] => { const m = NAME.exec(id); return m ? [{ id, time: +m[1], replaced: +m[2], chars: +m[3] }] : [] }).sort((a, b) => b.time - a.time || b.replaced - a.replaced)
  }
  private async textIn(folder: string, id: string): Promise<string | null> {
    const [, time, replaced] = NAME.exec(id) ?? []
    if (!time) return null
    try {
      const text = textOf(await promisify(gunzip)(await readFile(join(folder, id))))
      // The document may have moved as well since then, and its files with it: only the way from one to the other counts.
      const at = (path: string) => join('C:\\_', path)
      return (await this.names(folder)).filter((x) => x.time > +time && !(x.since && +replaced >= x.since)).reduce((t, x) =>
        (x.addresses ? mapAddresses(t, (address, around) => x.addresses![addressKey(address, around)]) : x.files ? this.withFiles(t, at('_.md'), Object.entries(x.files).map(([from, to]) => ({ from: at(from), to: at(to) }))) : rewrite(t, x)), text)
    } catch { return null }
  }
  private async names(folder: string): Promise<Renaming[]> {
    try {
      const list: Renaming[] = JSON.parse(await readFile(join(folder, 'names.json'), 'utf8'))
      return list.filter((x) => Number.isFinite(x.time) && [x.names, x.files ?? {}, x.addresses ?? {}].every((all) => Object.values(all).every((to) => typeof to === 'string')))
    } catch { return [] }
  }
  /** Pictures of a document have other file names now. */
  renamed(path: string, names: Record<string, string>, now = Date.now()): Promise<void> { return this.note(path, { time: now, names }) }
  /** Files of a document, given by their paths, lie elsewhere now. */
  relocated(path: string, moves: ImageMove[], now = Date.now()): Promise<void> {
    const seen = (file: string) => relative(dirname(path), file)
    return this.note(path, { time: now, names: {}, files: Object.fromEntries(moves.map((m) => [seen(m.from), seen(m.to)])) })
  }
  /** Its links are others now. `more` finds out the same for those that only the versions have. */
  readdressed(path: string, addresses: Record<string, string>, more: (texts: string[]) => Promise<Record<string, string>>, since: number, now = Date.now()): Promise<void> {
    return this.inTurn(async () => {
      const folder = this.folder(path)
      const texts = (await Promise.all((await this.read(folder)).map(({ id }) => this.textIn(folder, id)))).filter((x) => x !== null)
      if (texts.length) await this.write(path, { time: now, since, names: {}, addresses: { ...await more(texts), ...addresses } })
    })
  }
  private note(path: string, what: Renaming): Promise<void> { return this.inTurn(() => this.write(path, what)) }
  private async write(path: string, what: Renaming): Promise<void> {
    if (!Object.keys(what.addresses ?? what.files ?? what.names).length) return
    const folder = this.folder(path)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'path.txt'), path)
    const list = (await this.names(folder)).filter((x) => what.time - x.time < 366 * DAY)
    await writeFile(join(folder, 'names.json'), JSON.stringify([...list, what]))
  }

  /**
   * Keeps a text that is about to be replaced by `next`. Without `next` it is kept in any case, except when it is there
   * already. `written` is when the text itself was saved.
   */
  keep(path: string, content: string, written: number, next?: string, now = Date.now()): Promise<void> {
    return this.inTurn(async () => {
      const text = plain(content)
      if (!text.trim() || text.length > LONGEST || next !== undefined && plain(next) === text) return
      const folder = this.folder(path)
      const versions = await this.read(folder)
      const chars = countChars(text)
      const time = Math.floor(Math.min(written || now, now))
      const last = versions[0]
      if (next !== undefined && !worthKeeping(time, now, last?.time ?? null, chars, countChars(next))) return
      if (last?.chars === chars && await this.textIn(folder, last.id) === text) return
      await mkdir(folder, { recursive: true })
      await writeFile(join(folder, 'path.txt'), path)
      const id = `${time}-${now}-${chars}.gz`
      // Half a file must not count as a version.
      await writeFile(join(folder, 'new'), await promisify(gzip)(bytesOf(text)))
      await rename(join(folder, 'new'), join(folder, id))
      const all = [...versions, { id, time, replaced: now, chars }]
      const old = new Set(outdated(all, now))
      for (const { id: x } of old) await rm(join(folder, x), { force: true })
      if (text.length > 500_000) await this.limit(folder, all.filter((v) => !old.has(v)))
    })
  }
  private async limit(folder: string, versions: Kept[]): Promise<void> {
    let size = 0
    for (const { id } of versions.sort((a, b) => b.replaced - a.replaced)) {
      size += await stat(join(folder, id)).then((s) => s.size, () => 0)
      if (size > MOST) await rm(join(folder, id), { force: true })
    }
  }

  /** What there is of a document, the newest first. */
  versions(path: string): Promise<DocVersion[]> {
    return this.inTurn(async () => (await this.read(this.folder(path))).map(({ id, time, chars }) => ({ id, time, chars })))
  }
  text(path: string, id: string): Promise<string | null> { return this.inTurn(() => this.textIn(this.folder(path), id)) }

  /** A file or a folder has another path now. What there was of another file of that name is joined with it. */
  moved(from: string, to: string): Promise<void> {
    return this.inTurn(async () => {
      const move = async (old: string, path: string) => {
        const [a, b] = [this.folder(old), this.folder(path)]
        if (a !== b) {
          if (existsSync(b)) {
            for (const { id } of await this.read(a)) await rename(join(a, id), join(b, id))
            const names = [...await this.names(a), ...await this.names(b)].sort((x, y) => x.time - y.time)
            if (names.length) await writeFile(join(b, 'names.json'), JSON.stringify(names))
            await rm(a, { recursive: true, force: true })
          } else await rename(a, b)
        }
        await writeFile(join(b, 'path.txt'), path)
      }
      if (existsSync(this.folder(from))) await move(from, to)
      const inside = (from + sep).toLowerCase()
      for (const { path } of await this.all()) if (path.toLowerCase().startsWith(inside)) await move(path, to + path.slice(from.length))
    })
  }
  private async all(): Promise<{ folder: string; path: string }[]> {
    const names = await readdir(this.root).catch(() => [])
    return (await Promise.all(names.map(async (name) => {
      const folder = join(this.root, name)
      const path = await readFile(join(folder, 'path.txt'), 'utf8').catch(() => null)
      return path === null ? [] : [{ folder, path }]
    }))).flat()
  }

  /** Documents that nobody has saved for long have versions that are too old, too. */
  tidy(now = Date.now()): Promise<void> {
    return this.inTurn(async () => {
      for (const { folder } of await this.all()) {
        const versions = await this.read(folder)
        const old = outdated(versions, now)
        for (const { id } of old) await rm(join(folder, id), { force: true })
        if (old.length === versions.length) await rm(folder, { recursive: true, force: true })
      }
    })
  }
  size(): Promise<number> {
    return this.inTurn(async () => {
      const names = await readdir(this.root, { recursive: true }).catch(() => [])
      return (await Promise.all(names.map((name) => stat(join(this.root, name)).then((s) => (s.isFile() ? s.size : 0), () => 0)))).reduce((a, b) => a + b, 0)
    })
  }
  clear(): Promise<void> { return this.inTurn(() => rm(this.root, { recursive: true, force: true })) }
}
