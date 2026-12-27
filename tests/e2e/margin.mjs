/** Comments are notes in cinnabar beside the text, and so are the footnotes. Where there is no room, a ring is left of them. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const MD = `# 滤波

采样率为 1 kHz<!-- 改成 2 kHz -->，全文单位为 SI[^1]。

<!--
补一段：
为什么不用互补滤波
-->

见手册[^b]，也见[^1]。<!-- 评审时被问过 --> 完。

| 量 | 值 |
| --- | --- |
| 电压<!-- 量程错了 --> | 3 |

<!-- prettier-ignore -->

[^1]: 当 $a > 0$ 时，见 [说明](https://example.com/x)。
[^b]: Bosch。
`
const far = '一段文字。\n\n'.repeat(700)
const LONG = `# 长文\n\n开头<!-- 第一条 -->。\n\n${far}中间<!-- 第二条 -->，有脚注[^1]。\n\n${far}末尾<!-- 第三条 -->\n\n[^1]: 脚注一。\n`
const width = (t, w, h = 760) => t.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [w, h])
const notes = (t) => t.page.evaluate(() => [...document.querySelectorAll('#margin > *')].map((x) => (x.matches('.margin-remark') ? '朱 ' + x.querySelector('p').innerText : '注 ' + x.innerText.replace(/\s+/g, ' ').trim())))
const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 5000 })
const count = (t, n) => until(t, (n) => document.querySelectorAll('#margin > *').length === n, n)
/** Each note begins beside its place, unless one above is in the way, and none lies over another. */
const wrong = (t) => t.page.evaluate(() => {
  const boxes = [...document.querySelectorAll('#margin > *')].map((x) => x.getBoundingClientRect())
  const text = document.getElementById('write').getBoundingClientRect(), all = document.getElementById('content').getBoundingClientRect()
  return boxes.flatMap((b, i) => [i && b.top < boxes[i - 1].bottom ? `${i} lies on ${i - 1}` : '', b.right > all.right - 10 ? `${i} is cut off` : '', b.left < text.right - 48 ? `${i} is in the text` : ''].filter(Boolean))
})
const place = (t, needle) => t.page.evaluate((s) => { const x = [...document.querySelectorAll('#margin > *')].find((x) => x.textContent.includes(s)); const a = [...document.querySelectorAll('.md-remark')].find((r) => r.dataset.note.includes(s)); return Math.round(x.getBoundingClientRect().top - a.getBoundingClientRect().top) }, needle)
const bare = (t) => t.page.evaluate(() => document.getElementById('write').innerText.includes('<!--'))

