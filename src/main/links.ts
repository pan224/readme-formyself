/** Which documents refer to one, found by reading them all once and remembering what they link to. */
import { readFile, stat } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SearchHit } from '../shared/types'
import { decode, isMarkdown, walk } from './files'

/** Like a hit of the search. `to` is the document it leads to, in lower case. */
interface Link extends Omit<SearchHit, 'path'> { to: string }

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
  return isMarkdown(s) ? resolve(dir, s).toLowerCase() : null
}

/** A piece of a line as one reads it: links as their words, without most signs. */
const words = (s: string) => s.replace(/!?\[((?:[^[\]\\]|\\.)*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|~~|==|`|<[^>]*>/g, '').replace(/\\(?=[[\]()*_`])/g, '')

/** The links to documents in a text that lies in the folder `dir`. */
export function linksIn(text: string, dir: string): Link[] {
  const out: Link[] = []
  let fence = ''
  for (const [line, raw] of text.split(/\r?\n/).entries()) {
    const f = /^\s*(?:[>*+-]\s+|\d+[.)]\s+)*(`{3,}|~{3,})/.exec(raw)?.[1]
    if (fence) { if (f?.startsWith(fence) && !raw.replace(/^[\s>]*[`~]+/, '').trim()) fence = ''; continue }
    if (f) { fence = f; continue }
    if (!/\]\(|\]:|href/i.test(raw)) continue
    // Code shows how a link is written; it is none.
    const s = raw.replace(/(`+)(?!`).*?(?<!`)\1(?!`)/g, (x) => ' '.repeat(x.length))
    for (const m of s.matchAll(LINK)) {
      const to = target(m[2] ?? m[4] ?? m[5], dir)
      if (!to) continue
      const end = m.index + m[0].length
      const [, before] = /^[\s>#|]*(?:[*+-]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?(.*)$/.exec(words(raw.slice(Math.max(0, m.index - 400), m.index)))!
      const tag = m[5] !== undefined
      const after = raw.slice(end, end + 400)
      const label = words(tag ? /^(.*?)<\/a>/i.exec(after)?.[1] ?? m[5] : m[1] ?? m[3]) || basenameOf(to)
      const head = before.length > 24 ? '…' + before.slice(-24) : before
      out.push({ line, to, text: (head + label + words(tag ? after.replace(/^.*?<\/a>/i, '') : m[3] ? '' : after)).slice(0, 200), start: head.length, end: head.length + label.length })
    }
  }
  return out
}
const basenameOf = (path: string) => path.replace(/^.*[\\/]/, '')

/** What each document links to, as of when it was read. */
const read = new Map<string, { mtime: number; size: number; links: Link[] }>()

async function linksOf(path: string): Promise<Link[]> {
  const info = await stat(path).catch(() => null)
  if (!info || info.size > 5_000_000) return []
  const known = read.get(path)
  if (known && known.mtime === info.mtimeMs && known.size === info.size) return known.links
  const buf = await readFile(path).catch(() => null)
  if (!buf) return []
  const links = linksIn(decode(buf).content, dirname(path))
  if (read.size > 50_000) read.clear()
  read.set(path, { mtime: info.mtimeMs, size: info.size, links })
  return links
}

/** The places in the documents below `root` that lead to `path`. */
export async function linksTo(path: string, root: string, stop: AbortSignal): Promise<SearchHit[]> {
  const to = resolve(path).toLowerCase()
  const hits: SearchHit[] = []
  let batch: string[] = []
  const look = async () => {
    const files = batch
    batch = []
    const all = await Promise.all(files.map(linksOf))
    for (const [i, file] of files.entries()) for (const { to: there, ...x } of all[i]) if (there === to) hits.push({ path: file, ...x })
  }
  for await (const file of walk(root, isMarkdown, 50_000)) {
    if (file.toLowerCase() === to || batch.push(file) < 32) continue
    await look()
    if (stop.aborted || hits.length > 500) return stop.aborted ? [] : hits
  }
  await look()
  return stop.aborted ? [] : hits
}
