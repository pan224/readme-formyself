import { app, net, protocol, session } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { basename, extname, join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ThemeInfo } from '../shared/types'
import { tr } from '../shared/i18n'
import { lookFor } from './files'
import { userDir } from './store'

/**
 * `cinnabar://` hosts:
 *   app/…            built renderer files
 *   file/<encoded>   local media referenced by a document (extension allow-list)
 *   theme/<path>     theme CSS and its assets; user themes shadow built-in ones
 *   export/<id>      in-memory HTML being printed or converted
 */
export const SCHEME = 'cinnabar'
const MEDIA = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif', '.apng', '.tif', '.tiff',
  '.mp4', '.webm', '.ogv', '.mov', '.m4v', '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.pdf'])

export const exportPages = new Map<string, string>()

export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true } }
  ])
}

const builtinThemes = () => (app.isPackaged ? join(process.resourcesPath, 'themes') : join(app.getAppPath(), 'resources/themes'))

/** Joins below `root`, refusing paths that escape it. */
function inside(root: string, rel: string): string | null {
  const p = normalize(join(root, rel))
  return p.startsWith(root + sep) ? p : null
}

/** Server of a network path such as `\\\\server\\share\\x`, or null for a local one. */
export const serverOf = (path: string | null) => /^[\\/]{2}([^\\/]+)/.exec(path ?? '')?.[1].toLowerCase() ?? null

export function handleScheme(reachable: (path: string) => boolean): void {
  // A web page in a frame of a document must not read what lies on this computer. Its requests do not say where they come from.
  session.defaultSession.webRequest.onBeforeRequest({ urls: [`${SCHEME}://*/*`] }, ({ frame }, answer) => answer({ cancel: !!frame && frame !== frame.top }))
  const notFound = () => new Response('Not found', { status: 404 })
  protocol.handle(SCHEME, async (req) => {
    const url = new URL(req.url)
    const rel = decodeURIComponent(url.pathname.slice(1))
    let path: string | null = null
    if (url.host === 'app') path = inside(join(import.meta.dirname, '../renderer'), rel)
    else if (url.host === 'file') path = MEDIA.has(extname(rel).toLowerCase()) && reachable(normalize(rel)) ? normalize(rel) : null
    else if (url.host === 'theme') {
      const user = inside(userDir('themes'), rel)
      path = user && existsSync(user) ? user : inside(builtinThemes(), rel)
    } else if (url.host === 'export') {
      const html = exportPages.get(rel)
      return html === undefined ? notFound() : new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    }
    // Pictures may lie on a computer that does not answer, and nothing else may wait for that.
    if (!path || !(url.host === 'file' ? await lookFor(path) : existsSync(path))) return notFound()
    // Chromium does not open such long paths, Node does.
    if (path.length >= 260) return new Response(await readFile(path), { headers: extname(path).toLowerCase() === '.svg' ? { 'content-type': 'image/svg+xml' } : {} })
    return net.fetch(pathToFileURL(path).href, { headers: req.headers })
  })
}

/** Listing order of the built-in themes: light papers, then dark ones, and those of a group side by side. */
const ORDER = ['sujian', 'minimal', 'zhuqing', 'github', 'tuzhi', 'serif', 'newspaper', 'xinjian', 'xuetao', 'night', 'dengxia', 'ciqing', 'beita']
const CHROME_VARS = new Set(['bg-color', 'text-color', 'side-bar-bg-color', 'control-text-color', 'control-text-hover-color', 'item-hover-bg-color', 'active-file-bg-color', 'active-file-text-color',
  'active-file-border-color', 'primary-color', 'on-primary-color', 'meta-content-color', 'md-char-color', 'table-border-color', 'select-text-bg-color', 'heading-font'].map((v) => '--' + v))

const isDarkHex = (color = '') => {
  const hex = /^#([\da-f]{3}|[\da-f]{6})\b/i.exec(color)?.[1]
  if (!hex) return false
  const [r, g, b] = (hex.length === 3 ? [...hex].map((c) => c + c) : hex.match(/../g)!).map((x) => parseInt(x, 16))
  return 0.299 * r + 0.587 * g + 0.114 * b < 128
}

function describe(id: string, css: string, builtin: boolean): ThemeInfo {
  // Built-in themes name themselves in a leading comment: `@theme 中文 | English`, and `@group` and `@about` in the same way.
  const said = (what: string) => { const m = new RegExp(`@${what}\\s+([^|*\\n]+)\\|([^|*\\n]+)`).exec(css); return m && tr(m[1].trim(), m[2].trim()) }
  const vars: Record<string, string> = {}
  for (const [, name, value] of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) if (CHROME_VARS.has(name)) vars[name] ??= value.trim()
  return {
    id, builtin, vars, dark: isDarkHex(vars['--bg-color']),
    group: said('group') ?? '', about: said('about') ?? '',
    label: said('theme') ?? id.split(/[-_]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '),
    heading: /\bh1\b[^{}]*\{[^}]*?(?<![\w-])color\s*:\s*([^;}]+)/.exec(css)?.[1].trim() ?? null
  }
}

const themePath = (id: string) => {
  const file = basename(id) + '.css'
  return existsSync(userDir('themes', file)) ? userDir('themes', file) : join(builtinThemes(), file)
}

export async function listThemes(): Promise<ThemeInfo[]> {
  const read = async (dir: string, builtin: boolean) => Promise.all((await readdir(dir).catch(() => [] as string[]))
    .filter((f) => f.endsWith('.css') && !f.endsWith('.user.css'))
    .map(async (f) => describe(basename(f, '.css'), await readFile(join(dir, f), 'utf8').catch(() => ''), builtin)))
  const [own, user] = await Promise.all([read(builtinThemes(), true), read(userDir('themes'), false)])
  const place = (t: ThemeInfo) => (ORDER.indexOf(t.id) + ORDER.length + 1) % (ORDER.length + 1)
  return [...own.filter((t) => !user.some((u) => u.id === t.id)).sort((a, b) => place(a) - place(b)), ...user]
}

export const themeCss = (id: string): Promise<string> => readFile(themePath(id), 'utf8').catch(() => '')

/** Colours to create a window with, so it does not flash white before its page has loaded. */
export function themeColors(id: string): { color: string; symbolColor: string } {
  let css = ''
  try { css = readFileSync(themePath(id), 'utf8') } catch { /* missing theme: defaults below */ }
  const { vars } = describe(id, css, true)
  return { color: vars['--bg-color']?.startsWith('#') ? vars['--bg-color'] : '#ffffff', symbolColor: vars['--control-text-color']?.startsWith('#') ? vars['--control-text-color'] : '#6b7178' }
}
