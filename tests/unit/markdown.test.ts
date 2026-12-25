import { describe, expect, it } from 'vitest'
import { linkDefs, parseMarkdown } from '../../src/renderer/editor/parse'
import { Serializer, serializeMarkdown } from '../../src/renderer/editor/serialize'
import { emptyOrigin } from '../../src/renderer/editor/origin'
import { n, schema } from '../../src/renderer/editor/schema'
import { offsetInBlock, posInBlock } from '../../src/renderer/editor/source-map'
import type { Node as PMNode } from 'prosemirror-model'

const SAMPLE = `---
title: Demo
tags: [a, b]
---

# Heading *one*
Directly after heading.

Setext
======

　　全角缩进的段落，**加粗。**后面
soft break  
hard break\\
end

* star item
* second
    * nested four
    * nested

1. one
2. two

   para in item

- [ ] todo
- [x] done
  - [ ] child

> quote
> > nested
> - list in quote

> [!WARNING]
> Careful.

\`\`\`js {1,2}
const a = \`x\`
\`\`\`

~~~
tilde
~~~

$$
\\frac{a}{b}
$$

| a | b |
|---|:-:|
| 1 \\| x | \`c\` |


Two blank lines above.



Three blank lines above.

<div align="center">
  <b>hi</b>
</div>

<img src="a.png" style="zoom:50%;" />

[ref]: https://example.com "Title"
[ref2]: <b c>

[^1]: A note.

    Second paragraph.

[TOC]

***
Last line
`

const reparse = (doc: PMNode) => parseMarkdown(new Serializer().blocks(doc) + '\n').doc

describe('round trip', () => {
  it('writes an unedited document back byte for byte', () => {
    for (const text of [SAMPLE, '', '\n', '\n\nx', 'a\n\n\n\n\n\nb', '# only', '---\na: 1\n---\n', '- a\n\n\n- b\n\n\ntext\n\n', '    code\n\ntext']) {
      const { doc, origin } = parseMarkdown(text)
      expect(serializeMarkdown(doc, origin).text || text).toBe(text)
      expect(() => doc.check()).not.toThrow()
    }
  })

  it('only changes the block that was edited', () => {
    const { doc, origin } = parseMarkdown(SAMPLE)
    const kids: PMNode[] = []
    doc.forEach((c) => { kids.push(c.type === n.heading && c.textContent.startsWith('Heading') ? n.heading.create(c.attrs, schema.text('Changed')) : c) })
    const { text } = serializeMarkdown(schema.node('doc', null, kids), origin)
    expect(text).toBe(SAMPLE.replace('# Heading *one*', '# Changed'))
    const kids2 = kids.map((c) => c.textContent.startsWith('Directly') ? n.paragraph.create(null, schema.text('Edited.')) : c)
    expect(serializeMarkdown(schema.node('doc', null, kids2), origin).text)
      .toBe(SAMPLE.replace('# Heading *one*', '# Changed').replace('Directly after heading.', 'Edited.'))
  })

  it('is stable when every block is re-serialized', () => {
    const { doc } = parseMarkdown(SAMPLE)
    const once = reparse(doc)
    expect(once.toJSON()).toEqual(doc.toJSON())
  })

  it('keeps paragraphs apart when typing goes on after a save', () => {
    const { doc, origin } = parseMarkdown('one\n')
    const p = (s: string) => n.paragraph.create(null, s ? schema.text(s) : null)
    const saved = serializeMarkdown(schema.node('doc', null, [doc.child(0), p('')]), origin)
    expect(saved.text).toBe('one\n')
    expect(serializeMarkdown(schema.node('doc', null, [doc.child(0), p('two')]), saved.origin).text).toBe('one\n\ntwo\n')
  })

  it('escapes paragraph openings that would swallow the rest of the file', () => {
    const p = (s: string) => n.paragraph.create(null, schema.text(s))
    for (const s of ['````x', '```', '$$ open', '~~~~', 'a\n````', 'a\n$$b']) {
      const doc = schema.node('doc', null, [p(s), p('rest'), p('b $$')])
      expect(parseMarkdown(new Serializer().blocks(doc)).doc.children.map((c) => c.type.name), s).toEqual(['paragraph', 'paragraph', 'paragraph'])
    }
  })

  it('keeps tight lists tight', () => {
    for (const md of [
      '1. step\n   ```sh\n   run\n   ```\n2. next', '- a\n  ```\n  x\n  ```\n  after', '- a\n  - b\n  - c\n- d', '- a\n  > q\n- b',
      '- a\n  | h   |\n  | --- |\n  | 1   |\n- b', '- a\n  $$\n  x\n  $$\n- b', '- # h\n  text\n- b', '- [ ] # h\n- [x] b', '- [ ]\n  ```\n  x\n  ```\n- [x] b', '- - a\n  - b'
    ]) expect(new Serializer().blocks(parseMarkdown(md).doc)).toBe(md)
  })

  it('keeps separators and drops deleted blocks', () => {
    const { doc, origin } = parseMarkdown('a\n\nb\n\nc\n')
    const out = serializeMarkdown(schema.node('doc', null, [doc.child(0), doc.child(2)]), origin).text
    expect(out).toBe('a\n\nc\n')
  })
})

