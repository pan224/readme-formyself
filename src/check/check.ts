/**
 * Looks through a Markdown file for what would not come out as its author meant it: formulas that cannot be set,
 * references and links that lead nowhere, tables that lose cells, Markdown inside of HTML. For programs that write
 * documents and do not see them. It reads with the parser of the editor, so what passes here is shown there. Pure:
 * what is on the disk is asked through `Disk`. build/skill.mjs makes one file of it for the skill in `skills`.
 */
import katex from 'katex'
import 'katex/contrib/mhchem'
import type { Node as PMNode } from 'prosemirror-model'
import { DIAGRAMS } from '../renderer/editor/diagrams'
import { collectEquations, equationId, tagsOf, texOf, withRefs } from '../renderer/editor/equations'
import { collectHeadings } from '../renderer/editor/headings'
import { parseAttrs, parseInline, type InlineNode, type InlineOptions, type LinkRef } from '../renderer/editor/inline'
import { leadTo, linkIssues, nameFigures } from '../renderer/editor/figure-links'
import { figuresOf, tablesOf } from '../renderer/editor/figures'
import { captionIssues, collectNumbered, mentionIssues, righted } from '../renderer/editor/mentions'
import { linkDefs, parseMarkdown } from '../renderer/editor/parse'
import { captionOf, onlyPicture } from '../renderer/editor/picture'
import { proofread } from '../renderer/editor/proof'
import { remarkOf } from '../renderer/editor/remarks'
import { n } from '../renderer/editor/schema'
import { offsetInBlock } from '../renderer/editor/source-map'
import { collectThings } from '../renderer/editor/things'
import { readWave, waveIssues } from '../renderer/editor/wave-source'
import { isTimed, timingIssues } from '../renderer/editor/wave-time'
import { headingFor, outlineOf } from '../shared/outline'
import { looks } from './look'
import { slipIn } from './mermaid'

/** `error`: something is missing on the page or stands there as source. `warn`: probably not what was meant. `hint`: could be better. */
export type Level = 'error' | 'warn' | 'hint' | 'proof'
export interface Finding { line: number; level: Level; text: string }
/** Paths are relative to the document. `read` gives null for what cannot be read. */
export interface Disk { exists(path: string): boolean; read(path: string): string | null }

const MERMAID = /^(?:graph|flowchart(?:-elk)?|sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|gantt|pie|gitGraph|journey|mindmap|timeline|quadrantChart|xychart(?:-beta)?|sankey(?:-beta)?|block(?:-beta)?|packet(?:-beta)?|architecture(?:-beta)?|kanban|radar(?:-beta)?|treemap(?:-beta)?|requirementDiagram|C4\w+|zenuml|info)\b/
const HAN = /\p{Script=Han}/u
/** Signs that would be formatting if they were read as Markdown. */
const MARKUP = /\*\*\S|^\s*(?:[-*+]|\d+[.)])\s+\S|^\s*#{1,6}\s|^\s*\|.*\|\s*$|`[^`\n]+`|(?<!\\)\$[^$\s][^$\n]*\$|\]\([^)\s]+\)/m

const luminance = ([r, g, b]: number[]) => { const f = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
const NAMED: Record<string, string> = { black: '#000000', white: '#ffffff', yellow: '#ffff00', navy: '#000080', blue: '#0000ff', cyan: '#00ffff', lime: '#00ff00' }
/** Whether a colour can be read on white paper and at night. Those that are not written as numbers are taken to be. */
function legible(color: string): boolean {
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(NAMED[color.trim().toLowerCase()] ?? color.trim())?.[1]
  if (!hex) return true
  const l = luminance((hex.length === 3 ? [...hex].map((c) => c + c) : hex.match(/../g)!).map((x) => parseInt(x, 16)))
  const [paper, night] = [luminance([253, 253, 251]), luminance([43, 45, 48])]
  return (paper + 0.05) / (l + 0.05) >= 2.4 && (l + 0.05) / (night + 0.05) >= 2.2
}

/** Cells of a line of a table, counted as the parser does. */
const cellsIn = (line: string): number => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).length

