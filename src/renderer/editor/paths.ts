/** Path helpers for the sandboxed renderer (no Node `path`). Windows paths, either slash. */

const FILE_URL = 'cinnabar://file/'

export const dirname = (p: string): string => p.replace(/[\\/][^\\/]*$/, '')
export const basename = (p: string): string => p.replace(/^.*[\\/]/, '')
export const stem = (p: string): string => basename(p).replace(/\.[^.]+$/, '')
export const joinPath = (dir: string, name: string): string => dir.replace(/[\\/]$/, '') + '\\' + name
export const isInside = (path: string, dir: string): boolean => path.toLowerCase().startsWith(dir.toLowerCase().replace(/[\\/]$/, '') + '\\')

/** The way from a folder to a file, by way of `..` if need be. */
export function relativePath(dir: string, path: string): string {
  const [a, b] = [dir, path].map((p) => p.split(/[\\/]/).filter(Boolean))
  let same = 0
  while (same < a.length && same < b.length - 1 && a[same].toLowerCase() === b[same].toLowerCase()) same++
  return [...a.slice(same).map(() => '..'), ...b.slice(same)].join('\\')
}
/** A path as the address of a link: only what would end or change it is written with percent signs. */
export const linkAddress = (path: string): string => path.replace(/\\/g, '/').replace(/[\s()<>#?%&`]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))

const IS_ABS = /^(?:[a-z]:[\\/]|\\\\)/i

export function resolvePath(dir: string, rel: string): string {
  const unc = /^[\\/]{2}/.test(dir)
  const parts = IS_ABS.test(rel) ? [] : dir.split(/[\\/]/).filter(Boolean)
  for (const p of rel.split(/[\\/]/)) {
    if (p === '..') { if (parts.length > 1) parts.pop() } else if (p && p !== '.') parts.push(p)
  }
  return (unc || rel.startsWith('\\\\') ? '\\\\' : '') + parts.join('\\')
}

export interface PathContext {
  docPath: string | null
  rootUrl: string | null
  /** Counts up when another picture takes over a file name, by lower-case path: the browser would go on showing the old one. */
  versions?: ReadonlyMap<string, number>
}

/** Turns an image/video `src` into a URL this window can load. */
export function resolveSrc(src: string, ctx: PathContext): string {
  let s = src.trim()
  if (ctx.rootUrl && s.startsWith('/') && !s.startsWith('//')) s = ctx.rootUrl.replace(/[\\/]$/, '') + s
  if (s.startsWith('//')) return 'https:' + s
  if (/^file:\/\/(?![a-z]:)[^/]/i.test(s)) s = '\\\\' + s.slice(7)
  else if (/^file:\/\//i.test(s)) s = s.replace(/^file:\/\/\/?/i, '')
  else if (/^[a-z][a-z0-9+.-]+:/i.test(s)) return s
  s = s.replace(/[?#].*$/, '')
  try { s = decodeURIComponent(s) } catch { /* literal percent sign */ }
  if (!IS_ABS.test(s)) {
    if (!ctx.docPath) return src
    s = resolvePath(dirname(ctx.docPath), s)
  }
  const path = s.replace(/\//g, '\\')
  const version = ctx.versions?.get(path.toLowerCase())
  return FILE_URL + encodeURIComponent(path) + (version ? '?v=' + version : '')
}

/** The local file an image address leads to, or null. */
export function localFile(src: string, ctx: PathContext): string | null {
  const url = resolveSrc(src, ctx)
  return url.startsWith(FILE_URL) ? decodeURIComponent(url.slice(FILE_URL.length).replace(/\?.*$/, '')) : null
}