describe('parsing', () => {
  const first = (s: string) => parseMarkdown(s).doc.child(0)
  it('reads block types', () => {
    const types: string[] = []
    parseMarkdown(SAMPLE).doc.forEach((c) => { types.push(c.type.name) })
    expect(types).toEqual(['front_matter', 'heading', 'paragraph', 'heading', 'paragraph', 'bullet_list', 'ordered_list', 'bullet_list',
      'blockquote', 'blockquote', 'fence', 'fence', 'math_block', 'table', 'paragraph', 'paragraph', 'paragraph', 'aligned', 'paragraph',
      'link_def', 'link_def', 'footnote_def', 'toc', 'hr', 'paragraph'])
  })
  it('handles tasks, alerts and tables', () => {
    expect(first('- [x] a').child(0).attrs.checked).toBe(true)
    expect(first('> [!tip]\n> x').attrs.alert).toBe('tip')
    expect(first('> [!tip]\n> x').textContent).toBe('x')
    const t = first('|a|b|\n|:-|-:|\n|x\\|y|2|')
    expect(t.child(0).child(1).attrs.align).toBe('right')
    expect(t.child(1).child(0).textContent).toBe('x|y')
  })
  it('keeps list tightness', () => {
    expect(first('- a\n- b').attrs.tight).toBe(true)
    expect(first('- a\n\n- b').attrs.tight).toBe(false)
  })
  it('keeps full-width indentation', () => {
    expect(first('　　中文').textContent).toBe('　　中文')
  })
  it('reads math forms', () => {
    expect(first('$$ x^2 $$').type).toBe(n.math_block)
    expect(first('$$\na\n\nb\n$$').textContent).toBe('a\n\nb')
    expect(first('$$x').type).toBe(n.paragraph)
  })
})

