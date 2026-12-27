/**
 * Pandoc takes fonts, margins and headers from a Word template, but it reckons with styles that only its own template
 * has. Where they are missing, tables have no lines, lists and captions are indented like the text, numbers of notes
 * stand on the line, and with lines of a fixed height only a slice of each picture is seen. This puts that right in the
 * finished file. Pure: bytes in, bytes out.
 */
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'

interface Entry { name: Buffer; flags: number; method: number; time: number; crc: number; size: number; packed: Buffer }

/** The files in an archive, packed as they are. Null if this is none of the plain sort that Word and Pandoc write. */
export function readZip(buf: Buffer): Entry[] | null {
  let end = buf.length - 22
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) return null
  const out: Entry[] = []
  let at = buf.readUInt32LE(end + 16)
  try {
    for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
      if (buf.readUInt32LE(at) !== 0x02014b50) return null
      const [flags, method, time, crc, packed, size, name, extra, note, local] = [buf.readUInt16LE(at + 8), buf.readUInt16LE(at + 10), buf.readUInt32LE(at + 12), buf.readUInt32LE(at + 16), buf.readUInt32LE(at + 20),
        buf.readUInt32LE(at + 24), buf.readUInt16LE(at + 28), buf.readUInt16LE(at + 30), buf.readUInt16LE(at + 32), buf.readUInt32LE(at + 42)]
      // Locked, or so large that the numbers do not fit here.
      if (flags & 1 || local === 0xffffffff || packed === 0xffffffff) return null
      const data = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
      out.push({ name: buf.subarray(at + 46, at + 46 + name), flags, method, time, crc, size, packed: buf.subarray(data, data + packed) })
      at += 46 + name + extra + note
    }
  } catch { return null }
  return out
}
export const unpack = ({ method, packed }: Entry): Buffer => (method ? inflateRawSync(packed) : packed)

export function writeZip(entries: Entry[]): Buffer {
  const parts: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const e of entries) {
    const head = Buffer.alloc(26)
    head.writeUInt16LE(20, 0)
    // The sizes stand here and not behind the data.
    head.writeUInt16LE(e.flags & ~8, 2)
    head.writeUInt16LE(e.method, 4)
    head.writeUInt32LE(e.time, 6)
    head.writeUInt32LE(e.crc, 10)
    head.writeUInt32LE(e.packed.length, 14)
    head.writeUInt32LE(e.size, 18)
    head.writeUInt16LE(e.name.length, 22)
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), head, e.name, e.packed)
    const place = Buffer.alloc(14)
    place.writeUInt32LE(at, 10)
    list.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, place, e.name)
    at += 30 + e.name.length + e.packed.length
  }
  const table = Buffer.concat(list)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(table.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, table, end])
}

const attr = (tag: string, name: string): string | undefined => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]
const NO_INDENT = '<w:ind w:firstLineChars="0" w:firstLine="0"/>'

interface Style { id: string; type: string; name: string; xml: string }
function stylesOf(xml: string): Style[] {
  return [...xml.matchAll(/<w:style\s[^>]*>[^]*?<\/w:style>/g)].map(([x]) => {
    const tag = x.slice(0, x.indexOf('>') + 1)
    return { id: attr(tag, 'w:styleId') ?? '', type: attr(tag, 'w:type') ?? '', name: (/<w:name\s+w:val="([^"]*)"/.exec(x)?.[1] ?? '').toLowerCase(), xml: x }
  })
}

/** What a paragraph gets from its style and those it is based on: an attribute of `<w:ind>` or `<w:spacing>`. */
function inherited(styles: Map<string, Style>, id: string | undefined, element: string, name: string, defaults: string): string | undefined {
  for (let s = styles.get(id ?? ''), i = 0; s && i < 20; s = styles.get(/<w:basedOn\s+w:val="([^"]*)"/.exec(s.xml)?.[1] ?? ''), i++) {
    const tag = new RegExp(`<w:${element}\\s[^>]*>`).exec(s.xml)?.[0]
    const value = tag && attr(tag, name)
    if (value !== undefined) return value
  }
  const tag = new RegExp(`<w:${element}\\s[^>]*>`).exec(/<w:pPrDefault>[^]*?<\/w:pPrDefault>/.exec(defaults)?.[0] ?? '')?.[0]
  return tag && attr(tag, name)
}

