/** Single strokes: deleting beside hidden signs, input methods over a selection, Enter, pasting, and formatting many lines at once. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const block = (t) => t.page.evaluate(() => { const { $from } = window.__app.editor.view.state.selection; return { text: $from.parent.textContent, at: $from.parentOffset } })
const settle = (t) => t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))))
let cdp
/** Types with an input method, as Windows does: letters first, then the word they stand for. */
const compose = async (t, word, ...letters) => {
  cdp ??= await t.page.context().newCDPSession(t.page)
  for (const s of letters) { await cdp.send('Input.imeSetComposition', { text: s, selectionStart: s.length, selectionEnd: s.length }); await t.page.waitForTimeout(15) }
  await cdp.send('Input.insertText', { text: word })
  await t.page.waitForTimeout(80)
}
const paste = (t, data) => t.page.evaluate((all) => {
  const dt = new DataTransfer()
  for (const [k, v] of Object.entries(all)) dt.setData(k, v)
  window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, data)
/** Selects from the first place of `a` to the end of `b`. */
const select = (t, a, b) => t.page.evaluate(([x, y]) => {
  const { view } = window.__app.editor
  const find = (s, end) => { let at = -1; view.state.doc.descendants((n, p) => { if (at < 0 && n.isTextblock) { const i = n.textContent.indexOf(s); if (i >= 0) at = p + 1 + i + (end ? s.length : 0) } }); return at }
  let T = view.state.selection.constructor
  while (Object.getPrototypeOf(T).atStart) T = Object.getPrototypeOf(T)
  const { doc } = view.state
  view.focus()
  view.dispatch(view.state.tr.setSelection(T.near(doc.resolve(find(x))).constructor.between(doc.resolve(find(x)), doc.resolve(find(y, true)))))
}, [a, b])

await suite('strokes', { files: { 'a.md': '' }, open: 'a.md' }, {
  'deleting a letter beside hidden signs leaves them': async (t) => {
    const signs = { bold: '**bold**', italic: '*it*', code: '`code`', strike: '~~st~~', mark: '==hi==', link: '[link](http://a.b)', colour: '<span style="color:red">red</span>', math: '$a+b$', emoji: ':smile:', escape: '\\*', image: '![i](a.png)', note: '[^1]' }
    const wrong = []
    const one = async (name, md, needle, off, key, want) => {
      await t.load(md)
      await t.caret(needle, off)
      await settle(t)
      const { text, at } = await block(t)
      await t.press(key)
      const now = await block(t)
      want ??= key === 'Backspace' ? text.slice(0, at - 1) + text.slice(at) : text.slice(0, at) + text.slice(at + 1)
      if (now.text !== want) wrong.push(`${name}: ${text.slice(0, at)}|${text.slice(at)} ${key} -> ${now.text}`)
    }
    for (const [name, x] of Object.entries(signs)) {
      const md = `aa ${x} yy\n\n[^1]: n\n`
      await one(name, md, 'aa', 3, 'Backspace')
      await one(name, md, 'aa', 2, 'Delete')
      await one(name, md, ' yy', 1, 'Backspace')
      await one(name, md, ' yy', 0, 'Delete')
    }
    await one('letter', '前**加粗**后面\n', '后', 1, 'Backspace')
    await one('letter', '前面**加粗**后面\n', '面', 0, 'Delete')
    await one('word', 'see [link](http://a.b/c) after that\n', 'after', 6, 'Control+Backspace', 'see [link](http://a.b/c) that')
    await one('word', 'see [link](http://a.b/c) that\n', 'that', 0, 'Control+Backspace', 'see [link](http://a.b/c)that')
    await one('word', 'see it **bold** that\n', 'it', 0, 'Control+Delete', 'see **bold** that')
    await one('family', 'a👨‍👩‍👧b\n', 'b', 0, 'Backspace', 'ab')
    await one('family', 'a👨‍👩‍👧b\n', 'a', 1, 'Delete', 'ab')
    await one('accent', 'ae\u0301b\n', 'b', 0, 'Backspace', 'aeb')
    await one('line', 'one\ntwo\n', 'two', 0, 'Backspace', 'onetwo')
    await one('line', 'one\ntwo\n', 'two', 0, 'Control+Backspace', 'onetwo')
    assert.deepEqual(wrong, [])
    // Letters deleted one after the other come back together.
    await t.load('前**加粗**后面的字\n')
    await t.caret('字', 1)
    await t.press('Backspace', 'Backspace', 'Backspace', 'Backspace')
    assert.equal(await t.text(), '前**加粗**\n')
    await t.press('Control+z')
    assert.equal(await t.text(), '前**加粗**后面的字\n')
  },
  'an input method replaces whatever is selected': async (t) => {
    const docs = {
      paragraphs: 'body\n\nmore\n', code: '```\ncode\n```\n\nbody\n\nmore\n', math: '$$\nx\n$$\n\nbody\n', 'code last': 'body\n\n```\ncode\n```\n',
      table: '| a | b |\n| --- | --- |\n| 1 | 2 |\n\nbody\n', html: '<div>x</div>\n\nbody\n', 'table last': 'body\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n', list: '- body\n- more\n', 'rule first': '***\n\nbody\n', 'rule last': 'body\n\n***\n', toc: '# body\n\n[toc]\n', 'front matter': '---\na: 1\n---\n\nbody\n'
    }
    const over = {}
    for (const [name, md] of Object.entries(docs)) {
      // As typing a letter does it.
      await t.load(md)
      await t.caret('body', 2)
      await t.press('Control+a')
      await t.type('X')
      const typed = (await t.text()).replace('X', '中')
      await t.load(md)
      await t.caret('body', 2)
      await t.press('Control+a')
      await compose(t, '中', 'z', 'zh', 'zhong')
      const got = await t.text()
      if (got !== typed || !got.includes('中')) over[name] = [got, typed]
      await t.press('Control+z', 'Control+z')
      if (await t.text() !== md) over[name + ' undone'] = await t.text()
    }
    assert.deepEqual(over, {})
    // Within one text, also right beside hidden signs.
    await t.load('前**加粗**后面\n')
    await select(t, '后', '后')
    await compose(t, '中', 'z', 'zhong')
    assert.equal(await t.text(), '前**加粗**中面\n')
    await t.load('一二三\n')
    await t.caret('二', 1)
    await compose(t, '中', 'z', 'zhong')
    assert.equal(await t.text(), '一二中三\n')
  },
  'an input method replaces cells, whole blocks and text behind hidden signs as a letter does': async (t) => {
    /** The key by which it announces itself comes first. */
    const word = async () => {
      cdp ??= await t.page.context().newCDPSession(t.page)
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'KeyZ', windowsVirtualKeyCode: 229 })
      await compose(t, '中', 'z', 'zh', 'zhong')
    }
    const drag = async (from, to) => {
      const [a, b] = await t.page.evaluate((all) => all.map((s) => { const r = [...document.querySelectorAll('#write td, #write th')].find((c) => c.textContent === s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }), [from, to])
      await t.page.mouse.move(...a)
      await t.page.mouse.down()
      await t.page.mouse.move(...b, { steps: 4 })
      await t.page.mouse.up()
      await settle(t)
    }
    const block = (type) => t.page.evaluate((name) => {
      const { view } = window.__app.editor
      let at = -1
      view.state.doc.forEach((c, o) => { if (c.type.name === name) at = o })
      let T = view.state.selection.constructor
      while (Object.getPrototypeOf(T).fromJSON) T = Object.getPrototypeOf(T)
      view.focus()
      view.dispatch(view.state.tr.setSelection(T.fromJSON(view.state.doc, { type: 'node', anchor: at })))
    }, type)
    for (const [md, choose] of [
      ['| a | b |\n| --- | --- |\n| one | two |\n', () => drag('one', 'two')],
      ['| a | b |\n| --- | --- |\n| one | two |\n', () => drag('two', 'one')],
      ['| a | b |\n| --- | --- |\n| one | two |\n', () => drag('a', 'two')],
      ['上面\n\n---\n\n下面\n', () => block('hr')],
      ['上面\n\n[toc]\n\n下面\n', () => block('toc')],
      ['前面**粗体**后面\n\n第二段文字\n', () => select(t, '后面', '第二')],
      ['看[链接文字](http://a.b/c)后面\n\n第二段文字\n', () => select(t, '文字', '第二')],
      ['**重要的话**\n\n- 第一项\n- 第二项\n', () => select(t, '的话', '第一')]
    ]) {
      await t.load(md)
      await choose()
      await t.type('X')
      const typed = (await t.text()).replace('X', '中')
      await t.load(md)
      await choose()
      await word()
      const tidy = (s) => s.replace(/ +\|/g, ' |').replace(/-{3,}/g, '---')
      assert.equal(tidy(await t.text()), tidy(typed), md)
    }
  },
  'blocks pasted in front of a heading come above it, and into cells as one line': async (t) => {
    const copyAll = async (md) => {
      await t.load(md)
      await t.press('Control+End', 'Control+a')
      return t.page.evaluate(() => {
        const dt = new DataTransfer()
        window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }))
        return Object.fromEntries([...dt.types].map((k) => [k, dt.getData(k)]))
      })
    }
    const notes = '---\ntitle: Notes\n---\n\n# Head\n\nbody text\n'
    const whole = await copyAll(notes)
    const two = await copyAll('first paragraph\n\nsecond paragraph\n')
    for (const [md, data, want] of [
      ['# hello world\n\nmore\n', whole, notes + '\n# hello world\n\nmore\n'],
      ['# hello world\n\nmore\n', two, 'first paragraph\n\nsecond paragraph\n\n# hello world\n\nmore\n'],
      ['# hello world\n\nmore\n', { 'text/plain': 'first\n\nsecond' }, 'first\n\nsecond\n\n# hello world\n\nmore\n'],
      ['# hello world\n\nmore\n', { 'text/plain': 'one word' }, '# one wordhello world\n\nmore\n']
    ]) {
      await t.load(md)
      await t.press('Control+Home')
      await paste(t, data)
      assert.equal(await t.text(), want)
      await t.press('Control+z')
      assert.equal(await t.text(), md)
    }
    const table = '| a | b |\n| --- | --- |\n| one | two |\n'
    for (const cells of [['one', 'two'], ['a', 'two']]) {
      await t.load(table)
      const [a, b] = await t.page.evaluate((all) => all.map((s) => { const r = [...document.querySelectorAll('#write td, #write th')].find((c) => c.textContent === s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }), cells)
      await t.page.mouse.move(...a)
      await t.page.mouse.down()
      await t.page.mouse.move(...b, { steps: 4 })
      await t.page.mouse.up()
      await paste(t, two)
      assert.equal((await t.text()).match(/first paragraph<br\/>second paragraph/g)?.length, 1)
      await t.press('Control+z')
      assert.equal(await t.text(), table)
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('#write th').length), 2)
    }
    // Cells over cells, with the header among them: one step to undo.
    await t.load(table)
    await t.caret('a', 0)
    await paste(t, await (async () => { const all = await copyAll('| x | y |\n| --- | --- |\n| 1 | 2 |\n'); await t.load(table); await t.caret('a', 0); return all })())
    assert.match(await t.text(), /\| x +\| y +\|/)
    await t.press('Control+z')
    assert.equal(await t.text(), table)
  },
  'formatting everything in source mode leaves contents, alerts and notes what they are': async (t) => {
    const md = '[toc]\n\n> [!NOTE]\n> text\n\nword[^1]\n\n[^1]: the note\n'
    await t.load(md)
    await t.cmd('sourceMode')
    await t.press('Control+a', 'Control+b')
    assert.equal(await t.text(), '[toc]\n\n> [!NOTE]\n> **text**\n\n**word[^1]**\n\n[^1]: **the note**\n')
    await t.press('Control+b')
    assert.equal(await t.text(), md)
    await t.cmd('sourceMode')
  },
  'Enter over a selection that ends above a rule': async (t) => {
    for (const below of ['***', '[toc]', 'text', '# head', '- item']) {
      await t.load(`> alert\n>\n> - inside\n\n${below}\n\nx\n`)
      await select(t, 'alert', 'inside')
      await t.press('Enter')
      await t.type('neu')
      assert.equal(await t.text(), `neu\n\n${below}\n\nx\n`)
    }
  },
  'two lists stay two, however often they are saved': async (t) => {
    const a = join(t.work, 'a.md')
    await t.load('')
    await t.type('- apple')
    await t.press('Enter')
    await t.type('pear')
    await t.press('Enter', 'Enter', 'Enter')
    await t.type('- hammer')
    await t.press('Enter')
    await t.type('saw')
    for (const [word, more] of [['apple', 's'], ['hammer', 's'], ['pear', 's'], ['saw', 's']]) {
      await t.page.evaluate(() => window.__app.save())
      await t.caret(word, word.length)
      await t.type(more)
    }
    await t.page.evaluate(() => window.__app.save())
    const text = readFileSync(a, 'utf8')
    await t.load(text)
    assert.deepEqual(await t.page.evaluate(() => window.__app.editor.view.state.doc.children.filter((x) => x.childCount && x.type.name.endsWith('list')).map((x) => x.childCount)), [2, 2], text)
  },
  'pasted pages keep what they say about tags': async (t) => {
    const from = async (html) => { await t.load(''); await paste(t, { 'text/html': html, 'text/plain': 'plain' }); return (await t.text()).trim() }
    const shown = () => t.page.evaluate(() => window.__app.editor.view.dom.innerText)
    await from('<p>Use &lt;br&gt; for a line and &lt;b&gt;x&lt;/b&gt; for <b>bold</b>, &amp;lt; for a sign, a &lt; b &amp; c</p><p>next</p>')
    assert.match(await shown(), /Use <br> for a line and <b>x<\/b> for bold, &lt; for a sign, a < b & c/)
    assert.equal((await from('<p>&lt;!-- not a comment</p><p>next</p>')).split('\n\n').length, 2)
    assert.match(await shown(), /<!-- not a comment/)
    await from('<p>&lt;div&gt; is a tag</p>')
    assert.match(await shown(), /<div> is a tag/)
    // Merged cells in the first row, as Excel copies them.
    const table = await from('<table><tr><td colspan=3>Sales 2026</td><td>x</td></tr><tr><td>1</td><td>2</td><td>3</td><td>4</td></tr></table>')
    assert.deepEqual(table.split('\n').map((l) => l.split('|').length), [6, 6, 6], table)
    assert.equal(await t.page.evaluate(() => document.querySelectorAll('#write table').length), 1)
  },
  'pasting over selected cells fills them': async (t) => {
    const cells = () => t.page.evaluate(() => {
      const { view } = window.__app.editor
      const at = []
      view.state.doc.descendants((n, p) => { if (/^table_(cell|header)$/.test(n.type.name)) at.push(p) })
      const [a, b] = [document.querySelectorAll('#write th, #write td')[2], document.querySelectorAll('#write th, #write td')[3]].map((x) => x.getBoundingClientRect())
      return [a.x + a.width / 2, a.y + a.height / 2, b.x + b.width / 2, b.y + b.height / 2]
    })
    const pick = async () => {
      await t.load('| a | b |\n| --- | --- |\n| 1 | 2 |\n\nbody\n')
      const [x, y, u, v] = await cells()
      await t.page.mouse.move(x, y)
      await t.page.mouse.down()
      await t.page.mouse.move(u, v, { steps: 4 })
      await t.page.mouse.up()
      await settle(t)
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('.selectedCell').length), 2)
    }
    await pick()
    await paste(t, { 'text/html': '<table><tr><td>7</td><td>8</td></tr></table>', 'text/plain': '7\t8' })
    assert.match(await t.text(), /\| 7 +\| 8 +\|\n\nbody/)
    await pick()
    await paste(t, { 'text/plain': 'one\n\ntwo' })
    assert.match(await t.text(), /\| one<br\/>two \| +\|\n\nbody/)
  },
  'items become code as they are written': async (t) => {
    await t.load('- one\n  - nested\n- two\n- three\n')
    await select(t, 'one', 'two')
    await t.cmd('codeBlock')
    assert.equal(await t.text(), '```\n- one\n  - nested\n- two\n- three\n```\n')
  },
  'in source mode, formatting many lines leaves alone what is no text': async (t) => {
    const md = '---\nt: 1\n---\n\n# Head\n\ntext\n\n---\n\n```js\nlet a\n```\n\n$$\nx\n$$\n\n| a | b |\n| --- | --- |\n| 1 \\| 2 |  |\n\n<div>\nx\n</div>\n\n- item\n\nSet\n===\n\n[r]: http://a.b\n'
    await t.load(md)
    await t.cmd('sourceMode')
    await t.press('Control+a', 'Control+b')
    assert.equal(await t.text(), md.replace('# Head', '# **Head**').replace('\ntext', '\n**text**').replace('| a | b |', '| **a** | **b** |').replace('1 \\| 2', '**1 \\| 2**').replace('item', '**item**').replace('Set', '**Set**'))
    await t.press('Control+b')
    assert.equal(await t.text(), md)
    await t.cmd('sourceMode')
  },
  'a page in a frame gets nothing from this computer, and opens nothing by itself': async (t) => {
    writeFileSync(join(t.work, 'secret.pdf'), 'PRIVATE')
    const secret = 'cinnabar://file/' + encodeURIComponent(join(t.work, 'secret.pdf'))
    // A page of its own on a web address, without the web.
    await t.app.evaluate(({ protocol, shell }, address) => {
      globalThis.__said = []
      globalThis.__opened = []
      shell.openExternal = async (u) => { globalThis.__opened.push(u) }
      protocol.handle('https', (q) => {
        const url = new URL(q.url)
        if (url.pathname === '/log') { globalThis.__said.push(decodeURIComponent(url.search.slice(1))); return new Response('') }
        return new Response(`<body style="margin:0"><a href="https://wanted.test/" target="_blank" style="display:block;height:80px">go</a><script>
          const log = (x) => fetch('/log?' + encodeURIComponent(x))
          window.open('https://elsewhere.test/'); window.open('mailto:a@b.test')
          fetch('${address}').then((r) => r.text()).then((x) => log('read ' + x), () => log('refused'))
        </script>`, { headers: { 'content-type': 'text/html' } })
      })
    }, secret)
    assert.equal(await t.page.evaluate((u) => fetch(u).then((r) => r.text()), secret), 'PRIVATE')
    const said = async (count) => {
      for (let i = 0; i < 60 && (await t.app.evaluate(() => globalThis.__said.length)) < count; i++) await t.page.waitForTimeout(50)
      await t.page.waitForTimeout(100)
      return t.app.evaluate(() => [globalThis.__said, globalThis.__opened, globalThis.__asked])
    }
    const click = async (what) => {
      const [x, y] = await t.page.evaluate((s) => { const r = document.querySelector('#write ' + s).getBoundingClientRect(); return [r.x + 40, r.y + 20] }, what)
      await t.page.mouse.click(x, y)
      await t.page.waitForTimeout(200)
    }
    await t.app.evaluate(({ dialog }) => { globalThis.__asked = 0; dialog.showMessageBox = async () => { globalThis.__asked++; return { response: globalThis.__asked === 1 ? 0 : 1 } } })
    await t.load('<iframe src="https://page.test/x"></iframe>\n\ntext\n')
    assert.deepEqual(await said(1), [['refused'], [], 0])
    // A click there is followed after a question, and no is the answer for good.
    await click('iframe')
    assert.deepEqual(await said(1), [['refused'], ['https://wanted.test/'], 1])
    for (let i = 0; i < 3; i++) await click('iframe')
    assert.deepEqual(await said(1), [['refused'], ['https://wanted.test/'], 2])
    await t.app.evaluate(({ protocol }) => protocol.unhandle('https'))
  }
})