describe('serializing edited blocks', () => {
  const p = (s: string) => n.paragraph.create(null, s ? schema.text(s) : null)
  const ser = (...nodes: PMNode[]) => serializeMarkdown(schema.node('doc', null, nodes), emptyOrigin()).text
  it('escapes paragraph text that looks like another block', () => {
    for (const s of ['# not heading', '- not list', '1. not list', '> not quote', 'a\n---', '```js', '***', '+ x', 'a\n===']) {
      const back = parseMarkdown(ser(p(s))).doc
      expect(back.childCount, s).toBe(1)
      expect(back.child(0).type, s).toBe(n.paragraph)
    }
    expect(ser(p('**bold** and *it*'))).toBe('**bold** and *it*\n')
    expect(ser(p('#tag -x 3.14'))).toBe('#tag -x 3.14\n')
  })
  it('separates adjacent lists', () => {
    const li = (s: string) => n.bullet_list.create(null, n.list_item.create(null, p(s)))
    expect(parseMarkdown(ser(li('a'), li('b'))).doc.childCount).toBe(2)
  })
  it('keeps two lists apart when only one of them is written anew', () => {
    const { doc, origin } = parseMarkdown('- a\n- b\n\n* c\n* d\n')
    const edited = n.bullet_list.create(doc.child(0).attrs, [n.list_item.create(null, p('new')), doc.child(0).child(1)])
    for (const blocks of [[edited, doc.child(1)], [doc.child(0), n.bullet_list.create(doc.child(1).attrs, [n.list_item.create(null, p('new'))])]]) {
      expect(parseMarkdown(serializeMarkdown(schema.node('doc', null, blocks), origin).text).doc.childCount).toBe(2)
    }
  })
  it('writes items so that they are read as such', () => {
    const list = (type: 'bullet_list' | 'ordered_list', ...items: PMNode[][]) => n[type].create(null, items.map((x) => n.list_item.create(null, x)))
    for (const words of ['--', '**', '- -', '* *', '-- ', '-', '---', '- - text', '+']) for (const type of ['bullet_list', 'ordered_list'] as const) {
      const { doc } = parseMarkdown(ser(list(type, [p('a')], [p(words)], [p('b')])))
      expect(doc.childCount, words).toBe(1)
      expect(doc.child(0).childCount, words).toBe(3)
      expect(doc.child(0).child(1).textContent.replace(/\\/g, '').trim(), words).toBe(words.trim())
    }
    // Nothing but blanks is nothing.
    const { doc } = parseMarkdown(ser(list('bullet_list', [p('a')], [p('  ')], [p('b')]), p(' '), p('end')))
    expect(doc.child(0).childCount).toBe(3)
    expect(doc.lastChild!.textContent).toBe('end')
  })
  it('keeps signs before a bar in cells', () => {
    const cell = (s: string) => n.table_cell.create(null, n.cell_text.create(null, schema.text(s)))
    const head = (s: string) => n.table_header.create(null, n.cell_text.create(null, schema.text(s)))
    for (const s of ['a|b', 'a\\|b', 'a\\\\|b', '`x|y`', '\\|']) {
      const back = parseMarkdown(ser(n.table.create(null, [n.table_row.create(null, [head('h')]), n.table_row.create(null, [cell(s)])]))).doc
      expect(back.child(0).child(1).textContent, s).toBe(s)
    }
  })
  it('grows fences around nested fences', () => {
    const f = n.fence.create({ lang: 'md' }, schema.text('```\nx\n```'))
    expect(parseMarkdown(ser(f)).doc.child(0).textContent).toBe('```\nx\n```')
  })
  it('aligns tables with wide characters', () => {
    const t = parseMarkdown('|名称|b|\n|-|-|\n|x|y|').doc.child(0)
    expect(new Serializer().block(t)).toBe('| 名称 | b   |\n| ---- | --- |\n| x    | y   |')
  })
})

describe('very deep nesting', () => {
  it.each([['- '], ['* '], ['> '], ['1. ']])('drops nothing behind 120 times %j', (sign) => {
    const text = `before\n\n${sign.repeat(120)}cut here\n\nthe text below\n\n# and more\n`
    const { doc, origin } = parseMarkdown(text)
    expect(doc.textContent).toContain('cut here')
    expect(doc.lastChild!.textContent).toBe('and more')
    expect(serializeMarkdown(doc, origin).text).toBe(text)
    // Written anew it still has all its words.
    expect(parseMarkdown(serializeMarkdown(doc, emptyOrigin()).text).doc.textContent).toMatch(/cut here.*the text below.*and more/)
  })
})

