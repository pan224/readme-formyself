import { deflateRawSync, crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { finishContents, finishWord, readZip, unpack, writeZip } from '../../src/main/docx'

const pack = (files: Record<string, string>) => writeZip(Object.entries(files).map(([name, text], i) => {
  const data = Buffer.from(text)
  return { name: Buffer.from(name), flags: 0x808, method: i % 2 ? 8 : 0, time: 0x5a215a21, crc: crc32(data), size: data.length, packed: i % 2 ? deflateRawSync(data) : data }
}))
const read = (buf: Buffer) => Object.fromEntries(readZip(buf)!.map((e) => [e.name.toString(), unpack(e).toString()]))
const style = (type: string, id: string, name: string, rest = '', more = '') => `<w:style w:type="${type}"${more} w:styleId="${id}"><w:name w:val="${name}" />${rest}</w:style>`
const NORMAL = style('paragraph', 'a', 'Normal', '<w:pPr><w:spacing w:line="520" w:lineRule="exact"/><w:ind w:firstLineChars="200"/></w:pPr>', ' w:default="1"')
const PAGE = '<w:sectPr><w:pgSz w:h="16838" w:w="11906" /><w:pgMar w:bottom="1000" w:left="1600" w:right="1480" w:top="1000" /></w:sectPr>'
const finish = (body: string, styles = NORMAL) => {
  const out = read(finishWord(pack({ '[Content_Types].xml': '<x/>', 'word/styles.xml': `<w:styles>${styles}</w:styles>`, 'word/document.xml': `<w:body>${body}${PAGE}</w:body>` })))
  return { styles: out['word/styles.xml'], body: out['word/document.xml'].replace(PAGE, '') }
}
const p = (id: string, more = '', content = '<w:r><w:t>x</w:t></w:r>') => `<w:p><w:pPr><w:pStyle w:val="${id}" />${more}</w:pPr>${content}</w:p>`
const picture = (cx: number, cy: number) => `<w:r><w:drawing><wp:inline><wp:extent cx="${cx}" cy="${cy}" /><a:ext cx="${cx}" cy="${cy}" /></wp:inline></w:drawing></w:r>`

describe('the contents of a Word file', () => {
  const FIELD = '<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents" /><w:docPartUnique /></w:docPartObj></w:sdtPr><w:sdtContent><w:p><w:r><w:fldChar w:fldCharType="begin" w:dirty="true" /></w:r></w:p></w:sdtContent></w:sdt>'
  const HEADS = [1, 2, 3, 4].map((x) => style('paragraph', `H${x}`, `heading ${x}`)).join('')
  const made = (body: string, styles = NORMAL + HEADS) => {
    const { file, contents } = finishContents(pack({ 'word/styles.xml': `<w:styles>${styles}</w:styles>`, 'word/document.xml': `<w:body>${body}${PAGE}</w:body>` }), '目录')
    const out = read(file)
    return { contents, styles: out['word/styles.xml'], body: out['word/document.xml'].replace(PAGE, '') }
  }
  const head = (level: number, name: string, inside: string) => `<w:bookmarkStart w:id="1" w:name="${name}" />\n    ${p(`H${level}`, '', inside)}`
  const run = (x: string) => `<w:r><w:t xml:space="preserve">${x}</w:t></w:r>`
  it('are the headings, as links, and Word is not told to update them', () => {
    const { contents, styles, body } = made(FIELD + head(1, 'a', run('第一 ') + run('&amp; 章')) + p('BodyText') + head(3, 'b', run('含 ') + '<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>') + head(4, 'c', run('太深')) + p('H2', '', run('没有书签')))
    expect(contents).toBe(true)
    expect(body).not.toContain('dirty')
    const list = body.slice(0, body.indexOf('</w:sdt>'))
    expect([...list.matchAll(/<w:pStyle w:val="(TOC\d)"\/>|w:anchor="(\w+)"|<w:t(?: [^>]*)?>([^<]*)</g)].map((m) => m[1] ?? m[2] ?? m[3])).toEqual(['目录', 'TOC1', 'a', '第一 &amp; 章', 'TOC3', 'b', '含 x', 'TOC2', '没有书签'])
    expect(['begin', 'separate', 'end'].map((x) => list.split(`w:fldCharType="${x}"`).length - 1)).toEqual([1, 1, 1])
    expect([...styles.matchAll(/w:styleId="(TOC\d)"/g)].map((m) => m[1])).toEqual(['TOC1', 'TOC2', 'TOC3'])
    expect(body.slice(body.indexOf('</w:sdt>'))).toContain(head(4, 'c', run('太深')))
  })
  it('take the styles of a template, and are left out without a heading', () => {
    const own = made(FIELD + head(1, 'a', run('甲')), NORMAL + HEADS + style('paragraph', '11', 'toc 1') + style('paragraph', 'T', 'TOC Heading'))
    expect(own.body).toContain('<w:pStyle w:val="11"/>')
    expect(own.body).toContain('<w:pStyle w:val="T"/>')
    expect(own.styles).not.toContain('w:styleId="TOC1"')
    expect(made(FIELD + p('BodyText'))).toMatchObject({ contents: false, body: `<w:body>${p('BodyText')}</w:body>` })
    expect(made(p('BodyText'))).toMatchObject({ contents: false, styles: `<w:styles>${NORMAL + HEADS}</w:styles>` })
    expect(finishContents(Buffer.from('nothing'), 'x').file).toEqual(Buffer.from('nothing'))
  })
  it('stand above tables with a line at both ends, unless a template has lines of its own', () => {
    const plain = '<w:style w:default="1" w:styleId="Table" w:type="table"><w:name w:val="Table" /><w:tblPr><w:tblInd w:type="dxa" w:w="0" /><w:tblCellMar /></w:tblPr></w:style>'
    expect(made('', plain).styles).toMatch(/<w:tblInd [^>]*\/><w:tblBorders><w:top [^>]*\/><w:bottom [^>]*\/><\/w:tblBorders><w:tblCellMar/)
    const lined = plain.replace('<w:tblCellMar />', '<w:tblBorders><w:insideH /></w:tblBorders><w:tblCellMar />')
    expect(made('', lined).styles).toBe(`<w:styles>${lined}</w:styles>`)
  })
})

describe('Word files made with a template', () => {
  it('are taken apart and put together again', () => {
    const files = { 'a.txt': '甲'.repeat(500), 'b/c.xml': '<x>乙</x>', 'd': '' }
    expect(read(pack(files))).toEqual(files)
    expect(readZip(Buffer.from('no archive at all, but long enough to be one'))).toBeNull()
    expect(finishWord(Buffer.from('nothing'))).toEqual(Buffer.from('nothing'))
  })
  it('get the styles that are used and missing', () => {
    const { styles } = finish(p('FirstParagraph') + p('Compact') + '<w:tbl><w:tblPr><w:tblStyle w:val="Table" /></w:tblPr></w:tbl>' + p('ImageCaption'), NORMAL + style('paragraph', 'a9', 'caption') + style('table', 'aa', 'Table Grid'))
    expect([...styles.matchAll(/w:customStyle="1" w:styleId="(\w+)"/g)].map((m) => m[1])).toEqual(['Compact', 'ImageCaption', 'Table'])
    expect(styles).toMatch(/w:styleId="Compact"><w:name w:val="Compact"\/><w:basedOn w:val="a"\/>.*?<w:ind w:firstLineChars="0" w:firstLine="0"\/>/)
    expect(styles).toMatch(/w:styleId="ImageCaption">.*?<w:basedOn w:val="a9"\/>.*?<w:jc w:val="center"\/>/)
    expect(styles).toMatch(/w:styleId="Table">.*?<w:basedOn w:val="aa"\/>.*?<w:insideV /)
    // Those of the template stay.
    expect(finish(p('Compact'), NORMAL + style('paragraph', 'Compact', 'Compact')).styles).not.toContain('w:customStyle')
    // Where the text has a style of its own, the first paragraph is no exception.
    expect(finish(p('FirstParagraph'), NORMAL + style('paragraph', 'b1', 'Body Text', '<w:basedOn w:val="a" />')).styles).toMatch(/w:styleId="FirstParagraph">.*?<w:basedOn w:val="b1"\/>/)
  })
  it('do not indent items of lists', () => {
    const item = '<w:numPr><w:ilvl w:val="0" /><w:numId w:val="1001" /></w:numPr>'
    expect(finish(p('BodyText', item)).body).toContain('</w:numPr><w:ind w:firstLineChars="0"/></w:pPr>')
    expect(finish(p('BodyText', item + '<w:jc w:val="left" />')).body).toContain('</w:numPr><w:ind w:firstLineChars="0"/><w:jc w:val="left" />')
    expect(finish(p('BodyText')).body).toContain(p('BodyText'))
    expect(finish(p('BodyText', item), style('paragraph', 'Normal', 'Normal')).body).toContain(p('BodyText', item))
  })
  it('show pictures and formulas whole', () => {
    const high = '<w:spacing w:line="520" w:lineRule="atLeast"/>'
    expect(finish(p('BodyText', '', '<m:oMath></m:oMath>')).body).toContain(`<w:pStyle w:val="BodyText" />${high}</w:pPr>`)
    expect(finish('<w:p><m:oMathPara><m:oMath /></m:oMathPara></w:p>').body).toContain(`<w:p><w:pPr>${high}</w:pPr><m:oMathPara>`)
    expect(finish(p('BodyText', '', picture(1000, 500))).body).toContain(high + '<w:ind w:firstLineChars="0"/>')
    // In a text of its own the picture is part of it, with its indent.
    expect(finish(p('BodyText', '', '<w:r><w:t xml:space="preserve">x </w:t></w:r>' + picture(1000, 500))).body).not.toContain('w:ind')
    expect(finish(p('BodyText', '', picture(1000, 500)), style('paragraph', 'Normal', 'Normal')).body).toContain(p('BodyText', '', picture(1000, 500)))
  })
  it('have no picture that is larger than the page', () => {
    // 8826 of the 20ths of a point between the margins, 635 units each.
    expect(finish(p('Figure', '', picture(8826 * 635 * 2, 1000))).body).toContain(picture(8826 * 635, 500))
    expect(finish(p('Figure', '', picture(1000, 1000))).body).toContain(picture(1000, 1000))
    const [, cx, cy] = /cx="(\d+)" cy="(\d+)"/.exec(finish(p('Figure', '', picture(5_000_000, 50_000_000))).body)!.map(Number)
    expect(cy).toBeLessThan(14838 * 635)
    expect(cy / cx).toBeCloseTo(10, 3)
  })
})
