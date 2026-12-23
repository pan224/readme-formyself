import { describe, expect, it } from 'vitest'
import { hasSign, plainPart, restyle, restyleAt, toggleAt, toggleParts, type Sign } from '../../src/renderer/editor/restyle'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { Serializer, serializeMarkdown } from '../../src/renderer/editor/serialize'
import { inlineText, parseInline, type InlineNode, type InlineOptions } from '../../src/renderer/editor/inline'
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
  it('splits a tag of which only a part changes', () => {
    expect(styled(`${red}one «two» three</span>`, null)).toBe(`${red}one</span> «two» ${red}three</span>`)
    expect(styled(`${red}«one» two</span>`, null)).toBe(`«one» ${red}two</span>`)
    expect(styled(`${red}one «two»</span>`, null)).toBe(`${red}one</span> «two»`)
    expect(styled(`${red}one «two» three</span>`, 'blue')).toBe(`${red}one</span> ${blue}«two»</span> ${red}three</span>`)
    expect(styled('<span style="font-size:150%">one «two»</span>', '175%', 'font-size')).toBe('<span style="font-size:150%">one</span> <span style="font-size:175%">«two»</span>')
    // Others nest them.
    expect(styled(`${red}one ${blue}two «three»</span></span>`, null)).toBe(`${red}one</span> ${blue}two</span> «three»`)
  })
  it('never cuts other markup in two', () => {
    expect(styled('**ab«cd** ef»', 'red')).toBe(`${red}**ab«cd** ef»</span>`)
    expect(styled('x `a«b` c»', 'red')).toBe(`x ${red}\`a«b\` c»</span>`)
    expect(styled('**a «b» c**', 'red')).toBe(`**a ${red}«b»</span> c**`)
    expect(styled('中**«文»**字', 'red')).toBe(`中${red}**«文»**</span>字`)
    expect(styled('中**«文»字**', 'red')).toBe(`中${red}**«文»字**</span>`)
    expect(styled(`${red}one **two «three» four** five</span>`, null)).toBe(`${red}one</span> **${red}two</span> «three» ${red}four</span>** ${red}five</span>`)
    expect(styled('<font color="red">a «b»</font>', null)).toBe('<font color="red">a</font> «b»')
  })
  it('stays out of the way of a backslash', () => {
    expect(styled('C:\\«Windows»', 'red')).toBe(`C:\\\\${red}«Windows»</span>`)
    expect(styled('«C:\\dir\\»', 'red')).toBe(`${red}«C:\\dir\\»\\</span>`)
  })
  it('leaves the caret at its letter', () => {
    const at = (marked: string, value: string | null) => { const p = marked.indexOf('|'); const text = marked.replace('|', ''); const r = restyleAt(text, opts, p, 'color', value, { from: text.indexOf('word'), to: text.indexOf('word') + 4 }); return r.text.slice(0, r.from) + '|' + r.text.slice(r.from) }
    expect(at('**w|ord** x', 'red')).toBe(`${red}**w|ord**</span> x`)
    expect(at('a wo|rd b', 'red')).toBe(`a ${red}wo|rd</span> b`)
    expect(at(`a ${red}wo|rd</span> b`, null)).toBe('a wo|rd b')
  })
})

const is = (type: string, ...tags: string[]) => (x: InlineNode) => x.type === type || x.type === 'html' && tags.includes(x.value!)
const SIGNS: Record<string, Sign> = {
  bold: { open: '**', close: '**', is: is('strong', 'strong', 'b'), tag: 'strong' }, italic: { open: '*', close: '*', is: is('em', 'em', 'i'), tag: 'em' },
  strike: { open: '~~', close: '~~', is: is('del', 'del', 's'), tag: 'del' }, mark: { open: '==', close: '==', is: is('mark', 'mark'), tag: 'mark' },
  under: { open: '<u>', close: '</u>', is: is('', 'u', 'ins') }, code: { open: '`', close: '`', is: is('code', 'code'), solid: true }
}
const toggled = (marked: string | string[], sign: Sign): string | string[] => {
  const list = [marked].flat().map((m) => { const from = m.indexOf('«'); return { text: m.replace(/[«»]/g, ''), from, to: m.indexOf('»') - 1 } })
  const out = toggleParts(list, opts, sign).map((r) => r.text.slice(0, r.from) + '«' + r.text.slice(r.from, r.to) + '»' + r.text.slice(r.to))
  return Array.isArray(marked) ? out : out[0]
}