describe('blocks whose surroundings changed', () => {
  /** Builds the edited document from the parsed blocks, saves it, and lists the block types read back. */
  const after = (text: string, edit: (blocks: PMNode[]) => PMNode[]) => {
    const { doc, origin } = parseMarkdown(text)
    const next = doc.type.create(null, edit([...doc.children]))
    const out = serializeMarkdown(next, origin).text
    return { out, types: parseMarkdown(out).doc.children.map((x) => x.type.name) }
  }
  const parse = (text: string) => parseMarkdown(text).doc.child(0)

  it('does not let a picture take in the quote right below it', () => {
    expect(after('[r]: x\n<img src="a.png" width="50%">\n> b\n', (b) => b.slice(1))).toEqual({ out: '<img src="a.png" width="50%">\n\n> b\n', types: ['paragraph', 'blockquote'] })
  })
  it('does not turn a rule into front matter when it comes first', () => {
    expect(after('intro\n\n---\n\nbody\n\n---\n\nend\n', (b) => b.slice(1))).toEqual({ out: '***\n\nbody\n\n---\n\nend\n', types: ['hr', 'paragraph', 'hr', 'paragraph'] })
  })
  it('closes what was open at the end before something follows it', () => {
    expect(after('```js\ncode', (b) => [...b, parse('next')]).types).toEqual(['fence', 'paragraph'])
    expect(after('<!-- note', (b) => [...b, parse('next')]).types).toEqual(['html_block', 'paragraph'])
    expect(after('a\n\n$$\nx', (b) => [...b, parse('$$\ny\n$$')]).types.at(-1)).toBe('math_block')
  })
  it('keeps code and lists out of the list above', () => {
    expect(after('intro\n\n    code\n', (b) => [parse('- item'), b[1]]).types).toEqual(['bullet_list', 'fence'])
    expect(after('1. a\n2. b\n\npara\n\n1. c\n2. d\n', (b) => [b[0], b[2]]).types).toEqual(['ordered_list', 'ordered_list'])
  })
  it('does not reformat a list because the one above it was edited', () => {
    expect(after('- a\n\n*   b\n*   c\n', (b) => [parse('- z'), b[1]]).out).toBe('- z\n\n*   b\n*   c\n')
  })
  it('adds the blank line that an edit made necessary', () => {
    expect(after('para\n- a\n- b\n', (b) => [b[0], parse('-\n- b')]).types).toEqual(['paragraph', 'bullet_list'])
    expect(after('<!-- c -->\n# Title\n', (b) => [parse('<div>x</div>'), b[1]]).types).toEqual(['html_block', 'heading'])
  })
  it('reads empty front matter as such', () => {
    expect(parseMarkdown('---\n---\n\na\n\n---\n').doc.children.map((x) => x.type.name)).toEqual(['front_matter', 'paragraph', 'hr'])
  })
})

