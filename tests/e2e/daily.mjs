/** What people do all day: pasting from other programs, copying to them, selecting with the keyboard. */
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
