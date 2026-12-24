/** What people do all day: pasting from other programs, copying to them, selecting with the keyboard. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const paste = (t, items) => t.page.evaluate((x) => {
  const data = new DataTransfer()
  for (const [k, v] of Object.entries(x)) data.setData(k, v)
  window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
}, items)
const copy = (t) => t.page.evaluate(() => {
  const data = new DataTransfer()
  window.__app.editor.view.dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
  return { text: data.getData('text/plain'), html: data.getData('text/html') }
})
/** Selects the first `text` of the document. */
const select = async (t, text) => {
  await t.caret(text)
  await t.page.evaluate((n) => { const { view } = window.__app.editor; const { from } = view.state.selection; view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.create(view.state.doc, from, from + n))) }, text.length)
}
const URL_ = 'https://a.com/x_(y)'

await suite('daily', { files: { 'a.md': 'x\n' }, open: 'a.md' }, {
  'the first row pasted from Excel is the header': async (t) => {
    await t.load('')
    await paste(t, { 'text/plain': '姓名\t数量\r\n甲\t1\r\n', 'text/html': '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><table border=0><!--StartFragment--><col width=72><tr height=19><td>姓名</td><td align=right>数量</td></tr><tr><td>甲</td><td align=right>1</td></tr><!--EndFragment--></table></body></html>' })
    assert.equal((await t.text()).trim(), '| 姓名 | 数量 |\n| ---- | ---: |\n| 甲   |    1 |')
    await t.load('')
    await paste(t, { 'text/plain': '甲', 'text/html': '<table><tr><td>甲</td></tr></table>' })
    assert.equal((await t.text()).trim(), '甲')
  },
  'an address pasted over words links them': async (t) => {
    const over = async (md, words, clip = URL_) => { await t.load(md); await select(t, words); await paste(t, { 'text/plain': clip }); return (await t.text()).trim() }
    assert.equal(await over('看 这里 吧', '这里'), '看 [这里](https://a.com/x_%28y%29) 吧')
    assert.equal(await over('**看 这里 吧**', '这里'), '**看 [这里](https://a.com/x_%28y%29) 吧**')
    assert.equal(await over('用 `npm i` 装', '`npm i`'), '用 [`npm i`](https://a.com/x_%28y%29) 装')
    assert.equal(await over('| 表 | b |\n| --- | --- |\n| 格 | d |', '格', 'https://b.c'), '| 表                | b   |\n| ----------------- | --- |\n| [格](https://b.c) | d   |')
    // An address in its place, half a word in bold, or ordinary text is replaced as before.
    assert.equal(await over('[x](https://old.com)', 'https://old.com', 'https://b.c'), '[x](https://b.c)')
    assert.equal(await over('见 https://old.com 页', 'https://old.com', 'https://b.c'), '见 https://b.c 页')
    assert.equal(await over('**粗的** 字', '的** 字', 'https://b.c'), '**粗https://b.c')
    assert.equal(await over('看 这里 吧', '这里', '那边'), '看 那边 吧')
  },
  'copied text looks right in other programs': async (t) => {
    await t.load('文 $x^2$ `码`\n\n| a |\n| ---: |\n| 1 |\n\n> 引\n\n$$\ny\n$$\n\n完')
    // On the page itself there is none: with it, every Enter would restyle all that follows.
    assert.deepEqual(await t.page.evaluate(() => [document.querySelectorAll('#write math').length, ...[...document.querySelectorAll('#write [role=math]')].map((x) => x.ariaLabel)]), [0, 'x^2', 'y'])
    await t.press('Control+a', 'Control+a')
    const { html } = await copy(t)
    assert.equal(html.match(/<math/g).length, 2)
    assert.doesNotMatch(html, /katex-html/)
    assert.match(html, /<table style="border-collapse/)
    assert.match(html, /<td style="text-align:\s?right;border:1px solid/)
    await t.load('')
    await paste(t, { 'text/html': html, 'text/plain': 'x' })
    assert.match(await t.text(), /文 \$x\^2\$ `码`/)
    assert.match(await t.text(), /\n\$\$\ny\n\$\$\n\n完/)
  },
  'the sidebar stays usable while a large folder is read': async (t) => {
    for (let i = 0; i < 60; i++) { mkdirSync(join(t.work, `组${i}`)); writeFileSync(join(t.work, `组${i}/文.md`), `# 文 ${i}`) }
    // The sidebar notices these new files by itself; only what is read after that counts.
    await t.page.waitForTimeout(900)
    // As slow as a folder of thousands of files on a slow disk.
    await t.app.evaluate(({ ipcMain }) => {
      const read = ipcMain._invokeHandlers.get('list-files')
      globalThis.__reads = 0
      ipcMain.removeHandler('list-files')
      ipcMain.handle('list-files', async (...a) => { globalThis.__reads++; await new Promise((r) => setTimeout(r, 700)); return read(...a) })
    })
    const reads = () => t.app.evaluate(() => globalThis.__reads)
    const panel = () => t.page.evaluate(() => { const x = document.querySelector('#sidebar-content').firstElementChild; return x.classList.contains('sidebar-empty') ? x.textContent : x.className.split(' ')[0] })
    const tab = (name) => t.page.evaluate((n) => { [...document.querySelectorAll('.sidebar-tab')].find((x) => x.textContent === n).click() }, name)
    const { page } = t
    await t.load('# 甲\n\n## 乙')
    await page.evaluate(() => { window.__app.patch({ fileView: 'list' }); window.__app.run('outline') })
    await page.waitForTimeout(150)
    assert.equal(await panel(), 'outline-item')
    await tab('文件')
    await page.waitForTimeout(300)
    assert.equal(await panel(), '正在读取文件夹…')
    await tab('大纲')
    await page.waitForTimeout(900)
    assert.equal(await panel(), 'outline-item', 'a late file list must not cover the outline')
    // Read once, the list is there at once.
    await tab('文件')
    await page.waitForTimeout(40)
    assert.equal(await panel(), 'article-group')
    assert.equal(await page.evaluate(() => document.querySelectorAll('.article').length), 61)
    await page.evaluate(() => { document.querySelector('#sidebar-content').scrollTop = 900 })
    await tab('大纲'); await tab('文件')
    assert.equal(await page.evaluate(() => document.querySelector('#sidebar-content').scrollTop), 900)
    assert.equal(await reads(), 1)
    // What the sidebar does not show is no reason to read again; a new document is.
    writeFileSync(join(t.work, '组1/build.log'), 'x'); rmSync(join(t.work, '组1/build.log'))
    await page.waitForTimeout(700)
    assert.equal(await reads(), 1)
    writeFileSync(join(t.work, '组1/新.md'), '# 新')
    await page.waitForFunction(() => [...document.querySelectorAll('.article-title')].some((x) => x.textContent === '新'), null, { timeout: 5000 })
    assert.equal(await page.evaluate(() => document.querySelector('#sidebar-content').scrollTop), 900)
    await t.cmd('fileTree')
    await page.waitForFunction(() => document.querySelectorAll('.file-node').length === 61)
  },
  'a document opens where it was left': async (t) => {
    const long = Array.from({ length: 120 }, (_, i) => `## 第${i}节\n\n第 ${i} 段。\n`).join('\n')
    writeFileSync(join(t.work, 'long.md'), long)
    writeFileSync(join(t.work, 'other.md'), '另一篇')
    await t.page.evaluate(() => window.__app.save())
    // Clicked in the side bar, one takes the place of the other.
    const go = async (name) => { await t.page.evaluate((p) => { window.__app.openPath(p, { temp: true }) }, join(t.work, name)); await t.page.waitForFunction((x) => window.__app.name === x, name) }
    const place = () => t.page.evaluate(() => ({ top: Math.round(document.getElementById('content').scrollTop), caret: window.__app.editor.view.state.selection.$from.parent.textContent }))
    await go('long.md')
    assert.deepEqual(await place(), { top: 0, caret: '第0节' })
    await t.caret('第 80 段')
    await t.cmd('jumpSelection')
    await t.page.waitForTimeout(150)
    const was = await place()
    assert.ok(was.top > 1000)
    await go('other.md')
    await go('long.md')
    await t.page.waitForTimeout(100)
    const is = await place()
    assert.equal(is.caret, '第 80 段。')
    assert.ok(Math.abs(is.top - was.top) < 3, `${is.top} instead of ${was.top}`)
    // A file that has become shorter still opens, and clearing the recent files clears this too.
    await go('other.md')
    writeFileSync(join(t.work, 'long.md'), '短')
    await go('long.md')
    assert.equal((await place()).caret, '短')
    await t.page.evaluate(() => window.cinnabar.mainCommand('clearRecent'))
    await t.page.waitForFunction(() => localStorage.getItem('places') === null)
    await go('a.md')
  },
  'the outline and word count follow the text in source mode': async (t) => {
    await t.load('# 甲\n\n文\n\n> ## 乙\n\n' + '行\n\n'.repeat(80) + '## 丙\n\n末')
    await t.cmd('outline')
    await t.cmd('sourceMode')
    await t.page.waitForFunction(() => window.__app.editor.source)
    const items = () => t.page.evaluate(() => [...document.querySelectorAll('.outline-item')].map((x) => (x.classList.contains('active') ? '*' : '') + x.innerText.trim()))
    const line = () => t.page.evaluate(() => { const { state } = window.__app.editor.source; return state.doc.lineAt(state.selection.main.head).text })
    await t.press('Control+End', 'Enter', 'Enter')
    await t.type('# 丁')
    await t.page.waitForFunction(() => document.querySelectorAll('.outline-item').length === 4, null, { timeout: 4000 })
    assert.deepEqual(await items(), ['甲', '乙', '丙', '*丁'])
    await t.page.locator('.outline-item', { hasText: '乙' }).click()
    assert.equal(await line(), '> ## 乙')
    assert.deepEqual(await items(), ['甲', '*乙', '丙', '丁'])
    await t.page.locator('.outline-item', { hasText: '丙' }).click()
    assert.equal(await line(), '## 丙')
    assert.ok(await t.page.evaluate(() => window.__app.editor.source), 'stays in source mode')
    await t.page.waitForFunction(() => /^86 /.test(document.querySelector('.status-words').innerText), null, { timeout: 3000 })
    await t.cmd('sourceMode')
    await t.page.locator('.outline-item', { hasText: '丁' }).click()
    assert.equal(await t.page.evaluate(() => window.__app.editor.view.state.selection.$from.parent.textContent), '丁')
    await t.cmd('toggleSidebar')
  },
  'news about one document do not touch the others': async (t) => {
    writeFileSync(join(t.work, '先.md'), '先')
    writeFileSync(join(t.work, '后.md'), '后')
    await t.page.evaluate(() => window.__app.save())
    const go = async (name) => { await t.page.evaluate((p) => { window.__app.openPath(p) }, join(t.work, name)); await t.page.waitForFunction((x) => window.__app.name === x, name) }
    await go('先.md')
    await t.type('改')
    // The question about the outside change is answered before the window shows another file.
    await t.app.evaluate(({ dialog }) => { dialog.showMessageBox = (_w, o) => (/其他程序/.test(o.message) ? new Promise((r) => { globalThis.__reload = () => r({ response: 1 }) }) : Promise.resolve({ response: 1 })) })
    writeFileSync(join(t.work, '先.md'), '外面改的')
    for (let i = 0; i < 40 && !await t.app.evaluate(() => !!globalThis.__reload); i++) await t.page.waitForTimeout(100)
    const coming = go('后.md')
    await t.page.waitForTimeout(150)
    assert.equal(await t.page.evaluate(() => window.__app.name), '先.md')
    await t.app.evaluate(() => { globalThis.__reload() })
    await coming
    const is = () => t.page.evaluate(() => window.__app.name + ' ' + window.__app.editor.getText())
    assert.equal(await is(), '后.md 后')
    await go('先.md')
    assert.equal(await is(), '先.md 外面改的')
    for (const _ of [1, 2]) await t.press('Control+w')
    await t.page.waitForFunction(() => window.__app.name === 'a.md')
  },
  'short columns of a table keep to one line beside a long one': async (t) => {
    const long = '抗多径算法详解：开头是厂家库对照表；开方、子空间（ESPRIT / 矩阵束 / MUSIC）、质量特征、卡尔曼、多位置、多锚点。'.repeat(3)
    /** Lines in the fullest cell of each column, and how far the table reaches beyond its frame. */
    const lines = () => t.page.evaluate(() => {
      const fig = document.querySelector('#write .md-table-scroll')
      const rows = [...fig.querySelectorAll('tr')]
      return { lines: [...rows[0].children].map((_, i) => Math.max(...rows.map((r) => { const x = r.children[i].firstElementChild; return Math.round(x.offsetHeight / parseFloat(getComputedStyle(x).lineHeight)) }))), over: fig.scrollWidth - fig.clientWidth }
    })
    const size = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize())
    await t.load(`| 章 | 内容 | 适合什么时候读 |\n|---|---|---|\n| 1 | 先 | 理解"为什么" |\n| 附录 | ${long} | **正文看不懂时** |\n| 3 | \`md_iq.py\` | 理解[现用](http://a.b/c/d/e/f)算法 |\n\n后`)
    await t.caret('后')
    for (const width of [560, 760, 1400]) {
      await t.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, size[1]])
      await t.page.waitForTimeout(150)
      const is = await lines()
      assert.deepEqual([is.lines[0], is.lines[2], is.over], [1, 1, 0], `at ${width}: ${JSON.stringify(is)}`)
      assert.ok(is.lines[1] > 2)
    }
    await t.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), size)
    // The widths follow what is typed, and undo.
    const first = () => t.page.evaluate(() => document.querySelector('#write th').style.getPropertyValue('--w'))
    const was = await first()
    await t.caret('附录', 2)
    await t.type('和索引表')
    assert.deepEqual((await lines()).lines[0], 1)
    assert.notEqual(await first(), was)
    await t.press('Control+z')
    assert.equal(await first(), was)
    // A new column gets its share at once; one that was added and deleted leaves nothing behind.
    await t.load('| a | b |\n|---|---|\n| 1 | 2 |')
    await t.caret('1')
    await t.cmd('tableColAfter')
    await t.page.waitForTimeout(50)
    assert.equal(await t.page.evaluate(() => [...document.querySelectorAll('#write th')].filter((x) => x.style.getPropertyValue('--w')).length), 3)
    // The path of a file breaks instead of making the table wider than the text, and short names stay whole.
    await t.load(`| 事实 | 出处 | 文件 |\n|---|---|---|\n| ${long} | \`projects\\notes\\a_very_long_name\\of_a_file_that_goes_on.md\` | \`settings.json\` |\n| 乙 | https://example.com/some/very/long/address/that/goes_on/and_on.html | [x](https://example.com/some/very/long/address/that/goes_on.html) |\n\n后`)
    for (const width of [560, 760, 1400]) {
      await t.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, size[1]])
      // Also while the caret shows the address of the link.
      for (const at of ['后', 'x']) {
        await t.caret(at)
        await t.page.waitForTimeout(150)
        const is = await lines()
        assert.equal(is.over, 0, `at ${width}: ${JSON.stringify(is)}`)
        if (at === '后') assert.equal(is.lines[2], 1)
      }
    }
    await t.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), size)
    // Many columns scroll instead of standing one character wide.
    await t.load(['', '---|', '采集第一批数据|'].map((x, r) => '|' + (r ? x : '第一批|').repeat(24)).join('\n'))
    const many = await lines()
    assert.ok(many.over > 0 && Math.max(...many.lines) <= 2, JSON.stringify(many))
  },
  'Shift and arrows select across code blocks': async (t) => {
    const at = () => t.page.evaluate(() => { const { $anchor, $head } = window.__app.editor.view.state.selection; return `${$anchor.parent.textContent}@${$anchor.parentOffset} ${$head.parent.textContent}@${$head.parentOffset}` })
    const press = async (key) => { await t.press(key); await t.page.waitForTimeout(50); return at() }
    await t.load('前\n\n```js\nlet a\nlet b\n```\n\n$$\nx\n$$\n\n后\n\n末')
    await t.caret('前')
    assert.equal(await press('Shift+ArrowDown'), '前@0 后@0')
    assert.equal(await t.page.evaluate(() => document.querySelectorAll('#write .md-selected').length), 2)
    assert.equal(await press('Shift+ArrowDown'), '前@0 末@0')
    assert.equal(await press('Shift+ArrowUp'), '前@0 后@0')
    assert.equal(await press('Shift+ArrowUp'), '前@0 前@1')
    await t.caret('末')
    await press('Shift+ArrowLeft')
    assert.equal(await press('Shift+ArrowLeft'), '末@0 后@0')
    assert.equal(await press('Shift+ArrowLeft'), '末@0 前@1')
    // With nothing after the code its end is as far as it goes.
    await t.load('前\n\n```js\nlet a\n```')
    await t.caret('前', 1)
    assert.equal(await press('Shift+ArrowRight'), '前@1 let a@5')
    await t.shot('selected-code')
    assert.match((await copy(t)).text, /```js\nlet a\n```/)
    await t.press('Delete')
    assert.equal((await t.text()).trim(), '前')
  }
})
