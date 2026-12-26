/** File names of inserted images: `chapter-2-original.png`, or `chapter-2.png` for pictures that never had a name. */
import type { Settings } from './types'

/** A chapter as part of a file name. The number that follows must stay recognizable, so no hyphen comes before a digit. */
export function chapterName(text: string): string {
  const cut = [...text.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim().replace(/\s+/g, '_').replace(/-(?=\d)/g, '_')].slice(0, 40).join('')
  return cut.replace(/[._]+$/, '')
}

export const imageName = (chapter: string, n: number, original: string): string =>
  `${chapter}-${n}${original ? '-' + [...original].slice(0, 80).join('') : ''}`

export function parseImageName(stem: string): { chapter: string; n: number; original: string } | null {
  const m = /^(.+?)-(\d+)(?:-(.+))?$/.exec(stem)
  return m && { chapter: m[1], n: Number(m[2]), original: m[3] ?? '' }
}

/** The name of a picture before it was put into a chapter, for one that has been in this document with its `chapters`, or comes out of a folder for such pictures. A chapter that is only a number says too little. */
export function nameBefore(stem: string, folder: string, chapters: readonly string[]): string {
  const name = parseImageName(stem)
  return name && (chapters.some((x) => x.toLowerCase() === name.chapter.toLowerCase() && !/^[\d.]+$/.test(x)) || /[\\/](?:asset[\\/][^\\/]+[\\/]image|image_md)[\\/]?$/i.test(folder)) ? name.original : stem
}

/** Pictures of a document have a folder that is called after it. */
export const IMAGE_FOLDER = './asset/${filename}/image'
/** Where they went up to version 0.9.1. Those of older documents still are there, and are looked after as before. */
export const OLD_FOLDER = './image_md'

/** Folder that inserted images are copied to, as written in the settings or the document; null to leave them where they are. */
export function imageFolder(s: Settings, copyTo: string | null, docStem: string): string | null {
  const action = s.imageInsertAction
  const folder = copyTo ?? (action === 'copyToFolder' ? s.imageFolder : action === 'copyToAssets' ? './assets' : action === 'copyToNamedAssets' ? './${filename}.assets' : null)
  // Windows takes no folder with a dot or a blank at its end.
  return folder?.trim() ? folder.trim().replace(/\$\{filename\}(?=[\\/]|$)/g, () => docStem.replace(/[. ]+$/, '') || docStem).replaceAll('${filename}', () => docStem) : null
}
/** Where files go that a document needs and that are no pictures: into `other` beside a folder called `image`, else to the pictures. */
export const folderBeside = (folder: string): string => folder.replace(/(^|[\\/])image(?=[\\/]*$)/i, '$1other')
/** The folder for pictures, the one for other files, and with the settings as they come the one of older versions. */
export function ownFolders(s: Settings, copyTo: string | null, docStem: string): string[] {
  const folder = imageFolder(s, copyTo, docStem)
  if (!folder) return []
  const usual = !copyTo && s.imageInsertAction === 'copyToFolder' && s.imageFolder === IMAGE_FOLDER
  return [folder, folderBeside(folder), ...(usual ? [OLD_FOLDER] : [])]
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
/** A text without the signs that HTML and Markdown know for letters. */
const spelledOut = (text: string): string => text.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#x([\da-f]{1,6}));/gi, (all, name?: string, ten?: string, hex?: string) => {
  const code = name ? 0 : ten ? Number(ten) : parseInt(hex!, 16)
  return name ? NAMED[name.toLowerCase()] : code > 31 && code < 0x110000 ? String.fromCodePoint(code) : all
})

/**
 * Whether a text may name a file in any way: as it is, in a URL, escaped, or in HTML. Says yes when in doubt. `any` is
 * `oneOf` the names (`nameSought`) that will be asked about.
 */
