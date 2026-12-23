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

/** Folder that inserted images are copied to, as written in the settings or the document; null to leave them where they are. */
export function imageFolder(s: Settings, copyTo: string | null, docStem: string): string | null {
  const action = s.imageInsertAction
  const folder = copyTo ?? (action === 'copyToFolder' ? s.imageFolder : action === 'copyToAssets' ? './assets' : action === 'copyToNamedAssets' ? './${filename}.assets' : null)
  return folder?.trim() ? folder.trim().replaceAll('${filename}', docStem) : null
}

/** Whether a text may name a file in any way: as it is, in a URL, escaped, or in HTML. Says yes when in doubt. */
export function mayMention(text: string): (name: string) => boolean {
  const decoded = text.replace(/(?:%[\da-f]{2})+/gi, (x) => { try { return decodeURIComponent(x) } catch { return x } })
  const all = [text, decoded, decoded.replace(/&amp;/gi, '&'), decoded.replace(/\\([!-/:-@[-`{-~])/g, '$1')].join('\n').normalize().toLowerCase()
  return (name) => all.includes(name.normalize().toLowerCase())
}

/** Counts how often a document names a file, as it is or percent-encoded. A longer name that ends the same is another file. */
export function mentionCounter(text: string): (name: string) => number {
  const plain = text.replace(/(?:%[\da-f]{2})+/gi, (x) => { try { return decodeURIComponent(x) } catch { return x } })
  // Hundreds of names are looked for in every document of a folder, mostly in vain. In capitals, whatever `i` takes for the same is the same.
  const capitals = plain.toUpperCase()
  return (name) => !capitals.includes(name.toUpperCase()) ? 0 : plain.match(new RegExp(`(?<![^\\s\\\\/(<"'=])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi'))?.length ?? 0
}