/** Puts properties into a paragraph, in the order that Word asks for: `<w:spacing>`, `<w:ind>`, and only then `<w:jc>` and the like. */
function withProperties(p: string, xml: string): string {
  const own = /^<w:p(?:\s[^>]*)?>\s*<w:pPr>([^]*?)<\/w:pPr>/.exec(p)
  if (!own) return p.replace(/^<w:p(?:\s[^>]*)?>/, (m) => `${m}<w:pPr>${xml}</w:pPr>`)
  const from = own.index + own[0].length - '</w:pPr>'.length - own[1].length
  const later = own[1].search(/<w:(?:contextualSpacing|mirrorIndents|suppressOverlap|jc|textDirection|textAlignment|textboxTightWrap|outlineLvl|divId|cnfStyle|rPr|sectPr|pPrChange)\b/)
  const at = from + (later < 0 ? own[1].length : later)
  return p.slice(0, at) + xml + p.slice(at)
}

const put = (e: Entry | undefined, text: string): void => { if (e) { const data = Buffer.from(text, 'utf8'); Object.assign(e, { method: 8, size: data.length, crc: crc32(data), packed: deflateRawSync(data) }) } }

/** What Pandoc's own table style lacks: a line above and one below, as such tables have in print. */
const EDGES = `<w:tblBorders>${['top', 'bottom'].map((x) => `<w:${x} w:val="single" w:sz="8" w:space="0" w:color="auto"/>`).join('')}</w:tblBorders>`

/** And its captions, which are slanted and stand at the left: small and in the middle, as on the page, with the figures above them. Only where a style is still Pandoc's own. */
const withCaptions = (styles: string): string => styles
  .replace(/(<w:style\s[^>]*w:styleId="Caption"[^>]*>(?:(?!<\/w:style>|<w:jc\b)[^])*?<w:spacing\s[^>]*\/>)(\s*<\/w:pPr>\s*<w:rPr>)\s*<w:i\s*\/>(\s*<\/w:rPr>)/, '$1<w:jc w:val="center"/>$2<w:sz w:val="21"/><w:szCs w:val="21"/>$3')
  .replace(/(<w:style\s[^>]*w:styleId="Figure"[^>]*>(?:(?!<\/w:style>|<w:pPr>)[^])*)(?=<\/w:style>)/, '$1<w:pPr><w:jc w:val="center"/></w:pPr>')

/**
 * Pandoc leaves the contents to Word, as a field without a result. Word then asks at every opening whether it may update
 * fields "that may refer to other files", and shows nothing until it may. So the headings are written into it here, as
 * links; the pages they are on only Word can know.
 */
export function finishContents(file: Buffer, title: string): { file: Buffer; contents: boolean } {
  const entries = readZip(file)
  const find = (name: string) => entries?.find((e) => e.name.toString() === name)
  const [stylesFile, documentFile] = ['word/styles.xml', 'word/document.xml'].map(find)
  if (!entries || !stylesFile || !documentFile) return { file, contents: false }
  let styles = unpack(stylesFile).toString('utf8')
  let text = unpack(documentFile).toString('utf8')
  const all = stylesOf(styles)
  const idOf = (name: string) => all.find((s) => s.type === 'paragraph' && s.name === name)?.id

  styles = styles.replace(/<w:style\s[^>]*w:styleId="Table"[^>]*>[^]*?<\/w:style>/, (x) => (/<w:tblBorders>|<w:insideH/.test(x) ? x : x.replace(/(<w:tblInd\s[^>]*\/>)|(?=<w:tblCellMar>)/, (m) => m + EDGES)))

  styles = withCaptions(styles)
  // A table that is narrower than the page would stand beside its title.
  text = text.replace(/(<w:pStyle\s+w:val="TableCaption"(?:(?!<\/w:p>)[^])*<\/w:p>\s*<w:tbl>\s*<w:tblPr>\s*<w:tblStyle\s[^>]*\/>(?:\s*<w:tblW\s[^>]*\/>)?)(?!\s*<w:jc\b)/g, '$1<w:jc w:val="center"/>')

  let contents = false
  const list = /<w:sdt>(?:(?!<\/w:sdt>)[^])*?<w:docPartGallery w:val="Table of Contents"[^]*?<\/w:sdt>/.exec(text)
  if (list) {
    const levels = new Map([1, 2, 3].flatMap((level) => { const id = idOf(`heading ${level}`); return id ? [[id, level] as const] : [] }))
    const found = [...text.matchAll(/((?:<w:bookmarkStart\s[^>]*>\s*)*)<w:p>\s*<w:pPr>\s*<w:pStyle w:val="([^"]*)"\s*\/>([^]*?)<\/w:p>/g)].flatMap(([, marks, id, inside]) => {
      const level = levels.get(id)
      const words = [...inside.matchAll(/<(?:w|m):t(?:\s[^>]*)?>([^<]*)<|<w:(?:tab|br)\s*\/>/g)].map((m) => m[1] ?? ' ').join('').trim()
      return level && words ? [{ level, words, to: /w:name="([^"]*)"/.exec(marks)?.[1] }] : []
    })
    const names = [1, 2, 3].map((level) => idOf(`toc ${level}`) ?? `TOC${level}`)
    const lines = found.map(({ level, words, to }, i) => {
      const run = `<w:r><w:t xml:space="preserve">${words}</w:t></w:r>`
      const begin = i ? '' : '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>'
      const end = i < found.length - 1 ? '' : '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
      return `<w:p><w:pPr><w:pStyle w:val="${names[level - 1]}"/></w:pPr>${begin}${to ? `<w:hyperlink w:anchor="${to}" w:history="1">${run}</w:hyperlink>` : run}${end}</w:p>`
    })
    const head = `<w:p><w:pPr><w:pStyle w:val="${idOf('toc heading') ?? 'TOCHeading'}"/></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia"/></w:rPr><w:t>${title}</w:t></w:r></w:p>`
    contents = lines.length > 0
    text = text.slice(0, list.index) + (contents ? list[0].replace(/<w:sdtContent>[^]*<\/w:sdtContent>/, () => `<w:sdtContent>${head}${lines.join('')}</w:sdtContent>`) : '') + text.slice(list.index + list[0].length)
    const normal = all.find((s) => s.type === 'paragraph' && /^<w:style\s[^>]*w:default="(?:1|true|on)"/.test(s.xml))?.id ?? idOf('normal') ?? 'Normal'
    const missing = [1, 2, 3].filter((level) => !idOf(`toc ${level}`)).map((level) => `<w:style w:type="paragraph" w:styleId="TOC${level}"><w:name w:val="toc ${level}"/><w:basedOn w:val="${normal}"/><w:next w:val="${normal}"/><w:autoRedefine/><w:uiPriority w:val="39"/><w:unhideWhenUsed/>` +
      `<w:pPr><w:spacing w:before="0" w:after="60"/><w:ind w:left="${(level - 1) * 420}" w:firstLineChars="0" w:firstLine="0"/></w:pPr></w:style>`)
    if (contents) styles = styles.replace('</w:styles>', () => missing.join('') + '</w:styles>')
  }
  put(stylesFile, styles)
  put(documentFile, text)
  return { file: writeZip(entries), contents }
}