describe('pictures and aligned text', () => {
  const change = (text: string, from: string, to: string) => {
    const { doc, origin } = parseMarkdown(text)
    const kids = doc.children.map((c) => (c.textContent === from ? c.type.create(c.attrs, schema.text(to)) : c))
    return serializeMarkdown(doc.type.create(null, kids), origin).text
  }
  const IMG = '<img src="a.svg" alt="s" width="50%" />'
  it('a resized picture does not make HTML of what is below it', () => {
    expect(change('## Shot\n![s](a.svg)\n## Next\ntext\n', '![s](a.svg)', IMG)).toBe(`## Shot\n${IMG}\n\n## Next\ntext\n`)
    const caption = change('![s](a.svg)\n**caption**\n', '![s](a.svg)\n**caption**', `${IMG}\n**caption**`)
    expect(caption).toBe(`${IMG}\\\n**caption**\n`)
    expect(parseMarkdown(caption).doc.child(0).type).toBe(n.paragraph)
    const { doc } = parseMarkdown('- ' + IMG.replace('s"', 'File > Open"') + '\n\n  ```js\n  x\n  ```\n')
    expect(doc.child(0).child(0).children.map((c) => c.type.name)).toEqual(['paragraph', 'fence'])
    const tight = doc.child(0).type.create({ ...doc.child(0).attrs, tight: true }, doc.child(0).children)
    expect(parseMarkdown(new Serializer().block(tight)).doc.child(0).child(0).children.map((c) => c.type.name)).toEqual(['paragraph', 'fence'])
  })
  it('end tags in the wrong order repeat nothing', () => {
    const { doc } = parseMarkdown('<div align="center">\n\n<center>\n\ninside\n\n</div>\n\nafter\n\n</center>\n\nend\n')
    expect(doc.textContent.match(/after/g)).toHaveLength(1)
    expect(doc.child(0).type).toBe(n.aligned)
    expect(doc.child(0).children.map((c) => c.type.name)).toEqual(['html_block', 'paragraph'])
  })
  it('the source position is not looked for inside a tag', () => {
    for (const [text, at] of [['<div align="center">a</div>', 20], ['<div align="center">\n\n# align\n\n</div>', 24], ['<center>center</center>', 8]] as const) {
      const block = parseMarkdown(text).doc.child(0)
      expect(offsetInBlock(block, text, 2), text).toBe(at)
      expect(posInBlock(block, text, at + 1), text).toBe(3)
    }
  })
  it('a task stands beside what is aligned in it', () => {
    const text = '- [ ]\n  <div align="center">b</div>\n'
    const item = parseMarkdown(text).doc.child(0).child(0)
    expect(item.children.map((c) => c.type.name)).toEqual(['aligned'])
    expect(new Serializer().block(parseMarkdown(text).doc.child(0)) + '\n').toBe(text)
  })
  it('definitions of links are read as other programs do', () => {
    const texts = (md: string) => { const out: string[] = []; parseMarkdown(md).doc.descendants((x) => { if (x.type === n.link_def) out.push(x.textContent) }); return out }
    for (const [md, want] of [
      ['[a]: /x "t"\n[b]: /y\n', ['[a]: /x "t"', '[b]: /y']],
      ['[a]: /x\n  "a title below"\ntext\n', ['[a]: /x\n"a title below"']],
      ['[long\nlabel]:\n   <my file.md>\n', ['[long\nlabel]:\n<my file.md>']],
      ['> [a]: /x\n>   (t)\n', ['[a]: /x\n(t)']],
      ['- text\n\n  [a]: /x\n', ['[a]: /x']],
      ['[^1]: [a]: /x\n', ['[a]: /x']],
      ['[^1]: a note\n', []], ['[a]: <b>(c)\n', []], ['[a]: /x more\n', []], ['text\n[a]: /x\n', []]
    ] as const) {
      expect(texts(md), md).toEqual(want)
      const { doc, origin } = parseMarkdown(md)
      expect(serializeMarkdown(doc, origin).text).toBe(md)
      expect(texts(serializeMarkdown(doc, emptyOrigin()).text), md).toEqual(want)
    }
    expect(linkDefs('[Ein  Wort]: /b\\*r&auml; "say \\"hi\\""')).toEqual([['EIN WORT', { href: '/b*rä', title: 'say "hi"' }]])
    expect(linkDefs('no definition')).toEqual([])
  })
  it('a paragraph that begins like HTML without an end does not take in the rest', () => {
    const write = (...texts: string[]) => serializeMarkdown(schema.node('doc', null, texts.map((t) => n.paragraph.create(null, schema.text(t)))), emptyOrigin()).text
    for (const open of ['<!-- note', '<pre> is a tag', '<script', '<?php', '<!DOCTYPE']) {
      expect(write(open, 'a > b', 'end')).toBe(`\\${open}\n\na > b\n\nend\n`)
      expect(parseMarkdown(write(open, 'end')).doc.children.map((c) => c.type.name), open).toEqual(['paragraph', 'paragraph'])
    }
    // Somebody writes a comment over several paragraphs.
    expect(write('<!-- one', 'two -->', 'end')).toBe('<!-- one\n\ntwo -->\n\nend\n')
    // A note in front would make HTML of its line. What is for a program has a line of its own.
    expect(write('<!-- all --> **text**', 'end')).toBe('**text**<!-- all -->\n\nend\n')
    expect(write('<!-- a --><!-- b\nc -->text\\')).toBe('text\\ <!-- a --><!-- b\nc -->\n')
    expect(write('<!-- more -->- text')).toBe('<!-- more -->\n\\- text\n')
  })
  it('a note stays in one piece, whatever stands in it', () => {
    for (const [note, want] of [['一\n\n二\n \n三', '一\n二\n三'], ['一\n- 二\n# 三\n1. 四\n> 五\n```\n| 六\n---', null]] as [string, string | null][]) {
      const text = `前<!-- ${note} -->后`
      for (const doc of [schema.node('doc', null, [n.paragraph.create(null, schema.text(text))]), schema.node('doc', null, [n.bullet_list.create(null, n.list_item.create(null, n.paragraph.create(null, schema.text(text))))])]) {
        const again = parseMarkdown(serializeMarkdown(doc, emptyOrigin()).text).doc
        expect([again.childCount, again.textContent]).toEqual([1, `前<!-- ${want ?? note} -->后`])
      }
    }
  })
  it('cells beyond the last column stay, in the last one', () => {
    const { doc } = parseMarkdown('> | a | b |\n> | --- | --- |\n> | 1 | 2 | 3 \\| 4 | 5 |\n> | 1 | 2 | |\n> | `x|y` | z\n')
    const rows = doc.child(0).child(0).children.map((r) => r.children.map((c) => c.textContent))
    expect(rows).toEqual([['a', 'b'], ['1', '2 | 3 | 4 | 5'], ['1', '2'], ['`x', 'y` | z']])
    expect(serializeMarkdown(doc, emptyOrigin()).text).toContain('| 1   | 2 \\| 3 \\| 4 \\| 5 |')
  })
  it('text right below a definition stays text when the definition goes', () => {
    for (const [md, want] of [['[r]: x\n+\n\nend\n', '\\+\n\nend\n'], ['[r]: x\n    indented\n\nend\n', 'indented\n\nend\n'], ['[r]: x\n\n    code\n\nend\n', '    code\n\nend\n']]) {
      const { doc, origin } = parseMarkdown(md)
      expect(serializeMarkdown(doc.copy(doc.content.cut(doc.child(0).nodeSize)), origin).text).toBe(want)
    }
  })
  it('a list that comes to stand below another one, with only blank paragraphs between, stays one of its own', () => {
    for (const [below, want] of [['- b', '* b'], ['  more', 'more'], ['    code', '```\ncode\n```']]) {
      const { doc, origin } = parseMarkdown(`- a\n\ntext\n\n\n\n${below}\n`)
      const kids = doc.children.filter((c) => c.textContent !== 'text')
      expect(kids.length, 'a blank paragraph stands between').toBe(3)
      const { text } = serializeMarkdown(schema.node('doc', null, kids), origin)
      expect(text.trimEnd().endsWith('\n' + want), text).toBe(true)
      expect(parseMarkdown(text).doc.children.filter((c) => c.content.size).map((c) => c.type.name)).toEqual(kids.filter((c) => c.content.size).map((c) => c.type.name))
    }
  })
  it('nested lists are no rule, notes within notes have an end, and a heading behind a box is followed by a list', () => {
    const item = (...kids: ReturnType<typeof n.paragraph.create>[]) => n.list_item.create(null, kids)
    const p = (t = '') => n.paragraph.create(null, t ? schema.text(t) : null)
    const back = (doc: ReturnType<typeof n.paragraph.create>) => { const text = serializeMarkdown(doc, emptyOrigin()).text; return [text, parseMarkdown(text).doc] as const }
    const bullets = (...items: ReturnType<typeof n.paragraph.create>[]) => n.bullet_list.create({ tight: true }, items)
    const [text, read] = back(schema.node('doc', null, [bullets(item(bullets(item(bullets(item(p()), item(p('b')))))))]))
    expect(read.child(0).type.name, text).toBe('bullet_list')
    expect(read.child(0).textContent).toBe('b')
    const [, task] = back(schema.node('doc', null, [bullets(n.list_item.create({ checked: true }, [n.heading.create({ level: 3 }, schema.text('t')), n.ordered_list.create({ start: 0, tight: true }, [item(p('item'))])]))]))
    expect(task.child(0).child(0).children.map((c) => c.type.name)).toEqual(['heading', 'ordered_list'])
    const deep = '[^a]: '.repeat(100) + 'x\n\nrest\n\nmore\n'
    expect(parseMarkdown(deep).doc.textContent).toMatch(/rest\s*more$/)
  })
  it('a definition that was changed does not take the text below for its title', () => {
    const { doc, origin } = parseMarkdown('[a]: /x\n"quoted" text\n\nend\n')
    const changed = doc.type.create(null, [n.link_def.create(null, schema.text('[a]: /y')), n.paragraph.create(null, schema.text('"quoted"')), doc.child(2)])
    expect(serializeMarkdown(changed, origin).text).toBe('[a]: /y\n\n"quoted"\n\nend\n')
  })
})