describe('signs', () => {
  const { bold, italic, strike, under, code } = SIGNS
  it('come and go', () => {
    expect(toggled('a «word» b', bold)).toBe('a **«word»** b')
    expect(toggled('a **«word»** b', bold)).toBe('a «word» b')
    expect(toggled('a «**word** »b', bold)).toBe('a «word» b')
    expect(toggled('a <b>«word»</b> b', bold)).toBe('a «word» b')
    expect(toggled(`«${red}**a**</span>»`, bold)).toBe(`${red}«a»</span>`)
  })
  it('take in what has them already', () => {
    expect(toggled('**你**«好»', bold)).toBe('**你«好»**')
    expect(toggled('«你»**好**', bold)).toBe('**«你»好**')
    expect(toggled('«这是**重要**的事»', bold)).toBe('**«这是重要的事»**')
    expect(toggled('«**重要**的事»', bold)).toBe('**«重要的事»**')
    expect(toggled('«one ~~two»~~ three', strike)).toBe('~~«one two»~~ three')
  })
  it('come together when a tag between them goes', () => {
    expect(toggled('**a**<u>«**b**»</u>', under)).toBe('**a«b**»')
    expect(styled(`**a**${red}«**b**»</span>`, null)).toBe('**a«b**»')
  })
  it('are tags where signs do not work', () => {
    expect(toggled('US«$100»', bold)).toBe('US<strong>«$100»</strong>')
    expect(toggled('«50%»off', bold)).toBe('<strong>«50%»</strong>off')
    expect(toggled('US<strong>«$100»</strong>', bold)).toBe('US«$100»')
    expect(toggled('**a**«b»', italic)).toBe('**a***«b»*')
    expect(toggled('x<u>«**“b”**»</u>y', under)).toBe('x«<strong>“b”</strong>»y')
    expect(toggled('C:\\«Windows»', bold)).toBe('C:\\\\**«Windows»**')
  })
  it('treat every paragraph by itself', () => {
    expect(toggled(['«**one**»', '«**two**»'], italic)).toEqual(['*«**one**»*', '*«**two**»*'])
    expect(toggled(['«**a** x **b**»', '«**c** y **d**»'], bold)).toEqual(['**«a x b»**', '**«c y d»**'])
    expect(toggled(['«**one**»', '«two»'], bold)).toEqual(['«**one**»', '**«two»**'])
    expect(toggled(['**«one»**', '**«two»**'], bold)).toEqual(['«one»', '«two»'])
  })
  it('hold code with backticks in it', () => {
    expect(toggled('«a `b` c»', code)).toBe('`«a b c»`')
    expect(toggled('«a``b`c»', code)).toBe('```«a``b`c»```')
  })
  it('go around a caret, and away again', () => {
    const at = (marked: string, sign = bold) => { const p = marked.indexOf('|'); const r = toggleAt(marked.replace('|', ''), opts, p, sign, null); return r.text.slice(0, r.from) + '|' + r.text.slice(r.from) }
    expect(at('a | b')).toBe('a **|** b')
    expect(at('a **|** b')).toBe('a | b')
    expect(at('a **w|ord** b')).toBe('a w|ord b')
  })
  it('are taken off without losing anything', () => {
    const plain = (s: string) => { const r = plainPart({ text: s, from: 0, to: s.length }, opts); return r.text }
    expect(plain('**a**<br>b $x$ `c` `<div>` ![i](a.png)')).toBe('a<br>b $x$ c `<div>` ![i](a.png)')
  })
  it('leave the words alone, whatever is done in which order', () => {
    let seed = Number(process.env.FUZZ_SEED ?? 7)
    const rnd = (k: number) => { seed = (seed * 48271) % 2147483647; return seed % k }
    const visible = (s: string) => inlineText(s, parseInline(s, opts))
    const texts = ['alpha beta gamma delta', '价格是100元，其中**税费**占*两成*。', 'one **two three** four *five* six', `x ${red}y **z** w</span> v`, 'a [link **b**](u) c `d` e', '(see "this") and that!', '~~a~~ b ==c== d']
    const bad: string[] = []
    for (let run = 0; run < 6000; run++) {
      let text = texts[rnd(texts.length)]
      const words = visible(text)
      for (let k = 0; k < 5; k++) {
        const [from, to] = [rnd(text.length + 1), rnd(text.length + 1)].sort((p, q) => p - q)
        if (!visible(text.slice(from, to)).trim()) continue
        const name = [...Object.keys(SIGNS).filter((x) => x !== 'code'), 'red', 'blue', 'none', 'big'][rnd(9)]
        const was = text
        const sign = SIGNS[name]
        const r = sign ? toggleParts([{ text, from, to }], opts, sign)[0] : restyle(text, opts, from, to, name === 'big' ? 'font-size' : 'color', { red: 'red', blue: 'blue', big: '150%' }[name] ?? null)
        text = r.text
        if (visible(text) !== words) { bad.push(`${name} on ${was.slice(0, from)}«${was.slice(from, to)}»${was.slice(to)} -> ${text}`); break }
        if (sign && r.text !== was && !hasSign({ text: was, from, to }, opts, sign) && !hasSign({ text, from: r.from, to: r.to }, opts, sign)) { bad.push(`${name} does not hold: ${was.slice(0, from)}«${was.slice(from, to)}»${was.slice(to)} -> ${text}`); break }
      }
    }
    expect(bad.slice(0, 6), String(bad.length)).toEqual([])
  })
})

