import { assert, suite } from './harness.mjs'

const typed = async (t, keys, expected) => {
  await t.load('')
  for (const k of keys) {
    if (k.startsWith('<')) await t.press(k.slice(1, -1))
    else await t.type(k)
  }
  assert.equal(await t.text(), expected)
}

await suite('typing', {}, {
  'headings, lists, quotes': async (t) => {
    await typed(t, ['# Title', '<Enter>', 'text'], '# Title\n\ntext\n')
    await typed(t, ['### Three'], '### Three\n')
    await typed(t, ['- a', '<Enter>', 'b', '<Enter>', '<Tab>', 'c', '<Enter>', '<Enter>', '<Enter>', 'out'], '- a\n- b\n  - c\n\nout\n')
    await typed(t, ['1. a', '<Enter>', 'b'], '1. a\n2. b\n')
    await typed(t, ['* star'], '* star\n')
    await typed(t, ['> q', '<Enter>', 'r', '<Enter>', '<Enter>', 'out'], '> q\n>\n> r\n\nout\n')
    await typed(t, ['> [!TIP]', '<Enter>', 'hi'], '> [!TIP]\n> hi\n')
    await typed(t, ['- [ ] todo', '<Enter>', 'next'], '- [ ] todo\n- [ ] next\n')
  },
  'fences, math, rules, toc, table, front matter': async (t) => {
    await typed(t, ['```js', '<Enter>', 'let a = 1', '<Enter>', 'b', '<ArrowDown>', 'after'], '```js\nlet a = 1\nb\n```\n\nafter\n')
    await typed(t, ['$$', '<Enter>', 'x^2', '<Escape>', 'after'], '$$\nx^2\n$$\n\nafter\n')
    await typed(t, ['a', '<Enter>', '---', '<Enter>', 'b'], 'a\n\n---\n\nb\n')
    await typed(t, ['[toc]', '<Enter>', '# H'], '[toc]\n\n# H\n')
    await typed(t, ['| a | b |', '<Enter>', '1', '<Tab>', '2', '<Tab>', '3', '<Enter>', 'end'], '| a   | b   |\n| --- | --- |\n| 1   | 2   |\n| 3   |     |\n\nend\n')
    await typed(t, ['---', '<Enter>', 'title: x', '<ArrowDown>', 'body'], '---\ntitle: x\n---\n\nbody\n')
  },
  'soft break and blank paragraphs': async (t) => {
    await typed(t, ['a', '<Shift+Enter>', 'b'], 'a\nb\n')
    await typed(t, ['a', '<Enter>', '<Enter>', 'b'], 'a\n\n\n\nb\n')
  },
  'auto pairing': async (t) => {
    await typed(t, ['x (a) "b" [c]'], 'x (a) "b" [c]\n')
    await typed(t, ['x ('], 'x ()\n')
    await typed(t, ['x (', '<Backspace>'], 'x \n')
    await typed(t, ['x **bold** y'], 'x **bold** y\n')
    await typed(t, ['x `code` y'], 'x `code` y\n')
    await typed(t, ["don't"], "don't\n")
    await t.load('word')
    await t.press('Control+a')
    await t.type('*')
    assert.equal(await t.text(), '*word*')
  },
  'enter splits styled text cleanly': async (t) => {
    await t.load('a **bold** b')
    await t.caret('bold', 2)
    await t.press('Enter')
    assert.equal(await t.text(), 'a **bo**\n\n**ld** b')
    await t.load('**bold**')
    await t.caret('bold', 4)
    await t.press('Enter')
    await t.type('x')
    assert.equal(await t.text(), '**bold**\n\nx')
  },
  'backspace at block starts': async (t) => {
    await t.load('# head')
    await t.caret('head')
    await t.press('Backspace')
    assert.equal(await t.text(), 'head')
    await t.load('- a\n- b')
    await t.caret('b')
    await t.press('Backspace', 'Backspace')
    assert.equal(await t.text(), '- ab')
    await t.load('```\ncode\n```\n\nx')
    await t.caret('x')
    await t.press('Backspace')
    await t.type('Z')
    assert.equal(await t.text(), '```\ncodeZ\n```\n\nx')
  },
  'undo and redo': async (t) => {
    await typed(t, ['hello', '<Control+z>'], '')
    await t.press('Control+y')
    assert.equal(await t.text(), 'hello\n')
    await t.load('```\nab\n```')
    await t.caret('ab', 2)
    await t.type('cd')
    await t.press('Control+z')
    assert.equal(await t.text(), '```\nab\n```')
  },
  'markers show only around the caret': async (t) => {
    await t.load('one **two** three *four*')
    const visible = () => t.page.evaluate(() => [...document.querySelectorAll('#write .md-meta')].map((e) => e.textContent).join('|'))
    await t.caret('one')
    assert.equal(await visible(), '')
    await t.caret('two', 1)
    assert.equal(await visible(), '**|**')
    await t.caret('four', 1)
    assert.equal(await visible(), '*|*')
  },
  'mouse selection reveals after release': async (t) => {
    await t.load('plain\n\nsome **bold** text')
    const box = await t.page.locator('#write strong').boundingBox()
    await t.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await t.page.waitForTimeout(80)
    assert.equal(await t.page.locator('#write .md-meta').count(), 2)
  },
  'IME composition': async (t) => {
    await t.load('**a** z')
    await t.caret('z')
    const cdp = await t.page.context().newCDPSession(t.page)
    for (const s of ['n', 'ni', 'nih', 'nihao']) await cdp.send('Input.imeSetComposition', { text: s, selectionStart: s.length, selectionEnd: s.length })
    await cdp.send('Input.insertText', { text: '你好' })
    await t.page.waitForTimeout(100)
    await t.type('!')
    assert.equal(await t.text(), '**a** 你好!z')
  },
  'emoji suggestions': async (t) => {
    await t.load('')
    await t.type('hi :smil')
    await t.page.waitForSelector('.md-suggest:not([hidden])')
    await t.press('Enter')
    assert.match(await t.text(), /^hi :smil\w+: ?\n$/)
  },
  'checkbox click': async (t) => {
    await t.load('- [ ] a\n- [x] b')
    await t.page.locator('.md-task-list-item input').first().click()
    assert.equal(await t.text(), '- [x] a\n- [x] b')
  },
  'code block keeps focus while changing language': async (t) => {
    await t.load('```\nx = 1\n```')
    await t.caret('x = 1')
    await t.page.locator('.md-lang-input').fill('python')
    await t.press('Enter')
    await t.type('y')
    assert.equal(await t.text(), '```python\nyx = 1\n```')
  },
  'clicking below the text': async (t) => {
    await t.load('```\nx\n```')
    await t.page.mouse.click(400, 500)
    await t.type('tail')
    assert.equal(await t.text(), '```\nx\n```\n\ntail')
  }
})