export function check(source: string, disk: Disk | null, proof = true): Finding[] {
  const found: Finding[] = []
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const { doc, origin } = parseMarkdown(text)

  // Where each block begins, in the text and in the document.
  const blocks: { node: PMNode; src: string; at: number; pos: number }[] = []
  let [at, pos] = [0, 0]
  for (const b of origin.blocks) { at += b.sep.length; blocks.push({ node: b.node, src: b.src, at, pos }); at += b.src.length; pos += b.node.nodeSize }
  const starts = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  const lineOf = (offset: number) => { let [a, b] = [0, starts.length]; while (b - a > 1) { const mid = (a + b) >> 1; if (starts[mid] <= offset) a = mid; else b = mid } return a + 1 }
  const lineAt = (p: number) => { const b = blocks.findLast((x) => x.pos <= p) ?? blocks[0]; return lineOf(b.at + offsetInBlock(b.node, b.src, p - b.pos)) }
  const say = (level: Level, line: number, words: string) => { if (!found.some((f) => f.line === line && f.text === words)) found.push({ level, line, text: words }) }

  const refs = new Map<string, LinkRef>()
  const notes = new Map<string, number>()
  doc.descendants((node, p) => {
    if (node.type === n.link_def) for (const [label, ref] of linkDefs(node.textContent)) if (!refs.has(label)) refs.set(label, ref)
    if (node.type === n.footnote_def) {
      if (notes.has(node.attrs.label)) say('warn', lineAt(p + 2), `脚注 [^${node.attrs.label}] 定义了两次`)
      else notes.set(node.attrs.label, p + 2)
    }
  })
  const opts: InlineOptions = { math: true, sub: false, sup: false, highlight: true, refs, notes: new Set(notes.keys()) }
  const headings = collectHeadings(doc, opts)
  const equations = collectEquations(doc, false)
  const things = collectThings(doc, opts, { captions: true, diagrams: DIAGRAMS, equations })
  const numbered = collectNumbered(doc, opts, things, equations)
  const named = nameFigures(things, collectNumbered(doc, opts, things, equations, true), headings)
  const cited = new Set<string>()

  const math = (tex: string, display: boolean, line: number) => {
    try { katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: 'ignore', trust: false }) } catch (e) { say('error', line, `公式排不出来：${(e as Error).message.replace(/^KaTeX parse error: /, '').replace(/\u0332/g, '').replace(/\s*\n\s*\\tag\{\d+\}/, '').replace(/\s+/g, ' ').slice(0, 160)}`) }
  }

  const address = (href: string, line: number, picture: boolean) => {
    const decoded = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }
    if (!href) { say('error', line, picture ? '图片没有地址' : '链接没有地址'); return }
    if (href.startsWith('#')) {
      const id = decoded(href.slice(1))
      if (!leadTo(id, headings, named) && ![...equations.labels.keys()].some((l) => equationId(l) === id)) say('error', line, `没有叫“#${id}”的标题、图注或公式编号${nearest(id, [...headings.map((x) => x.id), ...named.map((x) => x.name)])}`)
      return
    }
    if (/^(?:[a-z][a-z\d+.-]+:|\/\/)/i.test(href)) { if (/^file:/i.test(href)) say('warn', line, `绝对路径换台电脑就失效，写相对路径：${href.slice(0, 80)}`); return }
    if (/^[a-z]:/i.test(href)) { say('warn', line, `绝对路径换台电脑就失效，写相对路径：${href.slice(0, 80)}`); return }
    if (href.includes('\\')) say('warn', line, `路径里用 /，不用 \\：${href.slice(0, 80)}`)
    // Relative to `typora-root-url`, or to the drive.
    if (href.startsWith('/') || !disk) return
    const [, path, , heading] = /^([^?#]*)(\?[^#]*)?(?:#(.*))?$/.exec(href.replace(/\\/g, '/'))!
    const file = decoded(path)
    if (!file) return
    if (!disk.exists(file)) { say('error', line, `${picture ? '图片' : '链接的文件'}不存在：${file}`); return }
    if (heading && /\.(?:md|markdown)$/i.test(file)) {
      const other = disk.read(file)
      const heads = other === null ? null : outlineOf(other).headings
      if (heads && !headingFor(heads, heading)) say('error', line, `${file} 里没有叫“#${decoded(heading)}”的标题${nearest(decoded(heading), heads.map((x) => x.id))}`)
    }
  }

  /** Text with everything that is recognized as something taken out, so that what is left is what failed to be. */
  const leftover = (raw: string, nodes: InlineNode[]): string => {
    let out = raw
    const blank = (from: number, to: number) => { out = out.slice(0, from) + raw.slice(from, to).replace(/[^\n]/g, ' ') + out.slice(to) }
    const go = (list: InlineNode[]) => { for (const x of list) if (['code', 'math', 'ref', 'autolink', 'url', 'comment', 'htmltag', 'footnote', 'image', 'escape'].includes(x.type)) blank(x.from, x.to); else if (x.type === 'link') { blank(x.closeStart, x.to); go(x.children) } else go(x.children) }
    go(nodes)
    return out
  }

  const prose = (node: PMNode, start: number, parent: PMNode | null) => {
    const raw = node.textContent
    if (!raw.trim()) return
    const nodes = parseInline(raw, opts)
    const line = (i: number) => lineAt(start + i)
    const visit = (list: InlineNode[]) => {
      for (const x of list) {
        if (x.type === 'math') math(withRefs(raw.slice(x.openEnd, x.closeStart), equations.labels), !!x.display, line(x.from))
        else if (x.type === 'ref') { if (!equations.labels.has(x.value!)) say('error', line(x.from), `没有公式写着 \\label{${x.value}}`) } else if (x.type === 'footnote') cited.add(x.value!)
        else if (x.type === 'link' || x.type === 'image') address(x.href!, line(x.from), x.type === 'image')
        else if (x.type === 'html' || x.type === 'htmltag') {
          const a = parseAttrs(x.attrs)
          if (x.value === 'img') address(a.src ?? '', line(x.from), true)
          else if (x.value === 'a' && a.href) address(a.href, line(x.from), false)
          else if ((x.value === 'video' || x.value === 'audio') && a.src) address(a.src, line(x.from), false)
          const color = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(a.style ?? '')?.[1] ?? (x.value === 'font' ? a.color : undefined)
          if (color && !legible(color)) say('hint', line(x.from), `颜色 ${color.trim()} 在白天或夜里看不清，可用 #d0402b、#b8620e、#2f8a4c、#17868c、#3a76d2、#8d5fd0`)
        }
        visit(x.children)
      }
    }
    visit(nodes)

    // What stands between two signs of money or of variables: $PATH和$HOME.
    const money = (list: InlineNode[]) => { for (const x of list) { if (x.type === 'math' && !x.display && /\p{Script=Han}/u.test(x.value ?? raw.slice(x.from + 1, x.to - 1)) && !/[\\=^_{}<>+*/]/.test(raw.slice(x.from + 1, x.to - 1)) && /[A-Za-z\d]/.test(raw[x.to] ?? '')) say('warn', line(x.from), `${raw.slice(x.from, x.to)} 成了公式；$ 只是一个字符时写成 \\$`); money(x.children) } }
    money(nodes)
    const rest = leftover(raw, nodes)
    const each = (re: RegExp, level: Level, words: (m: RegExpMatchArray) => string, on = rest) => { for (const m of on.matchAll(re)) say(level, line(m.index!), words(m)) }
    each(/\[\^([^\]\s]+)\]/g, 'error', (m) => `没有脚注 [^${m[1]}] 的内容，它会原样显示`)
    each(/\[\[[^\]\n]+\]\]/g, 'warn', (m) => `${m[0]} 不是链接语法，写成 [名称](文件.md)`)
    each(/(?<!!)\[([^\]\n]+)\]\((?=[^()\n]*[./][^()\n]*\))([^()\n<>]*\S[ \t]+\S[^()\n<>]*)\)/g, 'error', (m) => `地址里有空格，链接不起作用：写成 [${m[1]}](<${m[2].trim()}>)`)
    // Not for the numbers of sources: [3][4].
    each(/(?<![\]!])\[(?![A-Z]*\d+\])([^\]\n]+)\]\[([^\]\n]*)\]/g, 'warn', (m) => `${m[0]} 没有对应的 [${m[2] || m[1]}]: 地址`)
    each(/(?<=[A-Za-z)\p{Script=Han}])~[^~\s，。、；：]{1,8}~(?!~)/gu, 'warn', () => '~下标~ 默认关闭，写 <sub>…</sub> 或用公式')
    each(/(?<=[\w)\p{Script=Han}])\^[^^\s，。|]{1,8}\^/gu, 'warn', () => '^上标^ 默认关闭，写 <sup>…</sup> 或用公式')
    each(/\n[ \t]*:[ \t]+\S/g, 'warn', () => '没有定义列表这种语法，用表格或加粗的列表')
    each(/(?<!\$)\$[ \t]+[^$\n]*\\[a-zA-Z]+[^$\n]*\$|(?<!\$)\$(?=\S)[^$\n]*\\[a-zA-Z]+[^$\n]*[ \t]+\$/g, 'error', () => '行内公式的 $ 内侧不能有空格')
    each(/(?<![\\$\w])\$(?=[ \t]|[^$\n]*[ \t]\$)[ \t]*(?:[A-Za-z]|(?=[^$\n]*[=^_])(?!\d)[^$\n\\`\p{Script=Han}]{2,40}?)[ \t]*\$(?![\w$])/gu, 'warn', (m) => `${m[0]} 不是公式：$ 内侧不能有空格`)
    each(/\\\([^\n]+?\\\)|\\\[[^]+?\\\]/g, 'error', () => '\\(…\\) 和 \\[…\\] 不是公式，用 $…$ 和 $$', raw.includes('\\(') || raw.includes('\\[') ? blankCode(raw, nodes) : '')
    if (/^\$\$/.test(raw) && (raw.match(/\$\$/g)!.length % 2)) say('error', line(0), '公式块没有结束，或 $$ 后面还有别的字')
    if (node.type === n.paragraph && raw.split('\n').filter((l) => /^\s*\|.*\|/.test(l)).length > 1) say('error', line(0), '表格没有被认出来：表头下面要有一行 | --- | --- |，格数和表头相同')
    if (parent?.type === n.blockquote && !parent.attrs.alert && parent.firstChild === node && /^\[!\w+\]/.test(raw)) say('error', line(0), '提示框的第一行只能有 [!NOTE]、[!TIP]、[!IMPORTANT]、[!WARNING] 或 [!CAUTION]，标题和内容写在下一行')
    if (node.type === n.paragraph) {
      const broken = /[\p{Script=Han}，、；：]\n(?=[\p{Script=Han}A-Za-z\d])/u.exec(raw)
      if (broken && raw.split('\n')[0].length > 14) say('warn', line(broken.index), '段内换行会原样显示成换行，一段写成一行')
      if (onlyPicture(node, nodes)) {
        const caption = captionOf(node, nodes)
        if (!caption) say('hint', line(0), '单独成行的图片，方括号（alt）里写一句说明，会显示为“图 N　说明”')
        else if (!caption.numbered) say('hint', line(0), '图号会自动编，说明里不用写“图 1”')
      }
    }
  }

  const code = (node: PMNode, start: number, block: { node: PMNode; src: string; at: number }) => {
    const lang = String(node.attrs.lang ?? '').trim().split(/\s/)[0].toLowerCase()
    const marker = String(node.attrs.marker ?? '')
    const top = block.node === node
    if (top && marker) { const last = block.src.trimEnd().split('\n').at(-1)!.trim(); if (!block.src.includes('\n') || !(last.startsWith(marker) && !last.replaceAll(marker[0], ''))) say('error', lineOf(block.at), '代码块没有结束，后面的内容都成了代码') }
    if (!node.textContent.trim()) return
    if (!lang && marker) say('hint', lineAt(start) - 1, '代码块写上语言才有高亮，纯文本写 text')
    if (lang === 'mermaid') {
      const first = node.textContent.replace(/^\s*---\n[^]*?\n---\s*\n/, '').split('\n').find((l) => l.trim() && !l.trim().startsWith('%%'))?.trim() ?? ''
      if (!MERMAID.test(first)) say('error', lineAt(start), `Mermaid 不认识这种图：${first.slice(0, 40)}`)
      const slip = slipIn(node.textContent)
      if (slip) say('error', lineAt(start + slip.at), slip.text)
    } else if (lang === 'wavedrom') {
      const src = node.textContent
      try {
        const wave = readWave(src)
        for (const { level, text, near } of [...waveIssues(wave, isTimed(wave)), ...timingIssues(wave)]) say(level, lineAt(start + Math.max(0, src.indexOf(near))), text)
      } catch (e) {
        const text = (e as Error).message
        // Those about real time name the signal or the span instead.
        const named = /^(?:信号“(.+?)”|(?:timing|highlight) (.+?)：)/.exec(text)?.slice(1).find(Boolean)
        const line = Number(/^第 (\d+) 行/.exec(text)?.[1] ?? (named ? src.slice(0, Math.max(0, src.indexOf(`"${named}"`))).split('\n').length : 1))
        say('error', lineAt(start) + line - 1, `时序图画不出来：${text.replace(/^第 \d+ 行/, '')}`)
      }
    } else if (['wave', 'wavejson', 'timing', 'bitfield'].includes(lang) && /[{[]/.test(node.textContent)) say('warn', lineAt(start) - 1, `${lang} 不会画成图，时序图和寄存器用 wavedrom`)
    else if (['flowchart', 'graph', 'sequencediagram', 'gantt', 'plantuml', 'puml', 'dot', 'graphviz'].includes(lang) && !DIAGRAMS.has(lang)) say('warn', lineAt(start) - 1, `${lang} 不会画成图，用 mermaid`)
  }

  const html = (node: PMNode, start: number) => {
    const raw = node.textContent
    if (/<!--(?![^]*-->)/.test(raw)) { say('error', lineAt(start), '注释没有用 --> 结束，后面的内容都不见了'); return }
    if (remarkOf(raw) !== null) return
    for (const m of raw.matchAll(/<(img|video|audio|a)\b([^>]*)>/gi)) { const a = parseAttrs(m[2]); const to = m[1].toLowerCase() === 'a' ? a.href : a.src; if (to) address(to, lineAt(start + m.index), m[1].toLowerCase() === 'img') }
    const said = raw.replace(/<!--[^]*?-->/g, '').replace(/<(script|style|pre|svg|code|table)\b[^]*?<\/\1>/gi, '')
    const bad = MARKUP.exec(said.replace(/<[^>]*>/g, ''))
    if (bad) say('warn', lineAt(start), 'HTML 里的 Markdown 不会排版：标签各占一行，和内容之间留空行')
  }

  for (const b of blocks) {
    const each = (node: PMNode, p: number, parent: PMNode | null) => {
      if (node.type === n.fence) code(node, p + 1, b)
      else if (node.type === n.math_block) math(withRefs(texOf(equations, equations.list.find((x) => x.pos === p), node.textContent), equations.labels), true, lineAt(p + 1))
      else if (node.type === n.html_block) html(node, p + 1)
      else if (node.type === n.table) table(node, p, b)
      else if (node.type === n.front_matter || node.type === n.link_def) return false
      else if (node.isTextblock) prose(node, p + 1, parent)
      return !node.isTextblock
    }
    if (each(b.node, b.pos, null)) b.node.descendants((node, p, parent) => each(node, b.pos + 1 + p, parent))
  }

  function table(node: PMNode, p: number, b: { node: PMNode; src: string; at: number }): void {
    const wide = node.firstChild!.childCount
    if (b.node === node) for (const [i, l] of b.src.split('\n').entries()) if (i > 1 && cellsIn(l) > wide) say('error', lineOf(b.at) + i, `这一行有 ${cellsIn(l)} 格，表头只有 ${wide} 格，多出来的在别处会丢掉（格里的竖线写成 \\|）`)
    for (let c = 0; c < wide && node.childCount > 2; c++) {
      const cells = node.children.slice(1).map((r) => r.maybeChild(c)?.textContent.trim() ?? '')
      const numbers = cells.filter(Boolean)
      if (numbers.length > 1 && numbers.every((x) => /^[-+−±]?\d[\d,]*(?:\.\d+)?%?$/.test(x)) && numbers.some((x) => x.includes('.')) && !node.firstChild!.child(c).attrs.align) say('hint', lineAt(p + 3), `“${node.firstChild!.child(c).textContent.trim()}”一列是数字，用 ---: 靠右，会按小数点对齐`)
    }
  }

  // The document as a whole.
  const tags = new Set<string>()
  const written = tagsOf(equations)
  for (const { from, number, due } of written.list) {
    if (equations.chapters && written.plain && number !== due) say('warn', lineAt(from), `公式编号写的是 \\tag{${number}}，按章数过来应该是 \\tag{${due}}`)
    else if (tags.has(number)) say('warn', lineAt(from), `公式编号 \\tag{${number}} 用了两次，链接只会指向第一个`)
    tags.add(number)
  }
  const labels = new Set<string>()
  for (const { pos: p, plan } of equations.list) for (const label of plan.rows.flatMap((r) => r.labels)) { if (labels.has(label)) say('error', lineAt(p + 1), `\\label{${label}} 用了两次，引用只会指向第一个`); labels.add(label) }
  for (const [label, p] of notes) if (!cited.has(label)) say('warn', lineAt(p), `脚注 [^${label}] 没有在正文里引用`)
  const [figures, tables] = [figuresOf(doc, opts), tablesOf(doc, opts)]
  for (const x of captionIssues(doc, opts, figures, tables)) say('warn', lineAt(x.from), `${/^(?:表|table)/i.test(x.text) ? '表题' : '图注'}写的是“${x.text}”，${x.why}`)
  // Pictures are counted through the whole text unless the document says something else.
  const other = figures.list.some((x) => !x.line) && figures.list.find((x) => x.number === null && x.line?.says?.chapter)
  if (other) say('warn', lineAt(other.line!.from), `图注按章编号（${other.line!.says!.written}），图片却是全文连着数的（图 1、图 2）。在文档信息里写一行 numbering: 1${/\D/.exec(other.line!.says!.number.slice(1))![0]}1，图片也按章数`)
  for (const x of mentionIssues(doc, opts, righted(numbered, figures, tables))) say('warn', lineAt(x.from), `文中提到“${x.text}”，${x.why}`)
  for (const x of linkIssues(doc, opts, headings, righted(named, figures, tables))) say('warn', lineAt(x.from), `链接写的是“${x.text}”，指向的是“${x.now}”`)
  const tops = headings.filter((x) => x.level === 1)
  if (tops.length > 1) say('hint', lineAt(tops[1].pos + 1), '一级标题只用一个，作为文档的题目，章节从 ## 开始')
  headings.forEach((x, i) => { if (i && x.level > headings[i - 1].level + 1) say('hint', lineAt(x.pos + 1), `标题从 ${headings[i - 1].level} 级跳到了 ${x.level} 级`) })
  for (const x of looks(doc, opts)) say('hint', lineAt(x.at), x.text)
  if (/^\s*\n---\n[\w-]+:/.test(text)) say('warn', 1, '文档信息的 --- 要在第一行，前面不能有空行')

  if (proof && HAN.test(text)) for (const x of proofread(doc, opts)) {
    const now = x.edits.length ? `改成「${x.now.replace(/\n/g, '⏎')}」` : ''
    say('proof', lineAt(x.from), `…${x.before}【${x.text.replace(/\n/g, '⏎')}】${x.after}… ${x.why}${now && '，' + now}`)
  }
  return found.sort((a, b) => a.line - b.line)
}

/** Text without its code, but with the signs that are only escapes left in. */
function blankCode(raw: string, nodes: InlineNode[]): string {
  let out = raw
  const go = (list: InlineNode[]) => { for (const x of list) { if (x.type === 'code' || x.type === 'math') out = out.slice(0, x.from) + ' '.repeat(x.to - x.from) + out.slice(x.to); go(x.children) } }
  go(nodes)
  return out
}

/** The name that has most in common with a wrong one. */
function nearest(id: string, all: string[]): string {
  const pairs = (s: string) => new Set([...s].map((c, i, l) => c + (l[i + 1] ?? '')))
  const own = pairs(id.toLowerCase())
  const best = all.map((x) => { const p = pairs(x); return { x, same: [...own].filter((q) => p.has(q)).length / Math.max(own.size, p.size, 1) } }).sort((a, b) => b.same - a.same)[0]
  return id === 'eq-?' ? '。这里引用的公式被删掉了，要么改指别的公式，要么去掉这句话' : id === '?' ? '。这里引用的图或表被删掉了，要么改指别的，要么去掉这句话' : best && best.same > 0.25 ? `，是不是 #${best.x}` : ''
}
