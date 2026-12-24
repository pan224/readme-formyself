import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, output, root, suite } from './harness.mjs'

const MD = '# Title\n\nPara with **bold** and *it*.\n\n```mermaid\ngraph LR\n  A-->B\n```\n\n$$\nx^2\n$$\n\n| a | b |\n|---|:-:|\n| 1 | $y$ |\n\n- [x] done\n\n> [!NOTE]\n> hi\n\n```js\nlet a = 1\n```\n\nEnd[^1].\n\n[^1]: note\n'

// Chromium logs a CSP notice when the sanitizer parses an inline handler, before stripping it.
await suite('modes', { ignore: /inline event handler/, files: { 'doc.md': MD }, open: 'doc.md', env: { CINNABAR_EXPORT_TO: join(output, 'export') } }, {
  'source mode round trip': async (t) => {
    await t.caret('bold', 2)
    await t.press('Control+/')
    await t.page.waitForSelector('#source .cm-editor')
    assert.equal(await t.text(), MD)
    assert.equal(await t.page.evaluate(() => { const s = window.__app.editor.source.state; return s.sliceDoc(s.selection.main.head - 2, s.selection.main.head + 2) }), 'bold')
    await t.shot('source')
    await t.type('XX')
    await t.press('Control+/')
    await t.page.waitForTimeout(80)
    assert.equal(await t.text(), MD.replace('bold', 'boXXld'))
    assert.equal(await t.page.evaluate(() => window.__app.dirty), true)
    await t.press('Control+z')
    assert.equal(await t.text(), MD)
    assert.equal(await t.page.evaluate(() => window.__app.dirty), false)
  },
  'untouched source mode stays clean': async (t) => {
    await t.press('Control+/', 'Control+/')
    assert.equal(await t.page.evaluate(() => window.__app.dirty), false)
  },
  'find and replace': async (t) => {
    await t.load('foo bar foo\n\n```\nfoo\n```\n\nFoo')
    await t.press('Control+f')
    await t.type('foo')
    await t.page.waitForTimeout(250)
    assert.match(await t.page.locator('.find-count').textContent(), /\/4$/)
    assert.equal(await t.page.locator('.ProseMirror-search-match, .ProseMirror-active-search-match').count(), 4)
    await t.shot('find')
    await t.press('Escape')
    await t.press('Control+h')
    await t.page.locator('#find-bar input').nth(1).fill('baz')
    await t.page.getByText('全部替换').click()
    assert.equal(await t.text(), 'baz bar baz\n\n```\nbaz\n```\n\nbaz')
    await t.press('Escape')
  },
  'focus and typewriter modes': async (t) => {
    await t.load(Array.from({ length: 40 }, (_, i) => 'Paragraph ' + i).join('\n\n'))
    await t.press('F8', 'F9')
    await t.caret('Paragraph 30', 3)
    await t.page.waitForTimeout(300)
    const y = await t.page.evaluate(() => document.querySelector('.md-focus').getBoundingClientRect().top / document.getElementById('content').clientHeight)
    assert.ok(y > 0.35 && y < 0.6, 'caret line centred: ' + y)
    assert.equal(await t.page.evaluate(() => getComputedStyle(document.querySelector('#write p:not(.md-focus)')).opacity), '0.28')
    await t.shot('focus')
    await t.press('F8', 'F9')
  },
  'themes switch and report darkness': async (t) => {
    await t.load(MD)
    await t.page.waitForSelector('.md-preview svg')
    for (const id of ['newspaper', 'serif', 'minimal', 'night']) {
      await t.cmd('theme', id)
      await t.page.waitForFunction((x) => document.getElementById('theme').dataset.id === x && document.querySelectorAll('#theme').length === 1, id)
      await t.page.waitForTimeout(350)
      await t.shot('theme-' + id)
    }
    assert.equal(await t.page.evaluate(() => document.body.classList.contains('dark')), true)
    assert.equal(await t.app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors), true)
  },
  'exports PDF, HTML and PNG': async (t) => {
    await t.cmd('theme', 'github')
    await t.page.waitForFunction(() => !document.body.classList.contains('dark'))
    for (const f of ['pdf', 'html', 'html-plain', 'image', 'image', 'pdf', 'image']) assert.ok(await t.page.evaluate((x) => window.__app.export(x), f), f)
    assert.equal(readFileSync(join(output, 'export.pdf')).subarray(0, 5).toString(), '%PDF-')
    const html = readFileSync(join(output, 'export.html'), 'utf8')
    for (const bit of ['<h1 id="title">Title</h1>', '<strong>bold</strong>', '<svg', 'class="katex', 'cm-keyword', 'md-alert-note', 'class="footnotes"', 'font/woff2;base64']) assert.ok(html.includes(bit), bit)
    assert.ok(!html.includes('cinnabar://'))
    assert.ok(readFileSync(join(output, 'export.png')).length > 10000)
  },
  'preferences window writes settings': async (t) => {
    const [prefs] = await Promise.all([t.app.waitForEvent('window'), t.press('Control+,')])
    await prefs.waitForSelector('#prefs-nav button')
    await prefs.getByText('Markdown', { exact: true }).click()
    await prefs.locator('#pref-subscript').check()
    await prefs.screenshot({ path: join(output, 'prefs.png') })
    await t.load('H~2~O')
    await t.page.waitForFunction(() => document.querySelector('#write sub'))
    assert.equal(JSON.parse(readFileSync(join(t.profile, 'settings.json'), 'utf8')).subscript, true)
  },
  'user themes and unsafe HTML': async (t) => {
    writeFileSync(join(t.profile, 'themes', 'my-theme.css'), '#write{color:rgb(1,2,3)}')
    await t.cmd('theme', 'my-theme')
    await t.page.waitForFunction(() => getComputedStyle(document.getElementById('write')).color === 'rgb(1, 2, 3)')
    await t.load('<div><img src=x onerror="window.hacked=1"><script>window.hacked=2</script></div>\n\n<b onclick="window.hacked=3">x</b> [l](javascript:alert(1))')
    await t.page.waitForTimeout(200)
    assert.equal(await t.page.evaluate(() => window.hacked), undefined)
    assert.equal(await t.page.locator('#write [onerror], #write [onclick], #write script').count(), 0)
  },
  'menus build in both languages': async (t) => {
    const labels = () => t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label))
    assert.deepEqual((await labels()).length, 7)
    await t.page.evaluate(() => window.cinnabar.setSettings({ language: 'en' }))
    await t.page.waitForTimeout(150)
    assert.equal((await labels())[0], '&File')
  },
  // CodeMirror 6.44.4 went round and round there until its memory was full, and lost what was typed.
  'typing in the source of a long document, also at the end of the part that is drawn': async (t) => {
    await t.load(Array.from({ length: 3000 }, (_, i) => `第 ${i} 行`).join('\n'))
    await t.cmd('sourceMode')
    for (const where of ['drawn', 'last', 'first']) {
      await t.page.evaluate((w) => {
        const cm = window.__app.editor.source
        cm.scrollDOM.scrollTop = 0
        cm.focus()
        cm.dispatch({ selection: { anchor: { drawn: cm.viewport.to, last: cm.state.doc.length, first: 0 }[w] } })
      }, where)
      await t.type('字')
      await t.press('Enter')
      await t.type('字')
    }
    assert.equal((await t.text()).match(/字/g).length, 6)
    await t.cmd('sourceMode')
  }
})
void existsSync; void root
