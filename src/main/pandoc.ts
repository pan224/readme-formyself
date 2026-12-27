/** Runs Pandoc for the formats this app does not write or read itself. */
import { app } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { tr } from '../shared/i18n'
import { slug } from '../shared/outline'
import { mapSources } from '../shared/sources'
import type { ExportRequest } from '../shared/types'
import { finishContents, finishWord, readZip } from './docx'
import { decode, lookFor, noAnswer } from './files'
import { eachPart, titleFromHeading, withLanguages, withoutWrappers, wordsIn, type Doc } from './from-html'
import { localPath } from './images'
import { serverOf } from './protocol'
import { settings } from './store'
import { reachable } from './windows'

export function findPandoc(): string | null {
  const candidates = [settings.pandocPath, join(process.env.LOCALAPPDATA ?? '', 'Pandoc/pandoc.exe'), join(process.env.ProgramFiles ?? '', 'Pandoc/pandoc.exe')]
  // Looked up here because Windows would try the document's folder before the PATH.
  const onPath = (process.env.PATH ?? '').split(';').filter((d) => isAbsolute(d)).map((d) => join(d, 'pandoc.exe'))
  return [...candidates, ...onPath].find((p) => p && statSync(p, { throwIfNoEntry: false })?.isFile()) ?? null
}

export function requirePandoc(): string {
  const exe = findPandoc()
  if (!exe) throw new Error(tr('此格式需要 Pandoc。请从 pandoc.org 安装，或在偏好设置 → 导出中指定路径。', 'This format needs Pandoc. Install it from pandoc.org, or set its path in Preferences → Export.'))
  return exe
}

const WARNINGS = /^\[WARNING\].*\n?(?:[ \t]+.*\n?)*/gm
/** Runs Pandoc over `input`, with a Lua filter if one is given, in the folder of a document. `warn` gets what it had to leave out. */
async function pandoc(args: string[], filter: string | null, input: string | null, dir?: string, warn?: (what: string[]) => void): Promise<string> {
  const exe = requirePandoc()
  // Windows starts nothing in a folder that is gone or has a long name. Pandoc is told of it by `--resource-path` as well.
  const cwd = dir && dir.length < 248 && await stat(dir).then((s) => s.isDirectory(), () => false) ? dir : undefined
  const lua = join(app.getPath('temp'), `cinnabar-${randomUUID()}.lua`)
  if (filter) await writeFile(lua, filter)
  try {
    return await new Promise((resolve, reject) => {
      const p = spawn(exe, [...args, ...(filter ? ['--lua-filter', lua] : [])], { cwd, windowsHide: true })
      let out = ''
      let err = ''
      p.stdout.setEncoding('utf8').on('data', (d) => { out += d })
      p.stderr.setEncoding('utf8').on('data', (d) => { err += d })
      p.on('error', reject)
      p.on('close', (code) => {
        if (code === 0) { warn?.(err.match(WARNINGS) ?? []); resolve(out) } else reject(new Error(err.replace(WARNINGS, '').trim() || err.trim() || `pandoc exited with code ${code}`))
      })
      for (const pipe of [p.stdin, p.stdout, p.stderr]) pipe.on('error', () => { /* reported through 'close' or 'error' */ })
      p.stdin.end(input ?? '')
    })
  } finally { await rm(lua, { force: true }) }
}

