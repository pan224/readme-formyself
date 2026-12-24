/** Runs Pandoc for the formats this app does not write or read itself. */
import { app } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import { tr } from '../shared/i18n'
import { mapSources } from '../shared/sources'
import type { ExportRequest } from '../shared/types'
import { decode } from './files'
import { localPath } from './images'
import { serverOf } from './protocol'
import { settings } from './store'
import { reachable } from './windows'

export function findPandoc(): string | null {
  const candidates = [settings.pandocPath, join(process.env.LOCALAPPDATA ?? '', 'Pandoc/pandoc.exe'), join(process.env.ProgramFiles ?? '', 'Pandoc/pandoc.exe')]
  // Looked up here because Windows would try the document's folder before the PATH.
  const onPath = (process.env.PATH ?? '').split(';').filter((d) => isAbsolute(d)).map((d) => join(d, 'pandoc.exe'))
  return [...candidates, ...onPath].find((p) => p && existsSync(p)) ?? null
}

export function requirePandoc(): string {
  const exe = findPandoc()
  if (!exe) throw new Error(tr('此格式需要 Pandoc。请从 pandoc.org 安装，或在偏好设置 → 导出中指定路径。', 'This format needs Pandoc. Install it from pandoc.org, or set its path in Preferences → Export.'))
  return exe
}

/** Runs Pandoc with a Lua filter over `input`. */
async function pandoc(args: string[], filter: string, input: string | null, cwd?: string): Promise<string> {
  const exe = requirePandoc()
  const lua = join(app.getPath('temp'), `cinnabar-${randomUUID()}.lua`)
  await writeFile(lua, filter)
  try {
    return await new Promise((resolve, reject) => {
      const p = spawn(exe, [...args, '--lua-filter', lua], { cwd, windowsHide: true })
      let out = ''
      let err = ''
      p.stdout.setEncoding('utf8').on('data', (d) => { out += d })
      p.stderr.setEncoding('utf8').on('data', (d) => { err += d })
      p.on('error', reject)
      p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim() || `pandoc exited with code ${code}`))))
      p.stdin.on('error', () => { /* reported through 'close' */ })
      p.stdin.end(input ?? '')
    })
  } finally { await rm(lua, { force: true }) }
}

/** Turns the marks that `editor/html.ts` leaves for notes into notes of the target format. */
const EXPORT_FILTER = `
local notes = {}
return {
  { Div = function(d)
      local n = d.identifier:match '^md%-notedef%-(%d+)$'
      if n then notes[n] = d.content return {} end
      if d.classes:includes 'md-notes' then return {} end
    end },
  { Span = function(s)
      local n = s.identifier:match '^md%-note%-(%d+)$'
      if n then return pandoc.Note(notes[n] or {}) end
    end },
}
`

