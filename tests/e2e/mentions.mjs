/** Figures, tables and formulas that the text speaks of by numbers written by hand: a look at them, the way there, and numbers that follow. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const svg = (w, h, c) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#fff"/><circle cx="${w / 2}" cy="${h / 2}" r="${h / 3}" fill="${c}"/></svg>`
const fill = (k) => '这一段没有什么可说的，只是把后面的内容推到窗口外面去。\n\n'.repeat(k)
const MD = `# 测试

先看图 2 和**图 3**，再看表 1，由式 (2) 得到结果；图 5 不在这里，手册的图 5 也不在。图 2 只画了一半。

${fill(30)}![整机照片](a.svg)

![通路](b.svg)

$$
a = b \\label{one}
$$

$$
E = mc^2 \\label{two}
$$

表 1 资源占用

| 项目 | 数量 |
| --- | --- |
| LUT | 1200 |

![滤波结果](c.svg)

${fill(30)}`
const files = { 'a.md': MD, 'a.svg': svg(300, 200, '#c33'), 'b.svg': svg(900, 1400, '#3a3'), 'c.svg': svg(300, 200, '#33c') }

const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 8000 })
/** The middle of some words in the text. */
const at = (t, words, nth = 0) => t.page.evaluate(([words, nth]) => {
  const walk = document.createTreeWalker(document.getElementById('write'), NodeFilter.SHOW_TEXT)
  for (let x = walk.nextNode(), k = 0; x; x = walk.nextNode()) for (let i = x.data.indexOf(words); i >= 0; i = x.data.indexOf(words, i + 1)) if (k++ === nth) {
    const r = document.createRange(); r.setStart(x, i); r.setEnd(x, i + words.length)
    const b = r.getBoundingClientRect()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  throw new Error('not there: ' + words)
}, [words, nth])
const away = async (t) => { await t.page.mouse.move(5, 300); await wait(t, () => document.querySelector('.link-peek').hidden) }
const rest = async (t, words, nth) => { await away(t); const p = await at(t, words, nth); await t.page.mouse.move(p.x - 3, p.y); await t.page.mouse.move(p.x, p.y) }
const peek = (t) => t.page.evaluate(() => {
  const tip = document.querySelector('.link-peek')
  const root = tip.querySelector('.peek-page').shadowRoot
  const img = root.querySelector('img')
  const r = tip.getBoundingClientRect()
  return { title: tip.querySelector('.peek-title').innerText, lost: tip.querySelector('.link-lost')?.textContent, hint: tip.querySelector('.peek-hint').textContent, img: img && { src: decodeURIComponent(img.src).split(/[\\/]/).at(-1).split('?')[0], h: img.getBoundingClientRect().height, ok: img.naturalWidth > 0 }, table: !!root.querySelector('table'), math: root.querySelector('.katex')?.textContent ?? '', more: tip.querySelector('.peek-page').classList.contains('more'), inside: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth }
})
const shown = (t) => wait(t, () => !document.querySelector('.link-peek').hidden)
const lit = (t) => t.page.evaluate(() => [...CSS.highlights.get('spoken') ?? []].map((r) => r.toString()))
const inView = (t, sel) => wait(t, (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); const c = document.getElementById('content').getBoundingClientRect(); return r && r.height && r.bottom > c.top && r.top < c.bottom }, sel)

