/** What Pandoc has read of a web page or an e-book without what is only there for its looks: wrappers, the marks of highlighters, addresses of files that are gone. */
import { slug } from '../shared/outline'

/** A part of a document as Pandoc writes it in JSON: a kind and what is in it. */
export interface Part { t: string; c: any }
export function eachPart(x: unknown, visit: (part: Part, inTable: boolean) => void, inTable = false): void {
  if (Array.isArray(x)) { for (const y of x) eachPart(y, visit, inTable); return }
  if (!x || typeof x !== 'object') return
  const part = x as Part
  if (typeof part.t === 'string') visit(part, inTable)
  for (const y of Object.values(x)) eachPart(y, visit, inTable || part.t === 'Table')
}
export const wordsIn = (x: unknown): string => { let s = ''; eachPart(x, ({ t, c }) => { s += t === 'Str' ? c : t === 'Space' || t === 'SoftBreak' ? ' ' : t === 'Math' || t === 'Code' ? c[1] : '' }); return s }

type Attr = [id: string, classes: string[], pairs: [string, string][]]
export interface Doc { blocks: Part[]; meta: Record<string, unknown> }

/** Names of highlighters and of their boxes, where a language should be. */
const NO_LANGUAGE = /^(?:chroma|highlight|hljs|source-?code|md-fences|pretty\w*|line-?num\w*|line-numbers|numberlines|code[\w-]*|pre|literal-block|screen|programlisting|brush:?|notranslate|wp-block-[\w-]+|shiki[\w-]*|prism\w*|astro-code|no-?highlight)$/i
const languageIn = (classes: string[]): string | undefined =>
  classes.map((c) => /^(?:highlight-source|language|lang|highlight)-([\w+#.-]+)$/i.exec(c)?.[1]).find((c) => c && !NO_LANGUAGE.test(c))
/** The language stands on the inner of two elements, and Pandoc looks at the outer one. */
export const withLanguages = (html: string): string =>
  html.replace(/<pre\b[^>]*>\s*<code\b[^>]*?\bclass\s*=\s*(?:"[^">]*?|'[^'>]*?)\b(?:language|lang)-([\w+#.-]+)[^>]*>/gi, '<pre class="$1"><code>')

/** Of what an author has given a colour or a size. A page says it of nearly everything, so black and points do not count. */
function looksOf(style: string): string {
  const rules = style.split(';').map((r) => /^\s*(color|font-size)\s*:\s*(.+?)\s*$/i.exec(r)).filter((m) => m !== null)
  return rules.filter(([, k, v]) => (/^c/i.test(k) ? !/^(?:inherit|initial|unset|currentcolor|transparent|black|#0{3,8}|rgba?\(0, ?0, ?0.*|var\(.*)$/i.test(v) : /^[\d.]+(?:em|%)$/.test(v) && !/^(?:1|100)(?:\.0*)?(?:em|%)$/.test(v))).map(([, k, v]) => `${k.toLowerCase()}:${v}`).join(';')
}
const pair = (attr: Attr, name: string): string => attr[2].find(([k]) => k === name)?.[1] ?? ''
const empty = (x: Part): boolean => (x.t === 'Para' || x.t === 'Plain') && !(x.c as Part[]).some((y) => y.t !== 'Space' && y.t !== 'SoftBreak' && y.t !== 'LineBreak')

export function withoutWrappers(doc: Doc): void {
  const notes = new Map<string, Part[]>()
  /** Names of places, with the heading that has them. */
  const headings = new Map<string, string>()
  let files: string[] = []
  eachPart(doc.blocks, (part) => {
    const id = part.t === 'Header' ? part.c[1][0] : /^(?:Div|Span)$/.test(part.t) ? part.c[0][0] : ''
    if (part.t === 'Header') {
      // The sign beside a heading that gives its address.
      part.c[2] = (part.c[2] as Part[]).filter((x) => !(x.t === 'Link' && x.c[2][0].startsWith('#') && /^[\s#¶§🔗]*$/u.test(wordsIn(x))))
      while (/^(?:Space|SoftBreak)$/.test(part.c[2].at(-1)?.t)) part.c[2].pop()
      for (const name of [id, ...files]) if (name) headings.set(name, slug(wordsIn(part.c[2])))
      files = []
    } else if (/\.x?html?$/i.test(id)) files.push(id)
    if (part.t !== 'Div' || !(part.c[0][1] as string[]).includes('footnotes')) return
    eachPart(part.c[1], (x) => {
      if (x.t !== 'OrderedList') return
      for (const item of x.c[1] as Part[][]) if (item.length === 1 && item[0].t === 'Div' && item[0].c[0][0]) notes.set('#' + item[0].c[0][0], item[0].c[1])
    })
  })
  // A book says when its file was made, to the second.
  eachPart(doc.meta.date, (x) => { if (x.t === 'Str') x.c = x.c.replace(/^(\d{4}-\d\d-\d\d)T[\d:.]+Z?$/, '$1') })
  // Pandoc leaves the point behind the number of a note in its own books.
  eachPart(doc.blocks, ({ t, c }) => { if (t === 'Note' && c[0]?.c?.[0]?.t === 'Str' && c[0].c[0].c === '.') c[0].c.splice(0, 2) })
  // Without the arrow that leads back.
  for (const x of notes.values()) eachPart(x, (part) => {
    if (!/^(?:Para|Plain)$/.test(part.t)) return
    part.c = (part.c as Part[]).filter((y) => !(y.t === 'Link' && y.c[2][0].startsWith('#') && /^[\s↩↑⤴︎^\ufe0e\ufe0f]*$/u.test(wordsIn(y))))
  })
  const used = new Set<string>()
  const open = new Set<string>()
  const noteAt = (x: Part): Part[] | null => {
    const link = x.t === 'Superscript' && x.c.length === 1 ? x.c[0] as Part : x
    const to = link.t === 'Link' ? link.c[2][0] as string : ''
    // One that leads to itself, by way of another, would never end.
    if (!notes.has(to) || open.has(to)) return null
    used.add(to)
    open.add(to)
    const made = [{ t: 'Note', c: inside(notes.get(to)!) }]
    open.delete(to)
    return made
  }
  const raw = (html: string): Part => ({ t: 'RawInline', c: ['html', html] })
  const inside = (list: unknown[]): any[] => list.flatMap((x): unknown[] => {
    if (Array.isArray(x)) return [inside(x)]
    if (!x || typeof x !== 'object') return [x]
    const part = x as Part
    if (typeof part.t !== 'string') return [x]
    const note = part.t === 'Superscript' || part.t === 'Link' ? noteAt(part) : null
    if (note) return note
    if (part.t === 'Span') {
      const [attr, content] = part.c as [Attr, Part[]]
      if (attr[1].includes('md-caption')) return []
      const words = inside(content)
      const tag = ['kbd', 'mark'].find((k) => attr[1].includes(k))
      if (tag && words.length) return [raw(`<${tag}>`), ...words, raw(`</${tag}>`)]
      const looks = words.length ? looksOf(pair(attr, 'style')) : ''
      return looks ? [raw(`<span style="${looks.replaceAll('"', "'")}">`), ...words, raw('</span>')] : words
    }
    if (part.t === 'Div') {
      const [attr, content] = part.c as [Attr, Part[]]
      if (attr[1].includes('md-toc')) return [{ t: 'RawBlock', c: ['markdown', '[toc]'] }]
      // The text above has been gone through by now. What nobody refers to stays a list.
      if (attr[1].includes('footnotes') && notes.size && [...notes.keys()].every((k) => used.has(k))) return []
      const language = languageIn(attr[1])
      const blocks = (inside(content) as Part[]).filter((b) => !empty(b))
      if (language) for (const b of blocks) if (b.t === 'CodeBlock' && !b.c[0][1].length) b.c[0][1] = [language]
      const align = /^(center|right)$/i.exec(pair(attr, 'align') || (/(?:^|;)\s*text-align\s*:\s*(\w+)/i.exec(pair(attr, 'style'))?.[1] ?? ''))?.[1].toLowerCase()
      // Not a whole page that begins like this.
      return align && blocks.length && blocks.length <= 3 && !blocks.some((b) => /^(?:Header|Div)$/.test(b.t)) ? [{ t: 'Div', c: [['', [], [['align', align]]], blocks] }] : blocks
    }
    if (part.t === 'CodeBlock') {
      const [id, classes, pairs] = part.c[0] as Attr
      const language = languageIn(classes) ?? classes.find((c) => !NO_LANGUAGE.test(c)) ?? pairs.find(([k]) => k === 'lang' || k === 'data-lang' || k === 'data-language')?.[1]
      return [{ t: 'CodeBlock', c: [[id && '', language ? [language] : [], []], part.c[1]] }]
    }
    if (part.t === 'Link' && part.c[2][0].startsWith('#')) {
      const to = part.c[2][0].slice(1) as string
      const plain = (() => { try { return decodeURIComponent(to) } catch { return to } })()
      const heading = headings.get(to) ?? headings.get(plain)
      part.c[2][0] = '#' + (heading ?? to.replace(/^[^#]*?\.x?html?[#_]/i, ''))
    }
    const made: Part = 'c' in part ? { t: part.t, c: Array.isArray(part.c) ? inside(part.c) : part.c } : part
    // A formula of its own.
    return made.t === 'Plain' && made.c.length === 1 && made.c[0].t === 'Math' && made.c[0].c[0].t === 'DisplayMath' ? [{ ...made, t: 'Para' }] : [made]
  })
  doc.blocks = (inside(doc.blocks) as Part[]).filter((b) => !empty(b))
}
/** What stands on the tab of a browser is mostly the heading of the page and the name of the site. */
export function titleFromHeading(doc: Doc): void {
  const [first] = doc.blocks
  if (first?.t === 'Header' && first.c[0] === 1) doc.meta.title = { t: 'MetaInlines', c: first.c[2] }
  else if (doc.blocks.some((b) => b.t === 'Header' && b.c[0] === 1)) delete doc.meta.title
}
