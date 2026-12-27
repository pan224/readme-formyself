import { describe, expect, it } from 'vitest'
import { inlineText, nodesAt, normalizeLabel, parseInline, type InlineNode, type InlineOptions } from '../../src/renderer/editor/inline'

const opts: InlineOptions = { math: true, sub: true, sup: true, highlight: true, refs: new Map([[normalizeLabel('ref'), { href: 'http://r', title: '' }]]) }
const show = (text: string, nodes: InlineNode[] = parseInline(text, opts)): string =>
  nodes.map((x) => `${x.type}(${x.children.length ? show(text, x.children) + '|' : ''}${text.slice(x.openEnd, x.closeStart)})`).join(' ')

describe('inline parser', () => {
  it.each([
    ['**b** *i* ***bi***', 'strong(b) em(i) em(strong(bi)|**bi**)'],
    ['**你好。**世界', 'strong(你好。)'],
    ['中文**“引号”**中文', 'strong(“引号”)'],
    ['snake_case_name', ''],
    ['a * b * c', ''],
    ['*foo**bar*', 'em(foo**bar)'],
    ['**a *b* c**', 'strong(em(b)|a *b* c)'],
    ['~~del~~ H~2~O x^2^ ==hi==', 'del(del) sub(2) sup(2) mark(hi)'],
    ['`a` ``b`c`` `` ` ``', 'code(a) code(b`c) code(`)'],
    ['`**no**`', 'code(**no**)'],
    ['$x^2$ costs $5 and $6', 'math(x^2)'],
    ['costs $5 and $x$, $y$ too', 'math(x) math(y)'],
    ['a $5，then $x^2$ is', 'math(x^2)'],
    ['$a $b$', 'math(b)'],
    ['$5 or $6 or $7', ''],
    // Code comes first, and what is in it ends no formula.
    ['一个月 $5，密钥在 `$API_KEY` 里', 'code($API_KEY)'],
    ['$a$ 和 `$b` 和 $c$', 'math(a) code($b) math(c)'],
    ['`$$` 是一行，$$x$$ 也是', 'code($$) math(x)'],
    ['$\\text{``a``}$', 'math(\\text{``a``})'],
    ['$\\$5$', 'math(\\$5)'],
    ['electron@38.1.0 vue@3.4.21 a@b.c1 me.you@mail.example.org.', 'url(me.you@mail.example.org)'],
    ['<tt>*x*</tt> <strike>**y**</strike>', 'html(em(x)|*x*) html(strong(y)|**y**)'],
    ['\\*no\\*', 'escape(*) escape(*)'],
    ['[a](http://x "t") ![i](p.png)', 'link(a) image(i)'],
    ['[a [b](c)](d)', 'link(b)'],
    ['[**b**](x)', 'link(strong(b)|**b**)'],
    ['[ref] [x][ref] [nope]', 'link(ref) link(x)'],
    ['![a](my pic.png)', 'image(a)'],
    ['<http://a.b> http://c.d/e. www.x.y，中文', 'autolink(http://a.b) url(http://c.d/e) url(www.x.y)'],
    ['me@x.com', 'url(me@x.com)'],
    [':smile: :nope_x: 10:30:20', 'emoji(smile)'],
    ['<u>a **b**</u> <br> c', 'html(strong(b)|a **b**) htmltag()'],
    ['a[^1] b', 'footnote(1)'],
    ['&copy; &nope;', 'entity(&copy;)'],
    ['a  \nb\\\nc', 'break() break()'],
    ['x <!-- c --> y', 'comment(<!-- c -->)'],
    ['Foo::constructor::bar', ''],
    ['他说**“你好”，**然后走了', 'strong(“你好”，)'],
    ['见**《书名》**一书和*（注）*中', 'strong(《书名》) em(（注）)'],
    ['“http://a.b/c”……http://d.e…', 'url(http://a.b/c) url(http://d.e)'],
    ['**http://a.b/c**', 'strong(url(http://a.b/c)|http://a.b/c)']
  ])('%s', (text, expected) => { expect(show(text)).toBe(expected) })

  it('resolves link targets', () => {
    const [l] = parseInline('[a](<b c> \'t\')', opts)
    expect([l.href, l.title]).toEqual(['b c', 't'])
    expect(parseInline('[a](x_(1).md)', opts)[0].href).toBe('x_(1).md')
  })
  it('extracts plain text', () => {
    const t = '**b** [l](u) `c` :smile: \\* &amp;'
    expect(inlineText(t, parseInline(t, opts))).toBe('b l c 😄 * &')
  })
  it('finds nodes around a caret', () => {
    const t = 'x **a *b* c**'
    expect(nodesAt(parseInline(t, opts), 7).map((x) => x.type)).toEqual(['em', 'strong'])
    expect(nodesAt(parseInline(t, opts), 0)).toEqual([])
  })
  it('notes are those that exist', () => {
    const some = { ...opts, notes: new Set(['1']) }
    const kinds = (t: string) => parseInline(t, some).map((x) => x.type)
    expect(kinds('a[^1] and [^0-9] as in a pattern')).toEqual(['footnote'])
    expect(kinds('Really![^1]')).toEqual(['footnote'])
    expect(kinds('![^1](a.png) ![^2](b.png)')).toEqual(['image', 'image'])
    expect(kinds('[^2](b.md)')).toEqual(['link'])
  })
  it('wide spaces are part of an address', () => {
    expect(parseInline('[a](笔记\u3000一.md "t") ![b](图\u00a01.png)', opts).map((x) => [x.href, x.title])).toEqual([['笔记\u3000一.md', 't'], ['图\u00a01.png', '']])
  })
  it('stays fast on pathological input', () => {
    const t0 = performance.now()
    parseInline('*a '.repeat(3000), opts)
    parseInline('['.repeat(3000), opts)
    parseInline('`'.repeat(3000) + 'x', opts)
    parseInline('**a_b'.repeat(1500), opts)
    expect(performance.now() - t0).toBeLessThan(2000)
  })
})
