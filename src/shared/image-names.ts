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

/** Whether a text may name a file in any way: as it is, in a URL, escaped, or in HTML. Says yes when in doubt. */
export function mayMention(text: string): (name: string) => boolean {
  const decoded = text.replace(/(?:%[\da-f]{2})+/gi, (x) => { try { return decodeURIComponent(x) } catch { return x } })
  const all = [text, decoded, decoded.replace(/&amp;/gi, '&'), decoded.replace(/\\([!-/:-@[-`{-~])/g, '$1')].join('\n').normalize().toLowerCase()
  return (name) => all.includes(name.normalize().toLowerCase())
}

/**
 * Whether a text in the folder `dir` leads to a file, given by its full path: in other folders there can be files of the
 * same name. Any way of writing the address counts, wherever it stands, so it says yes when in doubt.
 */
export function leadsTo(text: string, dir: string): (path: string) => boolean {
  const parts = (p: string) => p.replace(/\\/g, '/').split('/').filter((x) => x && x !== '.')
  const plain = text.replace(/(?:%[\da-f]{2})+/gi, (x) => { try { return decodeURIComponent(x) } catch { return x } })
  const all = [...new Set([plain, plain.replace(/&amp;/gi, '&'), plain.replace(/\\([!-/:-@[-`{-~])/g, '$1')])].map((t) => t.normalize().toLowerCase())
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

/** Counts how often a document names a file, as it is or percent-encoded. A longer name that ends the same is another file. */
export function mentionCounter(text: string): (name: string) => number {
  const plain = text.replace(/(?:%[\da-f]{2})+/gi, (x) => { try { return decodeURIComponent(x) } catch { return x } })
  // Hundreds of names are looked for in every document of a folder, mostly in vain. In capitals, whatever `i` takes for the same is the same.
  const capitals = plain.toUpperCase()
  return (name) => !capitals.includes(name.toUpperCase()) ? 0 : plain.match(new RegExp(`(?<![^\\s\\\\/(<"'=])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi'))?.length ?? 0
}