export function finishWord(file: Buffer): Buffer {
  const entries = readZip(file)
  const find = (name: string) => entries?.find((e) => e.name.toString() === name)
  const [stylesFile, documentFile, notesFile] = ['word/styles.xml', 'word/document.xml', 'word/footnotes.xml'].map(find)
  if (!entries || !stylesFile || !documentFile) return file
  let styles = unpack(stylesFile).toString('utf8')
  const texts = [documentFile, notesFile].map((e) => (e ? unpack(e).toString('utf8') : ''))

  const all = stylesOf(styles)
  const byName = (type: string, ...names: string[]) => all.find((s) => s.type === type && names.includes(s.name))?.id
  const normal = all.find((s) => s.type === 'paragraph' && /^<w:style\s[^>]*w:default="(?:1|true|on)"/.test(s.xml))?.id ?? byName('paragraph', 'normal') ?? 'Normal'
  const body = byName('paragraph', 'body text') ?? normal
  const caption = byName('paragraph', 'caption')
  const byId = new Map(all.map((s) => [s.id, s]))
  const of = (element: string, name: string, id = body) => inherited(byId, id, element, name, styles)
  /** Lines of a fixed height: of whatever is higher only a slice is seen. */
  const fixed = [body, normal].map((id) => (of('spacing', 'w:lineRule', id) === 'exact' ? of('spacing', 'w:line', id) : undefined)).find((x) => x)
  const indented = [body, normal].some((id) => [of('ind', 'w:firstLineChars', id), of('ind', 'w:firstLine', id)].some((x) => Number(x ?? 0) > 0))

  const paragraph = (name: string, properties: string, look = '', base = normal) => [name, 'paragraph', `<w:basedOn w:val="${base}"/><w:qFormat/><w:pPr>${properties}</w:pPr>${look && `<w:rPr>${look}</w:rPr>`}`]
  const letters = (name: string, look: string) => [name, 'character', `<w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr>${look}</w:rPr>`]
  const line = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`
  const grid = byName('table', 'table grid') ?? byName('table', 'normal table')
  const centred = `${NO_INDENT}<w:jc w:val="center"/>`
  const wanted: Record<string, string[]> = {
    ...(body !== normal ? { FirstParagraph: ['First Paragraph', 'paragraph', `<w:basedOn w:val="${body}"/><w:qFormat/>`] } : {}),
    Compact: paragraph('Compact', `<w:spacing w:before="0" w:after="0"/>${NO_INDENT}`),
    BlockText: paragraph('Block Text', '<w:ind w:left="480" w:right="480"/>'),
    ImageCaption: paragraph('Image Caption', centred, '', caption),
    TableCaption: paragraph('Table Caption', `<w:keepNext/>${centred}`, '', caption),
    Figure: paragraph('Figure', centred),
    CaptionedFigure: paragraph('Captioned Figure', `<w:keepNext/>${centred}`),
    Author: paragraph('Author', centred),
    Date: paragraph('Date', centred),
    TOCHeading: paragraph('TOC Heading', centred, '<w:b/>'),
    FootnoteText: paragraph('footnote text', `<w:snapToGrid w:val="0"/><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>${NO_INDENT}<w:jc w:val="left"/>`, '<w:sz w:val="18"/><w:szCs w:val="18"/>'),
    FootnoteReference: letters('footnote reference', '<w:vertAlign w:val="superscript"/>'),
    Hyperlink: letters('Hyperlink', '<w:color w:val="0563C1"/><w:u w:val="single"/>'),
    VerbatimChar: letters('Verbatim Char', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>'),
    Table: ['Table', 'table', `${grid ? `<w:basedOn w:val="${grid}"/>` : ''}<w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(line).join('')}</w:tblBorders>` +
      '<w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr></w:tblStylePr>']
  }
  const used = new Set([...texts, styles].flatMap((x) => [...x.matchAll(/<w:(?:pStyle|rStyle|tblStyle|basedOn|link)\s+w:val="([^"]*)"/g)].map((m) => m[1])))
  const added = Object.entries(wanted).filter(([id]) => used.has(id) && !byId.has(id))
    .map(([id, [name, type, rest]]) => `<w:style w:type="${type}" w:customStyle="1" w:styleId="${id}"><w:name w:val="${name}"/>${rest}</w:style>`)
  // Pandoc bases its style for code on one that a template in Chinese has under another id.
  styles = styles.replace(/(<w:name\s+w:val="Source Code"\s*\/>\s*<w:basedOn\s+w:val=")[^"]*("\s*\/>[^]*?<w:pPr>\s*<w:wordWrap\s+w:val="off"\s*\/>)(\s*<\/w:pPr>)/, (_m, a, b, c) => `${a}${normal}${b}<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>${NO_INDENT}<w:jc w:val="left"/>${c}`)
    .replace('</w:styles>', () => added.join('') + '</w:styles>')

  // What of a page there is for a picture, in the units in which Word gives its size.
  const page = (/<w:sectPr[^]*?<\/w:sectPr>/g[Symbol.match](texts[0]) ?? []).at(-1) ?? ''
  const room = (size: string, a: string, b: string) => {
    const [whole, first, second] = [[/<w:pgSz\s[^>]*>/, size], [/<w:pgMar\s[^>]*>/, a], [/<w:pgMar\s[^>]*>/, b]].map(([re, name]) => Number(attr((re as RegExp).exec(page)?.[0] ?? '', name as string)))
    const left = (whole - Math.abs(first) - Math.abs(second)) * 635
    return left > 0 ? left : Infinity
  }
  const [wide, high] = [room('w:w', 'w:left', 'w:right'), room('w:h', 'w:top', 'w:bottom') * .93]
  const [document, notes] = texts.map((text) => text.replace(/<w:p(?:\s[^>]*)?>[^]*?<\/w:p>/g, (p) => {
    const picture = p.includes('<w:drawing')
    const spacing = fixed && (picture || p.includes('<m:oMath')) ? `<w:spacing w:line="${fixed}" w:lineRule="atLeast"/>` : ''
    const indent = indented && (p.includes('<w:numPr>') || picture && !p.includes('<w:t>') && !p.includes('<w:t ')) ? '<w:ind w:firstLineChars="0"/>' : ''
    if (spacing || indent) p = withProperties(p, spacing + indent)
    return !picture ? p : p.replace(/<w:drawing[^]*?<\/w:drawing>/g, (d) => {
      const size = /<wp:extent\s[^>]*>/.exec(d)?.[0] ?? ''
      const [cx, cy] = [Number(attr(size, 'cx')), Number(attr(size, 'cy'))]
      const by = Math.min(1, wide / cx, high / cy)
      return !(by < 1) ? d : d.replace(/<(?:wp:extent|a:ext)\s[^>]*>/g, (tag) => tag.replace(/\s(c[xy])="(\d+)"/g, (_m, k, v) => ` ${k}="${Math.round(Number(v) * by)}"`))
    })
  }))

  put(stylesFile, styles)
  put(documentFile, document)
  put(notesFile, notes)
  return writeZip(entries)
}
