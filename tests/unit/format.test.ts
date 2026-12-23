import { describe, expect, it } from 'vitest'
import { restyle } from '../../src/renderer/editor/restyle'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { Serializer, serializeMarkdown } from '../../src/renderer/editor/serialize'
import { parseInline, wholeRange, type InlineOptions } from '../../src/renderer/editor/inline'
import { alignTag, asHtml, asMarkdown, isPlain, readsAsHtml, sized, styleOf, withAttrs, withStyle, type Img } from '../../src/renderer/editor/tags'

const opts: InlineOptions = { math: true, sub: true, sup: true, highlight: true, refs: new Map() }
/** Marks the range with «» before and after. */
const styled = (marked: string, value: string | null, prop: 'color' | 'font-size' = 'color') => {
  const from = marked.indexOf('«')
  const to = marked.indexOf('»') - 1
  const r = restyle(marked.replace(/[«»]/g, ''), opts, from, to, prop, value)
  return r.text.slice(0, r.from) + '«' + r.text.slice(r.from, r.to) + '»' + r.text.slice(r.to)
}
const red = '<span style="color:red">'
const blue = '<span style="color:blue">'

describe('colour and size', () => {
  it('puts a tag around plain text and leaves blanks outside', () => {
    expect(styled('a «word» b', 'red')).toBe(`a ${red}«word»</span> b`)
    expect(styled('a« word »b', 'red')).toBe(`a ${red}«word»</span> b`)
  })
  it('changes a tag that is there instead of nesting another', () => {
    expect(styled(`a ${red}«word»</span> b`, 'blue')).toBe(`a ${blue}«word»</span> b`)
    expect(styled(`a «${red}word</span>» b`, 'blue')).toBe(`a ${blue}«word»</span> b`)
    expect(styled(`${red}«word»</span>`, '20px', 'font-size')).toBe('<span style="color:red; font-size:20px;">«word»</span>')
    expect(styled('<span style="color:red; font-size:20px;">«word»</span>', null)).toBe('<span style="font-size:20px">«word»</span>')
  })
  it('takes the tag away when it says nothing more', () => {
    expect(styled(`a ${red}«word»</span> b`, null)).toBe('a «word» b')
    expect(styled('<font color="red">«word»</font>', null)).toBe('«word»')
    expect(styled('<font color="red" face="x">«word»</font>', null)).toBe('<font face="x">«word»</font>')
    expect(styled('plain «word»', null)).toBe('plain «word»')
  })
  it('clears what the range covers', () => {
    expect(styled(`«a ${red}b</span> c ${blue}d</span>»`, 'green')).toBe('<span style="color:green">«a b c d»</span>')
    expect(styled(`«a ${red}b</span> c»`, null)).toBe('«a b c»')
  })
  it('splits a tag of which only a part changes back', () => {
    expect(styled(`${red}one «two» three</span>`, null)).toBe(`${red}one </span>«two»${red} three</span>`)
    expect(styled(`${red}«one» two</span>`, null)).toBe(`«one»${red} two</span>`)
    expect(styled(`${red}one «two»</span>`, null)).toBe(`${red}one </span>«two»`)
    expect(styled(`${red}one «two» three</span>`, 'blue')).toBe(`${red}one ${blue}«two»</span> three</span>`)
  })
  it('never cuts other markup in two', () => {
    expect(styled('**ab«cd** ef»', 'red')).toBe(`${red}«**abcd** ef»</span>`)
    expect(styled('x `a«b` c»', 'red')).toBe(`x ${red}«\`ab\` c»</span>`)
    expect(styled('**a «b» c**', 'red')).toBe(`**a ${red}«b»</span> c**`)
    expect(styled('中**«文»**字', 'red')).toBe(`中${red}«**文**»</span>字`)
    expect(styled('中**«文»字**', 'red')).toBe(`中${red}«**文字**»</span>`)
    expect(styled(`${red}one **two «three» four** five</span>`, null)).toBe(`${red}one </span>**${red}two </span>«three»${red} four</span>**${red} five</span>`)
    expect(styled('<font color="red">a «b»</font>', null)).toBe('<font color="red">a </font>«b»')
  })
  it('leaves nothing but the words behind, whatever was done before', () => {
    let seed = 1
    const rnd = (k: number) => { seed = (seed * 48271) % 2147483647; return seed % k }
    const words = (s: string) => s.replace(/<[^>]*>|[*]/g, '')
    for (let run = 0; run < 3000; run++) {
      let text = ['alpha beta gamma delta', 'one **two three** four *five*', `x ${red}y **z** w</span> v`][rnd(3)]
      const plain = words(text)
      for (let k = 0; k < 5; k++) {
        const [a, b] = [rnd(text.length + 1), rnd(text.length + 1)].sort((p, q) => p - q)
        const { from, to } = wholeRange(parseInline(text, opts), a, b)
        if (from === to || /^\s*$/.test(text.slice(from, to))) continue
        const prop = rnd(3) ? 'color' : 'font-size' as const
        const value = rnd(3) ? (prop === 'color' ? ['red', 'blue'][rnd(2)] : '20px') : null
        const was = text
        const r = restyle(text, opts, from, to, prop, value)
        text = r.text
        expect(words(text), `${was} [${from},${to}] ${prop} ${value}`).toBe(plain)
        expect((text.match(/<span/g) ?? []).length).toBe((text.match(/<\/span/g) ?? []).length)
        const all = parseInline(text, opts)
        const loose = JSON.stringify(all).includes('"closing":true')
        expect(loose, `${was} -> ${text}`).toBe(false)
      }
    }
  })
})

