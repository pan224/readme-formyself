/** What stands in the documents of a folder: which of them refer to one, their titles and headings. All are read once, and then only what has changed. */
import { readFile, stat } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mapAddresses, MOST_LINKS, type Around } from '../shared/addresses'
import { chaptersOf, headingFor, outlineOf, outsideFences, readable, words } from '../shared/outline'
import type { DocOutline, LinkHit, LinkPreview, LinkTarget } from '../shared/types'
import { decode, isMarkdown, look as isThere, walk } from './files'

/** `to` is the document it leads to, in lower case. */
interface Link extends Omit<LinkHit, 'path' | 'chapters'> { to: string }

const LINK = /(?<!\\)\[((?:[^[\]\\]|\\.|\[[^[\]]{0,100}\]){0,300})\]\(\s*(<[^<>]*>|(?:[^\s()<>]|\([^\s()]*\)){1,1000})[^)]{0,300}\)|^ {0,3}\[([^\]]+)\]:\s*(<[^<>]*>|\S+)|<a\s[^>]{0,300}?href\s*=\s*["']([^"']*)["'][^>]{0,300}>/gi

function target(address: string, dir: string): string | null {
  let s = address.replace(/^<(.*)>$/, '$1')
  try {
    if (/^file:/i.test(s)) s = fileURLToPath(s)
    else if (/^[a-z][a-z0-9+.-]+:/i.test(s)) return null
    else s = decodeURIComponent(s.replace(/[#?].*$/, ''))
  } catch {
    if (/^file:/i.test(s)) return null
    s = s.replace(/[#?].*$/, '')
  }
  if (!s) return null
  // As following such a link does.
  if (!extname(s)) s += '.md'
  return isMarkdown(s) ? resolve(dir, s) : null
}
const partOf = (address: string): string => /#([^#]*?)>?$/.exec(address)?.[1] ?? ''

/** The links to documents in a text that lies in the folder `dir`. */
export function linksIn(text: string, dir: string): Link[] {
  const out: Link[] = []
  for (const [line, raw] of outsideFences(text)) {
    if (!/\]\(|\]:|href/i.test(raw)) continue
    // Code shows how a link is written; it is none.
    const s = raw.replace(/(`+)(?!`).*?(?<!`)\1(?!`)/g, (x) => ' '.repeat(x.length))
    for (const m of s.matchAll(LINK)) {
      const address = m[2] ?? m[4] ?? m[5]
      const to = target(address, dir)?.toLowerCase()
      if (!to) continue
      const end = m.index + m[0].length
      const [, before] = /^[\s>#|]*(?:[*+-]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?(.*)$/.exec(words(raw.slice(Math.max(0, m.index - 400), m.index)))!
      const tag = m[5] !== undefined
      const after = raw.slice(end, end + 400)
      const label = words(tag ? /^(.*?)<\/a>/i.exec(after)?.[1] ?? m[5] : m[1] ?? m[3]) || basenameOf(to)
      const head = before.length > 24 ? '…' + before.slice(-24) : before
      out.push({ line, to, heading: partOf(address), source: raw.slice(m.index, end), at: m.index, text: (head + label + words(tag ? after.replace(/^.*?<\/a>/i, '') : m[3] ? '' : after).replace(/^\s*\|/.test(raw) ? /\s*\|\s*$/ : /$^/, '')).slice(0, 200), start: head.length, end: head.length + label.length })
    }
  }
  return out
}
const basenameOf = (path: string) => path.replace(/^.*[\\/]/, '')

export interface Address { address: string; around: Around }
interface Known { mtime: number; size: number; links: (Link & { chapters: string[] })[]; outline: DocOutline; addresses: Address[] }
/** All addresses in a text, each once. */
export function addressesIn(text: string): Address[] {
  if (!/\]\(|\]:|(?:href|src|poster|srcset)\s*=|[`~]\s*wavedrom|typora-root-url/i.test(text)) return []
  const out = new Map<string, Address>()
  mapAddresses(text, (address, around) => { out.set(`${around} ${address}`, { address, around }); return null })
  return [...out.values()]
}
/** What each document says, as of when it was read. */
const read = new Map<string, Known>()

async function look(path: string): Promise<Known | null> {
  const info = await stat(path).catch(() => null)
  if (!info || info.size > 20_000_000) return null
  const known = read.get(path)
  if (known && known.mtime === info.mtimeMs && known.size === info.size) return known
  const buf = await readFile(path).catch(() => null)
  if (!buf) return null
  const { content } = decode(buf)
  const outline = { path, ...outlineOf(content) }
  const links = linksIn(content, dirname(path)).map((x) => ({ ...x, chapters: chaptersOf(outline.headings, outline.headings.findLastIndex((h) => h.line <= x.line)) }))
  // These are pieces cut out of the text, and a piece keeps its whole text in memory for as long as it is in use itself.
  // Written anew, they are all that stays of a document.
  const now: Known = { mtime: info.mtimeMs, size: info.size, ...structuredClone({ links, outline, addresses: addressesIn(content) }) }
  if (read.size > 50_000) read.clear()
  read.set(path, now)
  return now
}
/** Goes through the documents below `root`, until `each` returns false or nobody waits for it any more. */
async function through(root: string, stop: AbortSignal, each: (path: string, doc: Known) => boolean | void): Promise<void> {
  let batch: string[] = []
  const next = async () => {
    const files = batch
    batch = []
    const all = await Promise.all(files.map(look))
    return !stop.aborted && files.every((path, i) => !all[i] || each(path, all[i]) !== false)
  }
  for await (const file of walk(root, isMarkdown, 50_000)) if (batch.push(file) >= 32 && !await next()) return
  await next()
}

/** The places in the documents below `root` that lead to `path`. */
export async function linksTo(path: string, root: string, stop: AbortSignal): Promise<LinkHit[]> {
  const to = resolve(path).toLowerCase()
  const hits: LinkHit[] = []
  await through(root, stop, (path, { links }) => {
    if (path.toLowerCase() !== to) for (const { to: there, ...x } of links) if (there === to) hits.push({ path, ...x })
    return hits.length <= MOST_LINKS
  })
  return stop.aborted ? [] : hits
}

/** Where addresses in the document `doc` lead. `mayLook`: whether a path may be touched, which one on another computer may not without the user. */
export async function targetsOf(doc: string, addresses: string[], mayLook: (path: string) => boolean): Promise<(LinkTarget | null)[]> {
  return Promise.all(addresses.map(async (address) => {
    const path = target(address, dirname(doc))
    if (!path || path.toLowerCase() === resolve(doc).toLowerCase()) return null
    const info = mayLook(path) ? await isThere(path) : undefined
    const want = partOf(address)
    // Formulas have names as well, which only the parser knows.
    const known = want && info && !want.startsWith('eq-') ? await look(path) : null
    const heading = known && headingFor(known.outline.headings, want)
    return { path, there: info === undefined ? null : !!info, part: heading?.text ?? (want && '#' + readable(want)), partLost: !!known && !heading }
  }))
}

/** More than anybody sees of it. */
const PIECE = 5000
/** The text that an address in `doc` leads to, as far as one wants to see it at a glance. */
export async function previewOf(doc: string, address: string, mayLook: (path: string) => boolean): Promise<LinkPreview | null> {
  const [to] = await targetsOf(doc, [address], mayLook)
  if (!to) return null
  const known = to.there ? await look(to.path) : null
  const buf = known && await readFile(to.path).catch(() => null)
  if (!buf) return { ...to, text: '', defs: '' }
  const { content } = decode(buf)
  const { headings } = known.outline
  const lines = content.split(/\r?\n/)
  const at = headings.indexOf(headingFor(headings, partOf(address))!)
  const whole = at < 0 ? lines : lines.slice(headings[at].line, headings.find((x, i) => i > at && x.level <= headings[at].level)?.line)
  let text = whole.join('\n')
  if (text.length > PIECE) text = text.slice(0, text.lastIndexOf('\n', PIECE) + 1 || PIECE)
  return { ...to, text, defs: [...outsideFences(content)].filter(([, x]) => /^ {0,3}\[[^\]]+\]:/.test(x)).map(([, x]) => x).join('\n\n') }
}

/** The addresses in all documents below `root` that have any. */
export async function addressesBelow(root: string): Promise<{ path: string; addresses: Address[] }[]> {
  const out: { path: string; addresses: Address[] }[] = []
  await through(root, new AbortController().signal, (path, { addresses }) => { if (addresses.length) out.push({ path, addresses }) })
  return out
}

/** Titles and headings of all documents below `root`. */
export async function outlines(root: string, stop: AbortSignal, titles = false): Promise<DocOutline[]> {
  const out: DocOutline[] = []
  await through(root, stop, (_path, { outline }) => { out.push(titles ? { ...outline, headings: [] } : outline) })
  return stop.aborted ? [] : out
}