await suite('mentions', { files, open: 'a.md' }, {
  'the mouse on a number shows what has it': async (t) => {
    const text = await t.text()
    await rest(t, '图 2')
    await shown(t)
    const picture = await peek(t)
    assert.deepEqual([picture.title, picture.img.src, picture.img.ok, picture.more, picture.inside, picture.hint], ['图 2\u2002通路', 'b.svg', true, false, true, 'Ctrl + 单击跳到那里'])
    assert.ok(picture.img.h <= 301, String(picture.img.h))
    assert.deepEqual(await lit(t), ['图 2'])
    await t.shot('mention')
    await rest(t, '图 3')
    await shown(t)
    assert.equal((await peek(t)).img.src, 'c.svg')
    await rest(t, '表 1')
    await shown(t)
    const table = await peek(t)
    assert.ok(table.table && table.title.startsWith('表 1') && table.title.includes('资源占用'), JSON.stringify(table))
    await rest(t, '式 (2)')
    await shown(t)
    const formula = await peek(t)
    assert.ok(formula.title === '公式 (2)' && formula.math.includes('mc') && /\(2\)$|2\)/.test(formula.math), JSON.stringify(formula))
    await away(t)
    assert.deepEqual(await lit(t), [])
    assert.equal(await t.text(), text)
    assert.ok(!await t.page.evaluate(() => window.__app.dirty))
  },
  'a number that is nobody\'s shows nothing and is reported once': async (t) => {
    await rest(t, '图 5')
    await t.page.waitForTimeout(700)
    assert.ok(await t.page.evaluate(() => document.querySelector('.link-peek').hidden))
    await t.press('F7')
    await wait(t, () => [...document.querySelectorAll('.proof-row')].some((x) => x.textContent.includes('图 5')))
    const rows = await t.page.evaluate(() => [...document.querySelectorAll('.proof-row')].filter((x) => x.textContent.includes('图 5')).map((x) => x.textContent + ' ' + x.title))
    assert.equal(rows.length, 1, rows.join('\n'))
    await t.press('F7')
  },
  'Ctrl and a click go there, a click alone does not': async (t) => {
    await t.page.evaluate(() => { document.getElementById('content').scrollTop = 0 })
    const p = await at(t, '表 1')
    await t.page.mouse.click(p.x, p.y)
    await t.page.waitForTimeout(200)
    assert.equal(await t.page.evaluate(() => document.getElementById('content').scrollTop), 0)
    const q = await at(t, '表 1')
    await t.page.keyboard.down('Control')
    await t.page.mouse.click(q.x, q.y)
    await t.page.keyboard.up('Control')
    await inView(t, '#write table')
  },
  'while reading a click goes there, and Backspace back': async (t) => {
    await t.page.evaluate(() => { document.getElementById('content').scrollTop = 0 })
    await t.press('F6')
    await wait(t, () => document.body.classList.contains('reader'))
    await t.page.waitForTimeout(200)
    const p = await at(t, '图 2')
    await t.page.mouse.click(p.x, p.y)
    await inView(t, '#write img[src*="b.svg"]')
    await t.press('Backspace')
    await wait(t, () => document.getElementById('content').scrollTop < 40)
    await t.press('Escape')
    await wait(t, () => !document.body.classList.contains('reader'))
  },
  'a picture put in before them: the text is asked about, not changed': async (t) => {
    await t.load(MD)
    await t.caret('先看图')
    await t.press('Home', 'Enter', 'ArrowUp')
    await t.page.keyboard.type('![新图](a.svg)')
    await wait(t, () => document.querySelector('.md-toast')?.textContent.includes('3 处'))
    await t.shot('mention-toast')
    const spoken = () => t.page.evaluate(() => window.__app.editor.getText().split('\n').find((x) => x.startsWith('先看图')))
    assert.equal(await spoken(), MD.split('\n')[2])
    // Meanwhile the mouse shows what is meant, not what has the number now.
    await rest(t, '图 2')
    await shown(t)
    const x = await peek(t)
    assert.ok(x.img.src === 'b.svg' && x.title.startsWith('图 3') && x.lost.includes('图 2'), JSON.stringify(x))
    await away(t)
    await t.page.click('.md-toast button')
    const now = '先看图 3 和**图 4**，再看表 1，由式 (2) 得到结果；图 5 不在这里，手册的图 5 也不在。图 3 只画了一半。'
    assert.equal(await spoken(), now)
    await t.press('Control+z')
    assert.equal(await spoken(), MD.split('\n')[2])
    await t.press('Control+y')
    assert.equal(await spoken(), now)
  },
  'whatever word stands before a number, it is found': async (t) => {
    await t.load(MD.replace('先看图 2', '偏差变成负，说明式 (2) 还差一点，通过表 1 也能看出。\n\n先看图 2'))
    await rest(t, '式 (2)')
    await shown(t)
    assert.equal((await peek(t)).title, '公式 (2)')
    await rest(t, '表 1')
    await shown(t)
    assert.ok((await peek(t)).table)
    await away(t)
  },
  'where a number may mean something else, a person decides': async (t) => {
    const put = () => t.page.evaluate(() => { const { view } = window.__app.editor; const { doc, schema } = view.state; view.dispatch(view.state.tr.insert(doc.child(0).nodeSize, schema.nodes.paragraph.create(null, schema.text('![新图](a.svg)')))) })
    const text = () => t.page.evaluate(() => window.__app.editor.getText())
    await t.load(MD.replace('先看图 2', '先看图 2、流程图 3'))
    await put()
    await wait(t, () => /有 3 处写的还是旧号/.test(document.querySelector('.md-toast')?.textContent))
    await t.page.click('.md-toast button')
    await wait(t, () => /改好了 3 处，还有 1 处拿不准/.test(document.querySelector('.md-toast')?.textContent))
    assert.ok((await text()).includes('先看图 3、流程图 3 和**图 4**'), await text())
    await t.page.click('.md-toast button')
    await wait(t, () => document.querySelectorAll('.proof-row').length > 0)
    assert.ok(await t.page.evaluate(() => [...document.querySelectorAll('.proof-row')].some((x) => x.textContent.includes('流程'))))
    await t.press('F7')
    await t.load(MD.replace(/先看.*/, '流程图 3。'))
    await put()
    await wait(t, () => /有 1 处可能要跟着改/.test(document.querySelector('.md-toast')?.textContent))
    assert.ok((await text()).includes('流程图 3。'))
  },
  'its button is gone with the document that it is about': async (t) => {
    await t.load(MD)
    await t.page.evaluate(() => { const { view } = window.__app.editor; const { doc, schema } = view.state; view.dispatch(view.state.tr.insert(doc.child(0).nodeSize, schema.nodes.paragraph.create(null, schema.text('![新图](a.svg)')))) })
    await wait(t, () => /写的还是旧号/.test(document.querySelector('.md-toast')?.textContent))
    writeFileSync(join(t.work, 'other.md'), '另一篇，见图 1。\n')
    await t.page.evaluate((p) => window.__app.openPath(p, { newTab: true }), join(t.work, 'other.md'))
    await wait(t, () => window.__app.tabs.length === 2 && !document.querySelector('.md-toast'))
    await t.cmd('close')
    await wait(t, () => window.__app.tabs.length === 1)
  },
  'the list changes them all by one button, and can be undone': async (t) => {
    await t.load(MD)
    await t.page.evaluate(() => { const { view } = window.__app.editor; const { doc, schema } = view.state; view.dispatch(view.state.tr.insert(doc.child(0).nodeSize, schema.nodes.paragraph.create(null, schema.text('![新图](a.svg)')))) })
    await t.press('F7')
    const button = '.proof-all [data-rule="number"]'
    await wait(t, (button) => document.querySelector(button)?.dataset.count === '3', button)
    await t.page.click('.proof-row')
    assert.match(await t.page.evaluate(() => document.querySelector('.proof-why').textContent), /现在是 3 号/)
    await t.shot('mention-proof')
    await t.page.click(button)
    await wait(t, () => window.__app.editor.getText().includes('先看图 3 和**图 4**'))
    assert.match(await t.page.evaluate(() => document.querySelector('.md-toast').textContent), /改正了 3 处图号，还有 1 处/)
    await t.page.click('.md-toast button')
    await wait(t, () => window.__app.editor.getText().includes('先看图 2 和**图 3**'))
    await wait(t, (button) => document.querySelector(button)?.dataset.count === '3', button)
    await t.press('F7')
  }
})