describe('tags', () => {
  it('change without touching the rest', () => {
    expect(withAttrs("<img src='a.png' width=30>", { width: '50%' })).toBe('<img src=\'a.png\' width="50%">')
    expect(withAttrs('<img src="a.png" />', { width: '50%' })).toBe('<img src="a.png" width="50%" />')
    expect(withStyle('<img src="a.png" style="zoom:50%; float:left" />', { zoom: null })).toBe('<img src="a.png" style="float:left" />')
    expect(withStyle('<img src="a.png" style="float: left;" />', { zoom: null })).toBe('<img src="a.png" style="float: left;" />')
    expect(styleOf('<span style="background-color:red">', 'color')).toBe(null)
  })
  it('tell alignment and nothing else', () => {
    expect(alignTag('<div align="center">x')).toEqual({ open: '<div align="center">', tag: 'div', align: 'center', rest: 'x' })
    expect(alignTag('<p style="text-align: right;">')?.align).toBe('right')
    expect(alignTag('<center>')?.align).toBe('center')
    expect(alignTag('<div align="center" class="k">')).toBe(null)
    expect(alignTag('<div>')).toBe(null)
    expect(alignTag('<div align="justify">')).toBe(null)
  })
  it('know what reads the same in HTML', () => {
    expect(readsAsHtml('<img src="a.png" /> 图 <b>1</b> &amp;')).toBe(true)
    for (const s of ['**x**', '![](a.png)', '[x]', 'a\nb', '`x`', '$x$', 'https://a.b']) expect(readsAsHtml(s), s).toBe(false)
  })
})

describe('sizes of images', () => {
  const md: Img = { html: false, raw: '![say "x"](a b.png "t")', href: 'a b.png', alt: 'say "x"', title: 't' }
  it('turn Markdown into HTML and back', () => {
    const half = sized(md, '50%')
    expect(half).toBe('<img src="a b.png" alt="say &quot;x&quot;" title="t" width="50%" />')
    const img: Img = { html: true, raw: sized({ ...md, html: true, raw: half }, null), href: 'a b.png', alt: 'say &quot;x&quot;', title: 't' }
    expect(isPlain(img)).toBe(true)
    expect(asMarkdown(img)).toBe('![say "x"](<a b.png> "t")')
    expect(asHtml(md)).toContain('title="t"')
  })
  it('replace every earlier size', () => {
    const raw = '<img src="b.png" width="300" height="20" style="float: left; zoom:50%" />'
    expect(sized({ html: true, raw, href: 'b.png', alt: '', title: '' }, '40%')).toBe('<img src="b.png" style="float:left" width="40%" />')
  })
})

describe('aligned blocks', () => {
  const types = (md: string) => parseMarkdown(md).doc.children.map((c) => c.type.name).join(' ')
  const rewrite = (md: string) => new Serializer().blocks(parseMarkdown(md).doc)
  it('are read from the ways people write them', () => {
    for (const md of ['<div align="center">x</div>', '<p align="right"><img src="a.png"></p>', '<center>x <b>y</b></center>', '<div align="center">\n\n**x**\n\n</div>', '<div style="text-align: center">\n\n# x\n\n- y\n\n</div>',
      '<p align="center">\n  <img src="a.png">\n</p>']) expect(types(md), md).toBe('aligned')
  })
  it('leave to HTML what says more, or is not closed', () => {
    for (const md of ['<div>x</div>', '<div align="center" id="k">x</div>', '<div align="center">**x**</div>', '<div align="center"><div>x</div></div>', '<p align="center">\n  <a href="b"><img src="a.png"></a>\n  <img src="b.png">\n</p>']) expect(types(md), md).toBe('html_block')
    expect(types('<div align="center">\n\nx\n')).toBe('html_block paragraph')
    expect(types('<p align="center">\n\nx\n\n</p>')).toBe('html_block paragraph html_block')
    expect(types('> <div align="center">\n\nx\n\n</div>')).toBe('blockquote paragraph html_block')
  })
  it('can stand in one another', () => {
    const md = '<div align="center">\n\nx\n\n<div align="right">\n\n**y**\n\n</div>\n\nz\n\n</div>\n\nend'
    expect(types(md)).toBe('aligned paragraph')
    expect(rewrite(md)).toBe(md)
  })
  it('are written back as they were until they are edited', () => {
    const md = '<p align="center">\n  <img src="a.png">\n</p>\n\n<center>\n\n*x*\n\n</center>\n\n\ntext\n'
    const { doc, origin } = parseMarkdown(md)
    expect(serializeMarkdown(doc, origin).text).toBe(md)
    expect(rewrite(md)).toBe('<p align="center"><img src="a.png"></p>\n\n<center>\n\n*x*\n\n</center>\n\ntext')
  })
})
