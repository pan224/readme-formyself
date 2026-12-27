/** Links after a file or folder has got another place: those that lead there, and those that lead elsewhere from there. */
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { addressKey, mapAddresses, type Around } from '../shared/addresses'
import type { ImageMove, MovedLinks } from '../shared/types'
import { isMarkdown } from './files'
import { addressesBelow, addressesIn, type Address } from './links'

export interface Move { from: string; to: string }

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const shift = (path: string, from: string, to: string): string | null =>
  same(path, from) ? to : (path + sep).toLowerCase().startsWith((from + sep).toLowerCase()) ? to + path.slice(from.length) : null
const serverOf = (path: string) => /^\\\\[^\\]+/.exec(path)?.[0].toLowerCase()

/** Splits an address into the file it names and what comes after that. Null for the web and for places in the same document. */
function read(address: string): { path: string; rest: string; file: boolean; literal: boolean } | null {
  const file = /^file:/i.test(address)
  if (!file && /^(?:[a-z][a-z0-9+.-]+:|\/\/|#|\?|$)/i.test(address)) return null
  const at = address.search(/[?#]/)
  const rest = at < 0 ? '' : address.slice(at)
  const own = at < 0 ? address : address.slice(0, at)
  try { return { path: file ? fileURLToPath(own) : decodeURIComponent(own), rest, file, literal: false } } catch { return file ? null : { path: own, rest, file, literal: true } }
}

/** Writes the address of a file in the way another one is written. */
function write(old: string, around: Around, path: string, dir: string, noExtension: boolean): string {
  const { rest, file, literal, path: before } = read(old)!
  const quote = (s: string) => (around === 'attribute' ? s.replace(/['"]/g, (c) => (c === '"' ? '%22' : '%27')) : s)
  if (file) return quote(pathToFileURL(path).href.replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))) + rest
  const way = relative(dir, path)
  let to = /^[a-z]:|^\\\\/i.test(before) || isAbsolute(way) ? path : isAbsolute(before) ? path.replace(/^[a-z]:/i, '') : /^\.[\\/]/.test(old) && !way.startsWith('..') ? `.\\${way}` : way
  if (noExtension && !extname(to.slice(0, -extname(to).length))) to = to.slice(0, -extname(to).length)
  const own = old.slice(0, old.length - rest.length)
  // What stays the same stays as it was written.
  const spelled = new Map(literal ? [] : own.split(/[\\/]/).map((s) => [decodeURIComponent(s), s]))
  const letters = /%[89a-f][\da-f]/i.test(own)
  const spell = (s: string) => spelled.get(s) ?? quote(s.replace(around === 'brackets' ? /[<>#?%&]/g : letters ? /[^\w.~!*:-]+/g : /[\s()<>#?%&`]/g, (c) => encodeURIComponent(c).replace(/[()']/g, (x) => '%' + x.charCodeAt(0).toString(16))))
  return to.split(sep).map(spell).join(own.includes('\\') && !own.includes('/') ? '\\' : '/') + rest
}

const info = (path: string) => stat(path).catch(() => null)
async function alike(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([info(a), info(b)])
  if (!x?.isFile() || !y?.isFile() || x.size !== y.size) return false
  // A save that renames pictures may take one away at this moment.
  const [p, q] = await Promise.all([a, b].map((f) => readFile(f).catch(() => null)))
  return !!p && !!q && p.equals(q)
}
/** Whether a file is there, asked once each: hundreds of documents may lead to the same one. */
function asker(): (path: string) => Promise<boolean> {
  const known = new Map<string, Promise<boolean>>()
  return (path) => {
    const key = path.toLowerCase()
    let yes = known.get(key)
    if (!yes) known.set(key, yes = info(path).then((x) => !!x))
    return yes
  }
}

/** What addresses in the document `doc` have to be now that these files, given by their paths, are elsewhere. */
export function addressesAfter(doc: string, addresses: Address[], moves: ImageMove[]): Record<string, string> {
  const next = new Map(moves.map((m) => [m.from.toLowerCase(), m.to]))
  const out: Record<string, string> = {}
  for (const { address, around } of addresses) {
    const named = read(address)
    const to = named?.path.trim() && next.get(resolve(dirname(doc), normalize(named.path)).toLowerCase())
    if (to) out[addressKey(address, around)] = write(address, around, to, dirname(doc), false)
  }
  return out
}
/** The text of a document whose files are elsewhere now. */
export function withFiles(text: string, doc: string, moves: ImageMove[]): string {
  const addresses = addressesAfter(doc, addressesIn(text), moves)
  return mapAddresses(text, (address, around) => addresses[addressKey(address, around)])
}

/** Which addresses of the document `doc`, given by where it is now, have to be others after the move. */
export async function newAddresses(doc: string, addresses: Address[], { from, to }: Move, there = asker()): Promise<Record<string, string>> {
  const was = shift(doc, to, from)
  const [oldDir, dir] = [dirname(was ?? doc), dirname(doc)]
  const out: Record<string, string> = {}
  for (const { address, around } of addresses) {
    const named = read(address)
    if (!named || !named.path.trim()) continue
    const old = resolve(oldDir, normalize(named.path))
    const now = resolve(dir, normalize(named.path))
    // Merely looking at another computer sends it the user's login.
    if (serverOf(old) && serverOf(old) !== serverOf(doc)) continue
    for (const added of extname(old) ? [''] : ['', '.md']) {
      const moved = shift(old + added, from, to)
      if (!moved && !was) continue
      const target = moved ?? old + added
      if (same(target, now + added)) { if (await there(target)) break; continue }
      if (!await there(target)) continue
      // A picture that went along with the document, while others go on using the old one.
      if (!moved && !isMarkdown(target) && await alike(target, now + added)) break
      out[addressKey(address, around)] = write(address, around, target, dir, !!added)
      break
    }
  }
  return out
}

/** The documents below `root` that show a file, or have a link to it. */
export async function leadingTo(path: string, root: string): Promise<string[]> {
  const hint = basename(path, extname(path)).toLowerCase()
  return (await addressesBelow(root)).filter(({ path: doc, addresses }) => addresses.some(({ address }) => {
    const named = address.includes('%') || address.toLowerCase().includes(hint) ? read(address) : null
    return !!named?.path.trim() && same(resolve(dirname(doc), normalize(named.path)), path)
  })).map((x) => x.path)
}

/** The documents below `root` with addresses that have to change after the move, in their files or in `texts`, which are not saved yet. */
export async function movedLinks(move: Move, root: string, texts: { path: string; text: string }[] = []): Promise<MovedLinks[]> {
  const out: MovedLinks[] = []
  const there = asker()
  // Most documents have nothing to do with it.
  const hint = basename(move.from, extname(move.from)).toLowerCase()
  const all = new Map((await addressesBelow(root)).map((x) => [x.path.toLowerCase(), x]))
  for (const { path, text } of texts) if (shift(path, root, root)) {
    const known = all.get(path.toLowerCase())
    all.set(path.toLowerCase(), { path: known?.path ?? path, addresses: [...known?.addresses ?? [], ...addressesIn(text)] })
  }
  for (const { path, addresses } of all.values()) {
    const own = !!shift(path, move.to, move.from)
    const some = own ? addresses : addresses.filter(({ address }) => address.includes('%') || address.toLowerCase().includes(hint))
    if (!some.length) continue
    const found = await newAddresses(path, some, move, there)
    if (Object.keys(found).length) out.push({ path, own, addresses: found })
  }
  return out
}