/** Turns the marks that `editor/html.ts` leaves for notes into notes of the target format, and references to formulas into LaTeX. */
const EXPORT_FILTER = `
local notes = {}
local function mark(s, note)
  local n = s.identifier:match '^md%-note%-(%d+)$'
  if n then return note(n) end
  if s.classes:includes 'md-tex' then return pandoc.RawInline('latex', pandoc.utils.stringify(s)) end
end
-- Word has no notes in notes: what the inner one says stands there in brackets.
local function said(n, within)
  local function inner(k)
    if within[k] or not notes[k] then return {} end
    within[k] = true
    local text = pandoc.utils.blocks_to_inlines(said(k, within))
    within[k] = nil
    text:insert(1, pandoc.Str '（')
    text:insert(pandoc.Str '）')
    return text
  end
  return pandoc.Div(notes[n]):walk({ Span = function(s) return mark(s, inner) end }).content
end
return {
  { Div = function(d)
      local n = d.identifier:match '^md%-notedef%-(%d+)$'
      if n then notes[n] = d.content return {} end
      if d.classes:includes 'md-notes' then return {} end
      if d.classes:includes 'md-tex' then return pandoc.RawBlock('latex', pandoc.utils.stringify(d)) end
    end },
  { Span = function(s) return mark(s, function(n) return pandoc.Note(notes[n] and said(n, { [n] = true }) or {}) end) end },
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

const isAway = (src: string, source: string | null): boolean => {
  const path = localPath(src, source)
  return leadsAway(src) || !!path && !!serverOf(path) && !reachable(path)
}

/** Without pictures from other computers this app would not load either, and without frames: Pandoc would fetch their pages. */
const guarded = (html: string, source: string | null): string =>
  mapSources(html, (raw) => (isAway(plainAddress(raw), source) ? '' : raw))
  .replace(/<iframe\b[^>]*>\s*<\/iframe>/g, (m) => { const src = / src="([^"]*)"/.exec(m)?.[1]; return src ? `<a href="${src}">${src}</a>` : '' })

/** The Word file that gives the looks, copied: while it is open in Word, Pandoc may not read it. */
async function wordTemplate(copy: string): Promise<boolean> {
  const from = settings.wordTemplate
  if (!from) return false
  const fail = (zh: string, en: string) => new Error(`${tr(zh, en)}\n${from}\n\n${tr('可以在“文件 → 导出 → Word 模板”里另选一个，或选“不使用”。', 'Choose another one in File → Export → Word Template, or none.')}`)
  const there = await lookFor(from)
  if (there === undefined) throw fail(`打不开 Word 模板。${noAnswer()}`, `Cannot open the Word template. ${noAnswer()}`)
  if (!there) throw fail('找不到 Word 模板：', 'The Word template is not there:')
  const buf = await readFile(from).catch(() => null)
  if (!buf || !readZip(buf)?.some((e) => e.name.toString() === 'word/styles.xml')) throw fail('这个文件不能用作 Word 模板，需要 .docx 或 .dotx：', 'This file cannot be a Word template, which has to be .docx or .dotx:')
  await writeFile(copy, buf)
  return true
}

/** Resolves with a word to the user about what the format cannot hold, or nothing. */
export async function convertTo(format: string, r: ExportRequest, path: string): Promise<string | undefined> {
  if (format === 'docx') {
    const temp = join(app.getPath('temp'), `cinnabar-${randomUUID()}`)
    const [template, made] = [temp + '-template.docx', temp + '.docx']
    try {
      const own = await wordTemplate(template)
      const said = await convert(format, r, made, own ? ['--reference-doc', template] : [])
      const plain = await readFile(made)
      const { file, contents } = finishContents(own ? finishWord(plain) : plain, tr('目录', 'Contents'))
      await writeFile(path, file)
      return [said, contents && tr('目录的页码要由 Word 来填：在目录上点右键，选“更新域”', 'Word fills in the page numbers of the contents: right-click them and choose Update Field')].filter(Boolean).join(tr('；', '; ')) || undefined
    } finally { await Promise.all([template, made].map((x) => rm(x, { force: true }))) }
  }
  return convert(format, r, path)
}

async function convert(format: string, r: ExportRequest, path: string, more: string[] = []): Promise<string | undefined> {
  let left: string[] = []
  const dir = r.sourcePath ? dirname(r.sourcePath) : undefined
  await pandoc(['-f', 'html', '-t', format, '--standalone', '-o', path, ...more, ...(format === 'epub' ? ['--mathml'] : []), ...(dir ? ['--resource-path', dir] : []), ...(r.toc ? ['--toc', '--metadata', `toc-title=${tr('目录', 'Contents')}`] : []),
    ...Object.entries(r.meta ?? {}).flatMap(([k, v]) => ['--metadata', `${k}=${v}`])], EXPORT_FILTER, guarded(r.html, r.sourcePath), dir, (what) => { left = what })
  const formulas = left.flatMap((x) => /Could not convert TeX math ([^]*?), rendering as TeX/.exec(x)?.[1].trim().replace(/\s+/g, ' ') ?? [])
  const pictures = left.flatMap((x) => /(?:Could not fetch resource|Could not find image) '?(.*?)'?(?::|,|\n|$)/.exec(x)?.[1] ?? [])
  const short = (x: string) => (x.length > 40 ? x.slice(0, 40) + '…' : x)
  return [
    formulas.length && tr(`有 ${formulas.length} 个公式转换不了，留着 LaTeX 的写法：${short(formulas[0])}`, `${formulas.length} formulas could not be converted and stay as LaTeX: ${short(formulas[0])}`),
    pictures.length && tr(`有 ${pictures.length} 张图片没有找到：${short(decodeURI(pictures[0].replace(/%(?![\da-f]{2})/gi, '%25')))}`, `${pictures.length} pictures were not found: ${short(pictures[0])}`)
  ].filter(Boolean).join(tr('；', '; ')) || undefined
}

/**
 * Title, authors and the like go to the top of the text: in Word they are ordinary paragraphs to the reader.
 * Pictures become plain Markdown ones, which HTML sizes and captions would prevent. A figure can also hold a table,
 * or text beside its picture, and of that nothing may get lost.
 */
const IMPORT_FILTER = `
local function only_picture(blocks)
  if #blocks ~= 1 or not (blocks[1].t == 'Plain' or blocks[1].t == 'Para') then return false end
  for _, x in ipairs(blocks[1].content) do
    local empty = x.t == 'Space' or x.t == 'SoftBreak' or x.t == 'LineBreak'
    if not (empty or x.t == 'Image' or x.t == 'Link' and pandoc.utils.stringify(x.content:filter(function(i) return i.t ~= 'Image' end)) == '') then return false end
  end
  return true
