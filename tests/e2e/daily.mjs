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
    // Rows out of sight have an estimated height, so the place can shift by less than a row.
    assert.ok(Math.abs(await page.evaluate(() => document.querySelector('#sidebar-content').scrollTop) - 900) < 70)
    assert.equal(await reads(), 1)
    // What the sidebar does not show is no reason to read again; a new document is.
    writeFileSync(join(t.work, '组1/build.log'), 'x'); rmSync(join(t.work, '组1/build.log'))
    await page.waitForTimeout(700)
    assert.equal(await reads(), 1)
    writeFileSync(join(t.work, '组1/新.md'), '# 新')
    await page.waitForFunction(() => [...document.querySelectorAll('.article-title')].some((x) => x.textContent === '新'), null, { timeout: 5000 })
    assert.ok(Math.abs(await page.evaluate(() => document.querySelector('#sidebar-content').scrollTop) - 900) < 70)
    await t.cmd('fileTree')
    await page.waitForFunction(() => document.querySelectorAll('.file-node').length === 61)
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