describe('a caret where no word is', () => {
  const at = (marked: string, value: string | null) => { const p = marked.indexOf('|'); const r = restyleAt(marked.replace('|', ''), opts, p, 'color', value, null); return r.text.slice(0, r.from) + '|' + r.text.slice(r.from) }
  it('gets the colour for what is typed next', () => {
    expect(at('|', 'red')).toBe(`${red}|</span>`)
    expect(at('a | b', 'red')).toBe(`a ${red}|</span> b`)
    expect(at(`a ${red}|</span> b`, 'blue')).toBe(`a ${blue}|</span> b`)
    expect(at(`a ${red}|</span> b`, null)).toBe('a | b')
    expect(at('a | b', null)).toBe('a | b')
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
  it('say whether text means the same as HTML', () => {
    for (const x of ['AT&T, 3 > 2', 'x<sub>1</sub>', '&copy; 2024', 'a < b']) expect(readsAsHtml(x), x).toBe(true)
    for (const x of ['a<b, c>d', 'see <!-- here', '&copy 2024', '**a**', 'x &#65 y']) expect(readsAsHtml(x), x).toBe(false)
  })
  it('keep backslashes when an image becomes Markdown', () => {
    const img = (raw: string) => asMarkdown({ html: true, raw, href: /src="([^"]*)/.exec(raw)![1], alt: /alt="([^"]*)/.exec(raw)?.[1] ?? '', title: /title="([^"]*)/.exec(raw)?.[1] ?? '' })
    expect(img('<img src="img\\_c.svg">')).toBe('![](img\\\\_c.svg)')
    expect(img('<img src="C:\\Users\\me\\.a\\b.png">')).toBe('![](C:\\Users\\me\\\\.a\\b.png)')
    expect(img('<img src="a.png" title="C:\\x\\" alt="say [&quot;x&quot;]">')).toBe('![say \\["x"\\]](a.png "C:\\x\\\\")')
    for (const raw of ['<img src="img\\_c.svg">', '<img src="C:\\Users\\me\\.a\\b c.png">']) expect(parseInline(img(raw), opts)[0].href).toBe(/src="([^"]*)/.exec(raw)![1])
  })
  it('keep a style with a data address whole', () => {
    expect(withStyle('<span style="background:url(data:image/png;base64,xx);color:red">', { color: 'blue' })).toContain('url(data:image/png;base64,xx)')
  })
})