end
-- The number, which this app has written beside the formula for programs that know none.
local function numbered(tex)
  for _, gap in ipairs { '\\\\qquad', '\\\\quad%s*\\\\quad' } do
    local at, _, k = tex:find('%s*' .. gap .. '%s*\\\\text{(%b())}%s*$')
    if at then return tex:sub(1, at - 1) .. ' \\\\tag{' .. k:sub(2, -2) .. '}' end
  end
  return tex
end
-- A formula of its own stands in a block of its own here, or it would have no number and no name to refer to.
local function apart(p)
  local out, part, found = pandoc.List {}, pandoc.List {}, false
  local function close()
    while part[1] and (part[1].t == 'Space' or part[1].t == 'SoftBreak' or part[1].t == 'LineBreak') do part:remove(1) end
    while part[#part] and (part[#part].t == 'Space' or part[#part].t == 'SoftBreak' or part[#part].t == 'LineBreak') do part:remove() end
    if #part > 0 then out:insert(pandoc.Para(part)) end
    part = pandoc.List {}
  end
  for _, x in ipairs(p.content) do
    if x.t == 'Math' and x.mathtype == 'DisplayMath' then
      found = true
      close()
      out:insert(pandoc.RawBlock('markdown', '$$\\n' .. numbered(x.text:gsub('\\n%s*\\n', '\\n')):gsub('^%s+', ''):gsub('%s+$', '') .. '\\n$$'))
    else part:insert(x) end
  end
  close()
  return found and out or nil
end
return {
  { Para = apart },
  { Figure = function(f)
      local images = {}
      f.content:walk { Image = function(i) images[#images + 1] = i end }
      if #images == 1 and only_picture(f.content) then
        local caption = pandoc.utils.blocks_to_inlines(f.caption.long)
        -- The number that this app has put before it, and will again.
        local x = caption[3]
        if x and (caption[1].text == '图' or caption[1].text == 'Figure') and x.t == 'Str' and x.text:match '^%d+　' then
          x.text = x.text:gsub('^%d+　', '')
          caption:remove(1)
          caption:remove(1)
        end
        if #caption > 0 then images[1].caption = caption end
        return pandoc.Para { images[1] }
      end
      local all = f.content
      all:extend(f.caption.long)
      return all
    end,
    -- The title of a table is a line of text above it here.
    Table = function(t)
      local title = pandoc.utils.blocks_to_inlines(t.caption.long)
      if #title == 0 then return nil end
      t.caption = pandoc.Caption {}
      return { pandoc.Para(title), t }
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
      if first and first.t == 'Header' and pandoc.utils.stringify(first) == title then top:insert(doc.blocks:remove(1)) else add(doc.meta.title, function(x) return pandoc.Header(1, x) end) end
      for _, k in ipairs { 'subtitle', 'author', 'date' } do add(doc.meta[k], pandoc.Para) end
      top:extend(doc.blocks)
      return pandoc.Pandoc(top)
    end },
}
`
const TEXT = new Set(['html', 'latex', 'rst', 'org', 'mediawiki', 'dokuwiki', 'textile', 'opml', 'ipynb', 'csv'])

/** Text of another file, or null. */
type Fetch = (name: string) => Promise<string | null>
const indented = (text: string, by: string): string => text.replace(/^(?=.)/gm, by)
/** How a text takes in others: what is found, and what stands there instead. Without an answer it stays as it is. */
const INCLUDES: Record<string, [RegExp, (m: RegExpMatchArray, part: Fetch, raw: Fetch) => Promise<string | null>][]> = {
  latex: [
    [/\\(?:input|include|subfile)\s*\{([^{}\n]+)\}/g, async (m, part) => (isNote(m) ? null : part(extname(m[1]) ? m[1] : m[1] + '.tex'))],
    [/\\(lstinputlisting|verbatiminput)\s*(\[[^\]\n]*\])?\s*\{([^{}\n]+)\}/g, async (m, _part, raw) => {
      const text = isNote(m) ? null : await raw(m[3]), kind = m[1] === 'verbatiminput' ? 'verbatim' : 'lstlisting'
      return text === null ? null : `\n\\begin{${kind}}${kind === 'verbatim' ? '' : m[2] ?? ''}\n${text}\n\\end{${kind}}\n`
    }],
    // Macros of the author's own. For the packages of others there is no such file.
    [/\\usepackage\s*(?:\[[^\]\n]*\])?\s*\{([^{}\n]+)\}/g, async (m, part) => {
      const own = isNote(m) ? [] : (await Promise.all(m[1].split(',').map((name) => part(name.trim() + '.sty')))).filter((x) => x !== null)
      return own.length ? m[0] + '\n' + own.join('\n') + '\n' : null
    }]
  ],
  rst: [
    [/^([ \t]*)\.\. include::[ \t]+(\S.*)((?:\n\1[ \t]+:[\w-]+:.*)*)/gm, async (m, part, raw) => {
      const code = /:(?:code|literal):[ \t]*(.*)/.exec(m[3])
      const text = await (code ? raw : part)(m[2].trim())
      return text === null ? null : code ? `${m[1]}.. code:: ${code[1]}\n\n${indented(text, m[1] + '   ')}\n` : indented(text, m[1])
    }],
    // Pandoc gives up on the whole text if the file of a table is not there.
    [/^([ \t]*)\.\. csv-table::(.*)(?:\n\1[ \t]+:[\w-]+:.*)*/gm, async (m, _part, raw) => {
      const file = /\n[ \t]+:file:[ \t]*(.*)/.exec(m[0])
      const text = file && await raw(file[1].trim())
      return !file ? null : text === null ? `${m[1]}${m[2].trim()} (${file[1].trim()})\n` : `${m[0].replace(file[0], '')}\n\n${indented(text, m[1] + '   ')}\n`
    }]
  ],
  org: [
    [/^[ \t]*#\+include:[ \t]+"([^"\n]+)"[ \t]*(?:(src|example|export|quote)\b[ \t]*(.*))?.*$/gim, async (m, part, raw) => {
      const text = await (m[2] && m[2] !== 'quote' ? raw : part)(m[1])
      return text === null || !m[2] ? text : `#+begin_${m[2]} ${m[3]}\n${text}\n#+end_${m[2]}`
    }]
  ]
}
/** Whether it stands behind the sign for a comment in its line. */
const isNote = (m: RegExpMatchArray): boolean => /(?:^|[^\\])%/.test(m.input!.slice(m.input!.lastIndexOf('\n', m.index) + 1, m.index))