await suite('margin', { open: 'a.md', files: { 'a.md': MD } }, {
  'has the notes beside the text': async (t) => {
    await width(t, 1300)
    await count(t, 6)
    assert.deepEqual(await notes(t), ['朱 改成 2 kHz', '注 1 当 a>0a > 0 时，见 说明。'.replace('a>0a > 0', 'a>0'), '朱 补一段：\n为什么不用互补滤波', '注 b Bosch。', '朱 评审时被问过', '朱 量程错了'])
    assert.deepEqual(await wrong(t), [])
    assert.ok(Math.abs(await place(t, '改成')) < 12)
    // What is meant for a program stays as it is.
    assert.equal(await t.page.evaluate(() => document.querySelector('.md-preview-source').textContent), '<!-- prettier-ignore -->')
    assert.equal(await t.page.locator('#margin math').count(), 0)
    assert.equal(await t.text(), MD)
    await t.shot('margin')
  },
  'does not move a line, and makes way only as far as it must': async (t) => {
    const lines = () => t.page.evaluate(() => [...document.querySelectorAll('#write > *')].map((x) => { const r = x.getBoundingClientRect(); return [r.top, r.width].map((v) => Math.round(v * 10) / 10).join() }).join(' '))
    const left = () => t.page.evaluate(() => { const r = document.getElementById('write').getBoundingClientRect(), c = document.getElementById('content'); return Math.round(r.left - (c.clientWidth - r.width) / 2) })
    await width(t, 1000)
    await until(t, () => document.getElementById('write').style.marginLeft !== '')
    assert.ok(await left() < -40)
    assert.deepEqual(await wrong(t), [])
    const at = await lines()
    // Without room there are only the rings.
    await width(t, 800)
    await count(t, 0)
    assert.equal(await left(), 0)
    await width(t, 1000)
    await count(t, 6)
    assert.equal(await lines(), at)
    await width(t, 1500)
    await until(t, () => document.getElementById('write').style.marginLeft === '')
    assert.deepEqual(await wrong(t), [])
  },
  'can be read in a narrow window by pointing at the ring': async (t) => {
    await width(t, 800)
    await count(t, 0)
    await t.page.locator('.md-remark').first().hover()
    await until(t, () => { const x = document.querySelector('.md-tip-remark'); return x && !x.hidden && x.textContent === '改成 2 kHz' })
    await t.page.locator('h1').hover()
    await until(t, () => document.querySelector('.md-tip').hidden)
    await width(t, 1300)
    await count(t, 6)
    // In the margin it is there already.
    await t.page.locator('.md-remark').first().hover()
    await until(t, () => document.querySelector('#margin > .on')?.textContent === '改成 2 kHz')
    assert.equal(await t.page.evaluate(() => document.querySelector('.md-tip').hidden), true)
  },
  'are changed in the text, and taken away when they are done': async (t) => {
    await t.page.locator('.margin-remark p').first().click()
    await until(t, () => document.querySelector('.md-remark-src')?.textContent === '<!-- 改成 2 kHz -->')
    await t.type('，全文')
    await until(t, () => document.querySelector('#margin > .now')?.textContent === '改成 2 kHz，全文')
    // Enter is the end of it, not a new paragraph.
    await t.press('Enter')
    await t.type('左右')
    assert.ok((await t.text()).includes('1 kHz<!-- 改成 2 kHz，全文 -->左右，全文单位'))
    await t.press('Control+z', 'Control+z')
    await t.caret('完。', 2)
    await until(t, () => !document.querySelector('.md-remark-src'))
    const done = async (words) => { const x = t.page.locator('.margin-remark', { hasText: words }); await x.hover(); await x.locator('button').click() }
    await done('评审')
    await done('互补')
    await done('改成')
    await count(t, 3)
    const now = MD.replace('<!-- 改成 2 kHz -->', '').replace(/<!--\n[\s\S]*?-->\n\n/, '').replace('<!-- 评审时被问过 --> ', '<!-- 评审时被问过 -->').replace('<!-- 评审时被问过 -->', ' ')
    assert.equal(await t.text(), now)
    await t.press('Control+z', 'Control+z', 'Control+z')
    assert.equal(await t.text(), MD)
    await count(t, 6)
  },
  'begin where the caret is': async (t) => {
    await t.load('甲乙丙`丁戊`己\n\n第二段\n\n第三段\n')
    await t.caret('丁戊', 1)
    await t.press('Shift+F2')
    await t.type('里面')
    // At the start of a line, HTML would begin with it.
    await t.caret('第二段', 0)
    await t.press('Control+Alt+m')
    await t.type('后面')
    await t.press('Enter', 'Enter')
    await t.cmd('remark')
    await t.type('单独')
    assert.equal(await t.text(), '甲乙丙`丁戊`<!-- 里面 -->己\n\n第二段<!-- 后面 -->\n\n<!-- 单独 -->\n\n第三段\n')
    await t.caret('第三段', 0)
    await count(t, 3)
    assert.deepEqual(await notes(t), ['朱 里面', '朱 后面', '朱 单独'])
    assert.equal(await bare(t), false)
    await t.page.locator('.margin-remark', { hasText: '单独' }).locator('p').click()
    await t.type('一条')
    assert.ok((await t.text()).includes('<!-- 单独一条 -->'))
  },
  'stay notes, whatever is done around and in them': async (t) => {
    await t.load('前面的字。<!-- 批 -->后面的**字**。\n')
    // Enter in front of a note: it belongs to the words before it.
    await t.caret('前面的字。', 5)
    await t.press('Enter')
    assert.equal(await t.text(), '前面的字。<!-- 批 -->\n\n后面的**字**。\n')
    await t.press('Control+z')
    // Two blank lines would end the paragraph in the middle of it.
    await t.caret('批', 1)
    await t.press('Shift+Enter', 'Shift+Enter')
    await t.type('注')
    await t.page.evaluate(() => window.cinnabar.writeClipboard({ text: '一\n\n- 二 --> 三\n' }))
    await t.press('Control+v')
    await t.page.waitForTimeout(100)
    assert.equal(await t.text(), '前面的字。<!-- 批\n注一\n    - 二 -> 三 -->后面的**字**。\n')
    // Nothing is left of what stood before the note.
    await t.caret('前面的字。', 5)
    await t.press('Shift+Home', 'Delete')
    assert.equal(await t.text(), '后面的**字**。<!-- 批\n注一\n    - 二 -> 三 -->\n')
    await t.load(await t.text())
    assert.equal(await t.page.evaluate(() => [document.querySelectorAll('#write strong').length, document.querySelectorAll('#margin .margin-remark').length].join()), '1,1')
  },
  'come along in a long document, and only those near the window are there': async (t) => {
    await t.load(LONG)
    await count(t, 1)
    const to = (needle) => t.page.evaluate((s) => { const c = document.getElementById('content'); const all = [...document.querySelectorAll('#write > p')]; const x = all.find((p) => p.textContent.includes(s)); c.scrollTop += x.getBoundingClientRect().top - 300 }, needle)
    await to('中间')
    await until(t, () => document.querySelectorAll('#margin > *').length === 2 && document.querySelector('.margin-remark').textContent === '第二条')
    await t.page.waitForTimeout(300)
    assert.ok(Math.abs(await place(t, '第二条')) < 12)
    await to('末尾')
    await until(t, () => document.querySelector('.margin-remark')?.textContent === '第三条')
    await t.page.waitForTimeout(300)
    assert.ok(Math.abs(await place(t, '第三条')) < 12)
    // What is typed above them moves them along in the same frame.
    await t.caret('末尾', 0)
    await t.type('多几个字')
    await t.press('Enter')
    await t.page.waitForTimeout(100)
    assert.ok(Math.abs(await place(t, '第三条')) < 12)
  },
  'are gone in source mode and when they are not wanted, and are never exported': async (t) => {
    await t.load(MD)
    await count(t, 6)
    await t.cmd('sourceMode')
    await count(t, 0)
    await t.cmd('sourceMode')
    await count(t, 6)
    await t.cmd('toggleMarginNotes')
    await count(t, 0)
    await until(t, () => document.getElementById('write').innerText.includes('<!-- 改成 2 kHz -->') && !document.querySelector('.md-remark'))
    assert.equal(await t.page.evaluate(() => document.getElementById('write').style.marginLeft), '')
    await t.cmd('toggleMarginNotes')
    await count(t, 6)
    await t.saveTo(join(t.work, 'a.html'))
    await t.cmd('export', 'html')
    await until(t, () => document.querySelector('.md-toast')?.textContent.includes('a.html'))
    const html = readFileSync(join(t.work, 'a.html'), 'utf8')
    assert.ok(!/改成 2 kHz|评审时|量程|md-remark"/.test(html.split('</style>').at(-1)))
  },
  'a reference is text again as soon as its note is gone': async (t) => {
    await t.load('甲[^a]\n\n乙\n')
    const shown = () => t.page.evaluate(() => document.querySelectorAll('#write .md-footnote').length)
    await t.caret('乙', 1)
    await t.press('Enter')
    await t.type('[^a]: 注')
    await t.press('Enter')
    // Until the note stands in the margin.
    await count(t, 1)
    assert.equal(await shown(), 1)
    await t.press('Control+z')
    assert.equal(await shown(), 0)
    await count(t, 0)
    await t.load(MD)
  },
  'stay in place while an earlier version is in view': async (t) => {
    await t.caret('完。', 2)
    await t.type('又写')
    await t.cmd('save')
    await until(t, () => !window.__app.editor.dirty)
    const left = () => t.page.evaluate(() => document.getElementById('write').getBoundingClientRect().left)
    await t.cmd('history')
    await t.page.locator('.history-list button').nth(1).waitFor()
    await count(t, 6)
    await t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const at = await left()
    await t.page.locator('.history-list button').nth(1).click()
    await until(t, () => window.__app.version)
    await count(t, 6)
    assert.equal(await left(), at)
    // Nothing can be changed here.
    assert.equal(await t.page.locator('.margin-remark button').count(), 0)
    await t.press('Escape')
    await count(t, 6)
  }
})