/** An address without the signs that stand for others in HTML. */
export const plainAddress = (raw: string): string => raw.replace(/&#(\d+);/g, (_x, c) => String.fromCharCode(Number(c))).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** Ways to name another computer that only Windows and Pandoc understand: `file://///server/x`, `\\\\?\\UNC\\server\\x`. */
function leadsAway(src: string): boolean {
  let s = src.trim()
  try { s = decodeURIComponent(s) } catch { /* as it is */ }
  const [, file, slashes, rest] = /^(file:)?([\\/]*)([^]*)$/i.exec(s)!
  if (slashes.length > 1 && /^[?.][\\/]/.test(rest)) return true
  return slashes.length > (file ? 3 : 2) && !reachable('\\\\' + rest)
}

/** Without pictures from other computers this app would not load either, and without frames: Pandoc would fetch their pages. */
const guarded = (html: string, source: string | null): string =>
  mapSources(html, (raw) => {
    const src = plainAddress(raw)
    const path = localPath(src, source)
    return leadsAway(src) || path && serverOf(path) && !reachable(path) ? '' : raw
  })
  .replace(/<iframe\b[^>]*>\s*<\/iframe>/g, (m) => { const src = / src="([^"]*)"/.exec(m)?.[1]; return src ? `<a href="${src}">${src}</a>` : '' })

export async function convertTo(format: string, r: ExportRequest, path: string): Promise<void> {
  const dir = r.sourcePath ? dirname(r.sourcePath) : undefined
  await pandoc(['-f', 'html', '-t', format, '--standalone', '-o', path, ...(dir ? ['--resource-path', dir] : []), ...(r.toc ? ['--toc', '--metadata', `toc-title=${tr('目录', 'Contents')}`] : []),
    ...Object.entries(r.meta ?? {}).flatMap(([k, v]) => ['--metadata', `${k}=${v}`])], EXPORT_FILTER, guarded(r.html, r.sourcePath), dir)
}

/**
 * Title, authors and the like go to the top of the text: in Word they are ordinary paragraphs to the reader.
 * Pictures become plain Markdown ones, which HTML sizes and captions would prevent.
 */
const IMPORT_FILTER = `
local function plain(img)
  img.attr = pandoc.Attr()
  img.src = img.src:gsub('\\\\', '/')
  return img
end
return {
  { Image = plain,
    Span = function(s)
      local src = s.attributes['original-image-src']
      if src then return pandoc.Image(s.content, src) end
    end,
    Figure = function(f)
      local images = {}
      f.content:walk { Image = function(i) images[#images + 1] = i end }
      if #images ~= 1 then return end
      local caption = pandoc.utils.blocks_to_inlines(f.caption.long)
      if #caption > 0 then images[1].caption = caption end
      return pandoc.Para { images[1] }
    end },
  { Pandoc = function(doc)
      local top = pandoc.List {}
      local function add(value, make)
        if not value then return end
        local kind = pandoc.utils.type(value)
        if kind == 'List' then for _, v in ipairs(value) do add(v, make) end return end
        if kind == 'Blocks' then value = pandoc.utils.blocks_to_inlines(value) elseif kind ~= 'Inlines' then value = pandoc.Inlines(pandoc.utils.stringify(value)) end
        if #value > 0 then top:insert(make(value)) end
      end
      local first = doc.blocks[1]
      local title = doc.meta.title and pandoc.utils.stringify(doc.meta.title)
      if not (first and first.t == 'Header' and pandoc.utils.stringify(first) == title) then add(doc.meta.title, function(x) return pandoc.Header(1, x) end) end
      for _, k in ipairs { 'subtitle', 'author', 'date' } do add(doc.meta[k], pandoc.Para) end
      top:extend(doc.blocks)
      return pandoc.Pandoc(top)
    end },
}
`
/** The beginning of an address on another computer, with two slashes or more than three. */
const AWAY = /file:(?=(?:[\\/]|%2f|%5c){2}(?!(?:[\\/]|%2f|%5c))|(?:[\\/]|%2f|%5c){4})/gi
const TEXT = new Set(['html', 'latex', 'rst', 'org', 'mediawiki', 'dokuwiki', 'textile', 'opml', 'ipynb', 'csv'])

/** Reads a document of another format as Markdown. Its pictures are written to `media`. */
export async function convertFrom(file: string, media: string): Promise<string> {
  const ext = extname(file).slice(1).toLowerCase()
  const from = ({ tex: 'latex', ltx: 'latex', rest: 'rst', wiki: 'mediawiki', htm: 'html' } as Record<string, string>)[ext] ?? ext
  const args = ['-f', from, '--wrap=none', '--resource-path', dirname(file), '--extract-media', media]
  let input: string | null = null
  if (TEXT.has(from)) {
    // Pandoc only reads UTF-8.
    const buf = await readFile(file)
    const named = from === 'html' ? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(buf.toString('latin1', 0, 2048))?.[1] : undefined
    input = decode(buf, named && !/^utf-?8$/i.test(named) ? named : undefined).content
      // Without a page address Pandoc takes `//host/x.png` for a file on another computer, and asking for that sends the Windows login there.
      .replace(/(?<=["'(\[{=\s])\/\/(?=[\w.-]+\/)/g, 'https://')
      .replace(from === 'latex' ? AWAY : new RegExp(`${AWAY.source}|\\\\\\\\(?=[\\w.?-]+\\\\)|(?<=["'(\\[{=\\s])[\\\\/]{3,}(?=[\\w.?-]+[\\\\/])`, 'gi'), 'blocked:')
      .replace(/<iframe\b[\s\S]*?(?:<\/iframe>|$)/gi, '')
  } else args.push('--sandbox', file)
  // `$`x`$` and math code blocks are how GitHub writes formulas; older versions do not know the switch for it.
  const run = (to: string) => pandoc([...args, '-t', to], IMPORT_FILTER, input, dirname(file))
  return await run('gfm+tex_math_dollars-tex_math_gfm').catch((e: Error) => (/extension/i.test(e.message) ? run('gfm+tex_math_dollars') : Promise.reject(e)))
}

export const importName = (file: string): string => basename(file, extname(file))