/** Pandoc may not read any file by itself, so the parts of a longer text are put in here. */
async function withParts(text: string, from: string, dir: string, depth = 0): Promise<string> {
  const raw: Fetch = async (name) => {
    const path = resolve(dir, name)
    if (depth > 8 || isAway(name, join(dir, 'x')) || serverOf(path) && !reachable(path)) return null
    const buf = await readFile(path).catch(() => null)
    return buf && decode(buf).content
  }
  const part: Fetch = async (name) => { const x = await raw(name); return x === null ? null : withParts(x, from, dir, depth + 1) }
  for (const [re, make] of INCLUDES[from] ?? []) {
    const made = await Promise.all([...text.matchAll(re)].map((m) => make(m, part, raw)))
    let i = 0
    text = text.replace(re, (all) => made[i++] ?? all)
  }
  return text
}

/** References to formulas are the same here. Those to chapters become links, the others the number that Pandoc has found. Pictures get the ending that LaTeX looks for by itself. */
function asInLatex(doc: unknown, text: string, file: string): void {
  const formulas = new Set<string>()
  const chapters = new Map<string, string>()
  eachPart(doc, ({ t, c }) => {
    if (t === 'Math') for (const m of (c[1] as string).matchAll(/\\label\s*\{([^{}]*)\}/g)) formulas.add(m[1].trim())
    else if (t === 'Header') chapters.set(c[1][0], wordsIn(c[2]))
  })
  const folders = ['', ...(/\\graphicspath\s*\{((?:\s*\{[^{}]*\})+)\s*\}/.exec(text)?.[1].match(/[^{}\s][^{}]*/g) ?? [])]
  eachPart(doc, (part) => {
    if (part.t === 'Link') {
      const about = new Map(part.c[0][2] as [string, string][])
      const [kind, name] = [about.get('reference-type'), about.get('reference')]
      if (!kind || !name) return
      if (formulas.has(name)) Object.assign(part, { t: 'RawInline', c: ['markdown', `\\${kind === 'eqref' ? 'eqref' : 'ref'}{${name}}`] })
      else if (chapters.has(name)) part.c = [['', [], []], part.c[1], ['#' + slug(chapters.get(name)!), '']]
      else Object.assign(part, { t: 'Span', c: [['', [], []], part.c[1]] })
    } else if (part.t === 'Image') {
      const target = part.c[2] as [string, string]
      if (!target[0] || /^[a-z][\w+.-]+:/i.test(target[0])) return
      const there = folders.flatMap((d) => ['', '.png', '.jpg', '.jpeg', '.svg', '.pdf'].map((end) => d + target[0] + end))
        .find((x) => !isAway(x, file) && statSync(resolve(dirname(file), x), { throwIfNoEntry: false })?.isFile())
      if (there) target[0] = there
    }
  })
}
const percent = (s: string, which: RegExp): string => s.replace(which, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))
/** Stands for a bar in a code or formula within a table, which Pandoc writes in a way that ends the cell. */
const BAR = '\ue37c'

