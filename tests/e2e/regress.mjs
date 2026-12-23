/** Defects found by using the app, each kept from coming back. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 6000 })
const save = async (t) => { await t.page.evaluate(() => window.__app.save()); return readFileSync(join(t.work, 'a.md'), 'utf8').replace(/\r\n/g, '\n') }
const reopened = (t, text) => t.page.evaluate((m) => { window.__app.editor.load(m); return [...window.__app.editor.view.state.doc.content.content].map((n) => n.type.name) }, text)
const ime = async (t, steps, text) => {
  const cdp = await t.page.context().newCDPSession(t.page)
  for (const s of steps) await cdp.send('Input.imeSetComposition', { text: s, selectionStart: s.length, selectionEnd: s.length })
  await cdp.send('Input.insertText', { text })
  await cdp.detach()
}
const caretShown = (t) => t.page.evaluate(() => {
  const box = document.getElementById('content').getBoundingClientRect()
  const { view } = window.__app.editor
  const at = view.state.selection.$from
  const cm = document.activeElement.closest('.cm-editor')
  const top = cm ? window.getSelection().getRangeAt(0).getBoundingClientRect().top : view.coordsAtPos(at.pos).top
  return top > box.top - 5 && top < box.bottom ? at.parent.textContent : `off screen at ${top}`
})

await suite('regress', { files: { 'a.md': 'x\n', 'b.md': 'b' }, open: 'a.md' }, {
  'Chinese typed after a formula arrives whole': async (t) => {
    await t.load('设 $x$')
    await t.press('Control+End')
    await ime(t, ['w', 'we', 'wei'], '为')
    await ime(t, ['s', 'sh', 'shi'], '实')
    assert.equal(await t.text(), '设 $x$为实')
  },
  'formatting selected cells changes just those': async (t) => {
    await t.load('| a | b | c |\n| --- | --- | --- |\n| d | e | f |\n')
    await t.caret('e')
    await t.press('Control+l', 'Control+b')
    assert.match(await t.text(), /\| \*\*d\*\* +\| \*\*e\*\* +\| \*\*f\*\* +\|\s*$/)
    assert.match(await t.text(), /^\| a +\| b +\| c +\|/)
  },
  'plain replacing takes $ literally': async (t) => {
    await t.load('X and X')
    await t.press('Control+h')
    await t.page.locator('#find-bar input').first().fill('X')
    await t.page.locator('#find-bar input').nth(1).fill('$5 $& $$')
    await t.page.locator('#find-bar button', { hasText: /全部/ }).last().click()
    assert.equal(await t.text(), '$5 $& $$ and $5 $& $$')
    await t.press('Escape')
  },
  'moving table rows keeps the caret in the row': async (t) => {
    await t.load('| h |\n| --- |\n| r1 |\n| r2 |\n\np1\n\np2\n')
    await t.caret('r1')
    await t.press('Alt+ArrowDown', 'Alt+ArrowDown', 'Alt+ArrowDown')
    assert.match(await t.text(), /r2[\s\S]*r1[\s\S]*p1\n\np2/)
  },
  'the language of a code block cannot break it': async (t) => {
    await t.load('```\ncode\n```\n\nafter')
    await t.page.locator('#write .md-fences .md-source').click()
    const input = t.page.locator('.md-lang-input')
    await input.click()
    await t.type('js`')
    await t.press('Control+s')
    await wait(t, () => !window.__app.dirty)
    const text = readFileSync(join(t.work, 'a.md'), 'utf8').replace(/\r\n/g, '\n')
    assert.match(text, /^```\s?js\ncode/)
    assert.deepEqual(await reopened(t, text), ['fence', 'paragraph'])
  },
  'typing the closing line ends front matter and formulas': async (t) => {
    await t.load('')
    await t.type('---')
    await t.press('Enter')
    await t.type('a: 1')
    await t.press('Enter')
    await t.type('---')
    await t.press('Enter')
    await t.type('$$')
    await t.press('Enter')
    await t.type('x')
    await t.press('Enter')
    await t.type('$$')
    await t.press('Enter')
    await t.type('body')
    assert.equal((await t.text()).trim(), '---\na: 1\n---\n\n$$\nx\n$$\n\nbody')
  },
  'HTML typed line by line stays in order': async (t) => {
    await t.load('')
    await t.type('<div>')
    await t.press('Enter')
    await t.type('hi')
    assert.match(await t.text(), /^<div>\s*hi/)
  },
  'Enter inside bold text of an item starts a new item': async (t) => {
    await t.load('- x **bold** y')
    await t.caret('bold', 2)
    await t.press('Enter')
    assert.equal((await t.text()).trim(), '- x **bo**\n- **ld** y')
  },
  'lifting a quote leaves the list in it alone': async (t) => {
    await t.load('> - a\n> - b')
    await t.caret('a')
    await t.press('Control+Shift+q')
    assert.equal((await t.text()).trim(), '- a\n- b')
    await t.press('Control+a')
    await t.cmd('bulletList')
    await t.page.waitForTimeout(50)
    assert.doesNotMatch(await t.text(), /- - /)
  },
  'the place in long lists, tables and code is kept': async (t) => {
    const n = (f) => Array.from({ length: 300 }, (_, i) => f(i)).join('\n')
    for (const [name, md] of [['list', n((i) => `- item ${i} end`)], ['table', '| a | b |\n| --- | --- |\n' + n((i) => `| item ${i} end | z |`)], ['code', '```js\n' + n((i) => `  item ${i} end`) + '\n```']]) {
      const line = md.split('\n').findIndex((l) => l.includes('item 250 end'))
      await t.load('# T\n\n' + md + '\n')
      await t.page.evaluate((l) => window.__app.editor.jumpToLine(l), line + 2)
      await t.page.waitForTimeout(80)
      const at = await caretShown(t)
      assert.match(at, /item 250 end/, name)
      await t.cmd('sourceMode')
      await wait(t, () => window.__app.editor.source)
      assert.match(await t.page.evaluate(() => { const { state } = window.__app.editor.source; return state.doc.lineAt(state.selection.main.head).text }), /item 250 end/, name)
      await t.cmd('sourceMode')
      await wait(t, () => !window.__app.editor.source)
      await t.page.waitForTimeout(80)
      assert.match(await caretShown(t), /item 250 end/, name)
    }
  },
  'the outline finds its heading after edits to the source': async (t) => {
    await t.load(Array.from({ length: 12 }, (_, i) => `# H${i}\n\n${'text\n\n'.repeat(12)}`).join(''))
    await t.cmd('outline')
    await t.page.locator('.outline-item', { hasText: 'H10' }).waitFor()
    await t.cmd('sourceMode')
    await wait(t, () => window.__app.editor.source)
    await t.page.evaluate(() => window.__app.editor.source.dispatch({ changes: { from: 0, insert: 'new text\n\n'.repeat(30) } }))
    await t.page.locator('.outline-item', { hasText: 'H10' }).click()
    assert.equal(await t.page.evaluate(() => { const { state } = window.__app.editor.source; return state.doc.lineAt(state.selection.main.head).text }), '# H10')
    await t.cmd('sourceMode')
    await wait(t, () => !window.__app.editor.source)
    assert.equal(await t.page.evaluate(() => window.__app.editor.view.state.selection.$from.parent.textContent), 'H10')
    await t.cmd('toggleSidebar')
  },
  'tools of a wide table stay in the window': async (t) => {
    const row = (f) => '| ' + Array.from({ length: 30 }, (_, i) => f(i)).join(' | ') + ' |'
    await t.load([row((i) => `column ${i}`), row(() => '---'), row((i) => `value ${i}`)].join('\n'))
    await t.caret('value 0')
    await t.page.waitForTimeout(60)
    const right = await t.page.evaluate(() => [...document.querySelectorAll('.md-table-tools button')].at(-1).getBoundingClientRect().right)
    assert.ok(right > 0 && right < 1000, `last button ends at ${right}`)
    assert.equal(await t.page.evaluate(() => { const c = document.getElementById('content'); return c.scrollWidth - c.clientWidth }), 0)
  },
  'find in the source marks what it finds': async (t) => {
    await t.load('one two one')
    await t.cmd('sourceMode')
    await wait(t, () => window.__app.editor.source)
    await t.press('Control+f')
    await t.type('one')
    await wait(t, () => document.querySelectorAll('#source .cm-searchMatch').length === 2)
    await t.press('Escape')
    await t.cmd('sourceMode')
  },
  'the focus returns to the text': async (t) => {
    await wait(t, () => !window.__app.editor.source)
    await t.press('Control+p')
    await t.page.locator('#quick-open input').waitFor()
    await t.page.evaluate(() => document.querySelector('#quick-open input').blur())
    await wait(t, () => !document.getElementById('quick-open') && window.__app.editor.view.hasFocus())
  },
  'preferences keep what was typed last': async (t) => {
    const [prefs] = await Promise.all([t.app.waitForEvent('window'), t.press('Control+,')])
    await prefs.getByText('图像', { exact: true }).click()
    await prefs.locator('#pref-imageFolder').fill('./pics')
    await prefs.keyboard.press('Escape').catch(() => { /* it closes at once */ })
    await wait(t, () => window.__app.settings.imageFolder === './pics')
  },
  'small things': async (t) => {
    await t.load('**bold**')
    await t.caret('bold', -1)
    await t.press('Backspace')
    assert.equal((await t.text()).trim(), '*bold**')
    await t.load('one\n\ntwo')
    await t.press('Control+a', 'Tab')
    assert.equal(await t.text(), 'one\n\ntwo')
    await t.load('结果')
    await t.press('Control+End')
    await t.type(':ok')
    await t.press('Enter')
    assert.match(await t.text(), /^结果:ok/)
    writeFileSync(join(t.work, 'c.md'), '')
    await t.load('[x](#100%)')
    assert.equal(await t.page.evaluate(() => window.__app.editor.jumpTo('100%')), false)
  },
  'a click on something that stands alone in its paragraph shows its source': async (t) => {
    const svg = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="teal"/></svg>`
    writeFileSync(join(t.work, 'small.svg'), svg(120, 80))
    writeFileSync(join(t.work, 'tall.svg'), svg(200, 2500))
    const alone = ['![图](small.svg)', '<img src="small.svg" width="60">', '![没有](none.svg)', '$x^2$', ':smile:', '[![链接里](small.svg)](https://example.com)']
    const text = '# 甲\n\n' + alone.join('\n\n') + '\n\n后\n'
    await t.load(text)
    await wait(t, () => [...document.querySelectorAll('#write .md-image img')].filter((i) => i.naturalWidth > 0).length === 3 && document.querySelector('.md-img-error'))
    const shown = (i) => t.page.locator('#write > p').nth(i).evaluate((p) => { const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let s = ''; while (w.nextNode()) { const e = w.currentNode.parentElement; if (!e.closest('[contenteditable=false]') && e.getClientRects().length) s += w.currentNode.data } return s })
    const click = async (i) => { const b = await t.page.locator('#write > p').nth(i).locator('[contenteditable=false]').first().boundingBox(); await t.page.mouse.click(b.x + b.width / 2, b.y + b.height * 0.8) }
    // Twice: what was shown once has to be hidden again, too.
    for (const round of [1, 2]) for (const [i, source] of alone.entries()) {
      assert.equal(await shown(i), '', `${source} shows before the click, round ${round}`)
      await click(i)
      assert.equal(await shown(i), source, `round ${round}`)
      await t.caret('后')
    }
    assert.equal(await t.text(), text)
    await click(0)
    await t.press('End')
    await t.type('字')
    assert.equal(await t.text(), text.replace('(small.svg)\n', '(small.svg)字\n'))
    // The source is above the image; whoever clicks far down in a tall one is taken there.
    await t.load('# 甲\n\n![高](tall.svg)\n\n后\n')
    await wait(t, () => document.querySelector('#write .md-image img')?.naturalWidth > 0)
    await t.page.evaluate(() => { document.getElementById('content').scrollTop = 1800 })
    await t.page.waitForTimeout(100)
    const c = await t.page.locator('#content').boundingBox()
    const b = await t.page.locator('#write .md-image img').boundingBox()
    await t.page.mouse.click(b.x + b.width / 2, c.y + c.height / 2)
    await wait(t, () => { const s = document.querySelector('.md-image-src')?.getBoundingClientRect(); const v = document.getElementById('content').getBoundingClientRect(); return s?.height && s.top >= v.top && s.bottom <= v.bottom })
  }
})
