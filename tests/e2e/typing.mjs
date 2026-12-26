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
  'a formula written on one line is a block as soon as the caret has left it': async (t) => {
    await typed(t, ['$$x^2$$', '<Enter>', 'after'], '$$\nx^2\n$$\n\nafter\n')
    const md = '按[式 (1)](#eq-1) 和[式 (2)](#eq-2)。\n\n$$\na \\tag{1}\n$$\n\n中间。\n\n$$\nb \\tag{2}\n$$\n'
    await t.load(md)
    await t.caret('中间。', 3)
    await t.press('Enter')
    await t.page.waitForTimeout(450)
    await t.page.keyboard.type('$$c \\tag{2}$$')
    assert.ok((await t.text()).includes('$$c \\tag{2}$$'))
    await t.caret('按', 1)
    assert.equal(await t.text(), md.replace('#eq-2', '#eq-3').replace('式 (2)', '式 (3)').replace('b \\tag{2}', 'b \\tag{3}').replace('中间。\n', () => '中间。\n\n$$\nc \\tag{2}\n$$\n'))
    for (let i = 0; i < 4 && await t.text() !== md; i++) await t.press('Control+z')
    assert.equal(await t.text(), md)
    // Words beside it, and it is part of a paragraph.
    await typed(t, ['甲 $$x$$', '<Enter>', '乙'], '甲 $$x$$\n\n乙\n')
  },
  'a formula is cut and pasted as a whole': async (t) => {
    const md = '按[式 (1)](#eq-1) 和[式 (2)](#eq-2)。\n\n$$\na \\tag{1}\n$$\n\n中间。\n\n$$\nb \\tag{2}\n$$\n'
    const block = (i) => t.page.locator('#write .md-math-block').nth(i).click()
    await t.load(md)
    await block(0)
    await t.press('Control+x')
    assert.equal(await t.text(), '按[式 (?)](#eq-?) 和[式 (1)](#eq-1)。\n\n中间。\n\n$$\nb \\tag{1}\n$$\n')
    // Into another formula it does not go: it comes below that.
    await block(0)
    await t.press('Control+v')
    assert.equal(await t.text(), '按[式 (2)](#eq-2) 和[式 (1)](#eq-1)。\n\n中间。\n\n$$\nb \\tag{1}\n$$\n\n$$\na \\tag{2}\n$$\n')
    await t.press('Control+z', 'Control+z')
    assert.equal(await t.text(), md)
    // A part of it is text, and of several lines nothing selected means the line.
    await t.load('$$\nx + y\nz\n$$\n\n末\n')
    await block(0)
    await t.press('Control+Home', 'Shift+ArrowRight', 'Control+x')
    assert.equal(await t.text(), '$$\n + y\nz\n$$\n\n末\n')
    await t.press('Control+a', 'Control+x')
    assert.equal(await t.text(), '末\n')
    await t.press('Control+v')
    assert.equal(await t.text(), '$$\n + y\nz\n$$\n\n末\n')
  },
  'the numbers go on behind what was taken out of a list, and it can be one list again': async (t) => {
    const md = '1. 第一项\n2. 第二项\n   - 里面\n3. 第三项\n'
    await t.load(md)
    await t.caret('第一项', 3)
    await t.press('Enter')
    await t.type('插话')
    await t.press('Home', 'Backspace')
    assert.equal(await t.text(), '1. 第一项\n\n插话\n\n2. 第二项\n   - 里面\n3. 第三项\n')
    await t.press('Backspace')
    assert.equal(await t.text(), md.replace('第一项', '第一项插话'))
    await t.load(md)
    await t.caret('第一项', 3)
    await t.press('Enter', 'Backspace')
    assert.equal(await t.page.evaluate(() => [...document.querySelectorAll('#write > ol')].map((x) => x.start).join()), '1,2')
    await t.press('Backspace')
    assert.equal(await t.text(), md)
    await t.press('Control+z', 'Control+z', 'Control+z')
    assert.equal(await t.text(), md)
  },
  'everything selected can be seen, whatever the text begins and ends with': async (t) => {
    const md = '---\ntitle: 甲\n---\n\n乙\n\n| a |\n| --- |\n| 1 |\n\n$$\nx\n$$\n\n<!-- 丙 -->\n'
    const seen = () => t.page.evaluate(() => getComputedStyle(document.getElementById('write'), '::after').position === 'absolute')
    await t.load(md)
    await t.caret('乙', 1)
    assert.equal(await seen(), false)
    await t.press('Control+a')
    assert.equal(await seen(), true)
    await t.press('Control+x')
    assert.equal(await t.text(), '')
    assert.equal(await seen(), false)
    await t.press('Control+v')
    assert.equal(await t.text(), md)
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
  'no emoji in code, nor for a time': async (t) => {
    for (const [md, typed] of [['`x`', ':smil'], ['a', ' at :30']]) {
      await t.load(md)
      await t.caret(md, md === 'a' ? 1 : 2)
      await t.type(typed)
      await t.page.waitForTimeout(60)
      assert.equal(await t.page.locator('.md-suggest:not([hidden])').count(), 0, typed)
    }
    await t.load('')
    await t.type(':100')
    await t.page.waitForSelector('.md-suggest:not([hidden])')
    await t.press('Escape')
  },
  'paragraphs dragged into a cell stay in it': async (t) => {
    const md = 'p1\n\np2\n\n| a   | b   |\n| --- | --- |\n| c   | d   |\n'
    await t.load(md)
    await t.page.evaluate(() => { const { view } = window.__app.editor; const T = view.state.selection.constructor; view.dispatch(view.state.tr.setSelection(T.create(view.state.doc, 1, 7))) })
    const at = (needle) => t.page.evaluate((s) => { const { view } = window.__app.editor; let p; view.state.doc.descendants((x, q) => { if (x.isTextblock && x.textContent === s) p = q + 1 }); const c = view.coordsAtPos(p); return [c.left + 2, (c.top + c.bottom) / 2] }, needle)
    const [from, to] = [await at('p1'), await at('c')]
    await t.page.waitForTimeout(80)
    await t.page.mouse.move(...from)
    await t.page.mouse.down()
    await t.page.mouse.move(from[0] + 6, from[1] + 2)
    await t.page.waitForTimeout(40)
    await t.page.mouse.move(...to, { steps: 4 })
    await t.page.waitForTimeout(40)
    await t.page.mouse.up()
    await t.page.waitForTimeout(150)
    assert.match(await t.text(), /\n\| a +\| b +\|\n\|[- |]+\n\| c?p1<br\/>p2c? +\| d +\|\n$/)
    await t.press('Control+z')
    assert.equal(await t.text(), md)
  },
  'a whole document pasted behind text keeps its front matter as code': async (t) => {
    await t.load('---\ntitle: x\n---\n\nbody\n')
    await t.press('Control+a', 'Control+a', 'Control+c')
    await t.load('one\n')
    await t.press('Control+End', 'Control+v')
    await t.page.waitForTimeout(100)
    assert.equal(await t.text(), 'one\n\n```yaml\ntitle: x\n```\n\nbody\n')
    await t.load('')
    await t.press('Control+v')
    await t.page.waitForTimeout(100)
    assert.match(await t.text(), /^---\ntitle: x\n---\n\nbody\n/)
  },
  'a chapter goes to another place as a whole': async (t) => {
    const md = '# 题\n\n## 甲章\n\n甲的内容。\n\n## 乙章\n\n乙的内容。\n\n## 丙章\n\n丙的内容。\n'
    const moved = '# 题\n\n## 乙章\n\n乙的内容。\n\n## 甲章\n\n甲的内容。\n\n## 丙章\n\n丙的内容。\n'
    const select = (from, to, end) => t.page.evaluate(([from, to, end]) => {
      const { view } = window.__app.editor
      const at = {}
      view.state.doc.descendants((x, pos) => { if (x.isTextblock) at[x.textContent] = [pos + 1, pos + 1 + x.content.size] })
      view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.create(view.state.doc, at[from][0], at[to][end])))
      view.focus()
    }, [from, to, end])
    // Down to the beginning of the next heading, and down to the end of the chapter.
    for (const [to, end] of [['丙章', 0], ['乙的内容。', 1]]) {
      await t.load(md)
      await select('乙章', to, end)
      await t.press('Control+x')
      assert.equal((await t.text()).replace(/\n{3,}/g, '\n\n'), '# 题\n\n## 甲章\n\n甲的内容。\n\n## 丙章\n\n丙的内容。\n')
      await t.caret('甲章', 0)
      await t.press('Control+v')
      await t.page.waitForTimeout(100)
      assert.equal((await t.text()).replace(/\n{3,}/g, '\n\n'), moved)
    }
    await t.load(md)
    await select('乙章', '乙的内容。', 1)
    await t.press('Delete')
    await t.type('新的')
    assert.equal(await t.text(), '# 题\n\n## 甲章\n\n甲的内容。\n\n新的\n\n## 丙章\n\n丙的内容。\n')
  },
  'Enter in an empty line leads out of a footnote': async (t) => {
    await t.load('正文[^1]\n\n[^1]: 脚注\n')
    await t.press('Control+End', 'Enter')
    await t.type('第二段')
    await t.press('Enter', 'Enter')
    await t.type('## 下一章')
    assert.equal(await t.text(), '正文[^1]\n\n[^1]: 脚注\n\n    第二段\n\n## 下一章\n')
  },
  'cells beyond the last column are still there after a change': async (t) => {
    await t.load('| a | b |\n| --- | --- |\n| 1 | x|y | z |\n')
    await t.caret('1', 1)
    await t.type('0')
    assert.match(await t.text(), /\| 10 +\| x \\\| y \\\| z \|/)
  },
  'code is copied as HTML of code, and source mode says what it cannot do': async (t) => {
    await t.load('```c\n#define A 1\n* x < y\n```\n')
    await t.page.locator('.md-fences .cm-content').click()
    await t.press('Control+a')
    await t.cmd('copyHtml')
    await t.page.waitForTimeout(200)
    assert.match((await t.page.evaluate(() => window.cinnabar.readClipboardText())).replace(/<\/?span[^>]*>/g, ''), /^<pre[^>]*><code[^>]*>#define A 1\n\* x &lt; y<\/code><\/pre>/)
    await t.page.evaluate(() => window.cinnabar.setSettings({ toolboxShown: true, toolboxOpen: true }))
    await t.page.waitForFunction(() => document.querySelector('#toolbox [data-id=mathBlock]')?.disabled)
    await t.page.evaluate(() => window.cinnabar.setSettings({ toolboxShown: false }))
    await t.cmd('sourceMode')
    await t.cmd('taskList')
    assert.equal(await t.page.locator('.md-toast').innerText(), '源代码模式里用不了这个，先回到页面 (Ctrl+/)')
    await t.cmd('sourceMode')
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