/** Reads a document of another format as Markdown. Its pictures are written to `media`. */
export async function convertFrom(file: string, media: string): Promise<string> {
  const ext = extname(file).slice(1).toLowerCase()
  const from = ({ tex: 'latex', ltx: 'latex', rest: 'rst', wiki: 'mediawiki', htm: 'html' } as Record<string, string>)[ext] ?? ext
  const dir = dirname(file)
  const fetching = ['--resource-path', dir, '--extract-media', media]
  const run = async (args: string[], input: string | null): Promise<unknown> => JSON.parse(await pandoc([...args, '-t', 'json'], null, input, dir))
  let doc: unknown
  if (TEXT.has(from)) {
    // Pandoc only reads UTF-8.
    const buf = await readFile(file)
    const named = from === 'html' ? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(buf.toString('latin1', 0, 2048))?.[1] : undefined
    const text = decode(buf, named && !/^utf-?8$/i.test(named) ? named : undefined).content.replace(/<iframe\b[\s\S]*?(?:<\/iframe>|$)/gi, '')
    // Asking for a file on another computer sends the Windows login there, and there are more ways to name one than can be
    // found in the text. So it is read without touching anything, and only then the pictures are looked for.
    const whole = from === 'html' ? withLanguages(text) : await withParts(text, from, dir)
    doc = await run(['-f', from, '--sandbox'], whole)
    if (from === 'latex') asInLatex(doc, whole, file)
    let pictures = false
    const away: string[] = []
    eachPart(doc, ({ t, c }) => {
      if (t !== 'Image' && t !== 'Link') return
      const target = c[2] as [string, string]
      // Without a page address Pandoc takes this for a file on another computer.
      target[0] = target[0].trim().replace(/^\/\/(?=[\w.-]+(?:\/|$))/, 'https://')
      if (t !== 'Image') return
      pictures = true
      if (isAway(target[0], file)) target[0] = `cinnabar-away-${away.push(target[0]) - 1}`
    })
    if (pictures) doc = await run(['-f', 'json', ...fetching], JSON.stringify(doc))
    eachPart(doc, ({ t, c }) => {
      if (t !== 'Span') return
      for (const pair of c[0][2] as [string, string][]) if (pair[0] === 'original-image-src') pair[1] = away[Number(/^cinnabar-away-(\d+)$/.exec(pair[1])?.[1])] ?? pair[1]
    })
  } else doc = await run(['-f', from, '--sandbox', ...fetching, file], null)
  const own = media.replaceAll('\\', '/').toLowerCase()
  eachPart(doc, (part, inTable) => {
    // One that was not found. Its address may be of use to the reader.
    if (part.t === 'Span') {
      const about = new Map(part.c[0][2] as [string, string][])
      const src = about.get('original-image-src')
      if (src !== undefined) Object.assign(part, { t: 'Image', c: [part.c[0], part.c[1], [src, about.get('original-image-title') ?? '']] })
    }
    if (part.t === 'Image') {
      const [src, title] = part.c[2] as [string, string]
      const path = src.replaceAll('\\', '/')
      part.c[0] = ['', [], []]
      part.c[2] = [path.toLowerCase().startsWith(own + '/') ? percent(path, /[\s()<>#%"']/g) : percent(/^data:/i.test(src) ? src : path, /[\s()<>]/g), title]
    } else if (inTable && (part.t === 'Code' || part.t === 'Math')) part.c[1] = part.c[1].replaceAll('|', BAR)
  })
  if (from === 'html' || from === 'epub') withoutWrappers(doc as Doc)
  if (from === 'html') titleFromHeading(doc as Doc)
  // `$`x`$` and math code blocks are how GitHub writes formulas; older versions do not know the switch for it.
  const write = (to: string) => pandoc(['-f', 'json', '-t', to, '--wrap=none', '--sandbox'], IMPORT_FILTER, JSON.stringify(doc), dir)
  const text = await write('gfm+tex_math_dollars-tex_math_gfm').catch((e: Error) => (/extension/i.test(e.message) ? write('gfm+tex_math_dollars') : Promise.reject(e)))
  // Some tables become HTML, where a bar is only a bar.
  return !text.includes(BAR) ? text : text.replace(/^.*$/gm, (line) => line.replaceAll(BAR, /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*\|/.test(line) ? '\\|' : '|'))
}

export const importName = (file: string): string => basename(file, extname(file))