export function mayMention(text: string, any?: (text: string) => boolean): (name: string) => boolean {
  const decoded = text.replace(/(?:%[\da-f]{2})+/gi, (x) => { try { return decodeURIComponent(x) } catch { return x } })
  const all = [text, decoded, spelledOut(decoded), decoded.replace(/\\([!-/:-@[-`{-~])/g, '$1')].join('\n').normalize().toLowerCase()
  if (any && !any(all)) return () => false
  return (name) => all.includes(name.normalize().toLowerCase())
}

const parts = (p: string) => p.replace(/\\/g, '/').split('/').filter((x) => x && x !== '.')
/** The name of a file as `leadsTo` and `mayMention` look for it in a text. */
export const nameSought = (path: string): string => parts(path.normalize().toLowerCase()).at(-1) ?? ''
/**
 * Whether one of these words is in a text, found by going through it once. For hundreds of file names that are looked for
 * in every document of a folder: most documents have none of them, which is known then without asking for each.
 */
export function oneOf(words: string[]): (text: string) => boolean {
  const all = [...new Set(words)].filter(Boolean)
  if (!all.length) return () => false
  const sign = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // Names of files end in few ways. So only the places where such an ending stands are looked at, and there the names
  // of each length that could end at it: that takes the same time for three thousand names as for three.
  const byEnd = new Map<string, { names: Set<string>; lengths: Set<number> }>()
  for (const w of all) {
    const end = w.slice(Math.max(0, w.lastIndexOf('.')))
    const group = byEnd.get(end) ?? { names: new Set(), lengths: new Set() }
    byEnd.set(end, group)
    group.names.add(w)
    group.lengths.add(w.length)
  }
  const ends = [...byEnd.keys()]
  try {
    if (ends.some((end) => end[0] !== '.') || ends.length > 30) {
      const any = new RegExp(all.map(sign).join('|'))
      return (text) => any.test(text)
    }
    const where = new RegExp(`(?=${ends.map(sign).join('|')})`, 'g')
    return (text) => {
      where.lastIndex = 0
      for (let m; (m = where.exec(text)); where.lastIndex = m.index + 1) {
        // All of them, because one ending can begin with another.
        for (const end of ends) {
          if (!text.startsWith(end, m.index)) continue
          const { names, lengths } = byEnd.get(end)!
          const stop = m.index + end.length
          for (const length of lengths) if (stop >= length && names.has(text.slice(stop - length, stop))) return true
        }
      }
      return false
    }
  } catch { return () => true /* too many for one expression */ }
}

/**
 * Whether a text in the folder `dir` leads to a file, given by its full path: in other folders there can be files of the
 * same name. Any way of writing the address counts, wherever it stands, so it says yes when in doubt. `any` is `oneOf` the
 * names (`nameSought`) of all files that will be asked about.
 */
export function leadsTo(text: string, dir: string, any?: (text: string) => boolean): (path: string) => boolean {
  const plain = text.replace(/(?:%[\da-f]{2})+/gi, (x) => { try { return decodeURIComponent(x) } catch { return x } })
  const all = [...new Set([plain, spelledOut(plain), plain.replace(/\\([!-/:-@[-`{-~])/g, '$1')])].map((t) => t.normalize().toLowerCase())
  if (any && !all.some(any)) return () => false
  const here = parts(dir.normalize().toLowerCase())
  const resolved = (address: string) => {
    const a = parts(address.replace(/^file:\/*(?=[a-z]:)/, '').replace(/^file:/, ''))
    const out = /^[a-z]:$/.test(a[0] ?? '') || /^[\\/]{2}|^file:/.test(address) ? [] : [...here]
    for (const p of a) if (p === '..') out.pop(); else out.push(p)
    return out.join('/')
  }
  return (path) => {
    const to = parts(path.normalize().toLowerCase())
    const name = to.at(-1)!
    const full = to.join('/')
    for (const t of all) for (let i = t.indexOf(name); i >= 0; i = t.indexOf(name, i + 1)) {
      const before = t.slice(Math.max(0, i - 400), i).replace(/^[^]*[\n\r]/, '')
      if (before && !/[\s\\/(<"'=[\]{}|>,:;]$/.test(before)) continue
      // Nobody knows where the address begins, as folders may have spaces and brackets in their names.
      for (const at of [0, ...Array.from(before.matchAll(/[\s(<"'=[\]{}|>,:;]/g), (m) => m.index + 1)]) {
        const address = before.slice(at) + name
        if (resolved(address) === full || /^[\\/](?![\\/])/.test(address) && full.endsWith('/' + parts(address).join('/'))) return true
      }
    }
    return false
  }
}

/**
 * Counts how often a document names a file, as it is or percent-encoded. A longer name that ends the same is another file.
 * `any` is `oneOf` the names, in capitals, that will be asked about: where there is none of them, nothing else is counted either.
 */
export function mentionCounter(text: string, any?: (text: string) => boolean): (name: string) => number {
  const plain = text.replace(/(?:%[\da-f]{2})+/gi, (x) => { try { return decodeURIComponent(x) } catch { return x } })
  // Hundreds of names are looked for in every document of a folder, mostly in vain. In capitals, whatever `i` takes for the same is the same.
  const capitals = plain.toUpperCase()
  if (any && !any(capitals)) return () => 0
  return (name) => !capitals.includes(name.toUpperCase()) ? 0 : plain.match(new RegExp(`(?<![^\\s\\\\/(<"'=])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi'))?.length ?? 0
}
