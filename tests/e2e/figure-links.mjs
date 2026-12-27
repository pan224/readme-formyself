/** Links to figures and tables: chosen from a list, shown at a look, and in step with what they lead to. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const svg = (c) => `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#fff"/><circle cx="150" cy="100" r="60" fill="${c}"/></svg>`
const fill = (k) => '这一段没有什么可说的，只是把后面的内容推到窗口外面去。\n\n'.repeat(k)
const MD = `# 测试

看这里。

见[图 2](#通路)、[表 1](#占用)、[标题](#后面)、[没有](#没有的)。

${fill(25)}![整机](a.svg)

![通路](b.svg)

表 1 占用

| 项目 | 数量 |
| --- | --- |
| LUT | 1200 |

$$
E = mc^2
$$

* 星号的列表里也有[图 2](#通路)
* 二

## 后面

${fill(25)}`
const files = { 'a.md': MD, 'a.svg': svg('#c33'), 'b.svg': svg('#3a3'), 'c.svg': svg('#33c'), '另一篇.md': '# 另一篇\n' }

const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 8000 })
const list = async (t) => { await wait(t, () => [...document.querySelectorAll('.md-suggest')].some((x) => !x.hidden)); return t.page.evaluate(() => [...[...document.querySelectorAll('.md-suggest')].find((x) => !x.hidden).children].map((x) => (x.role === 'option' ? [...x.children].map((y) => y.textContent).join('|') : `# ${x.textContent}`))) }
const link = (t, words) => t.page.locator('#write .md-link', { hasText: words }).first()
const away = async (t) => { await t.page.mouse.move(5, 300); await wait(t, () => document.querySelector('.link-peek').hidden) }
const peek = async (t, words) => {
  await away(t)
  await link(t, words).hover()
  await wait(t, () => !document.querySelector('.link-peek').hidden)
  return t.page.evaluate(() => {
    const tip = document.querySelector('.link-peek')
    const root = tip.querySelector('.peek-page').shadowRoot
    return { title: tip.querySelector('.peek-title').innerText.trim(), img: decodeURIComponent(root.querySelector('img')?.src ?? '').split(/[\\/]/).at(-1).split('?')[0], table: !!root.querySelector('table'), hint: tip.querySelector('.peek-hint').textContent }
  })
}
const inView = (t, sel) => wait(t, (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); const c = document.getElementById('content').getBoundingClientRect(); return r && r.height && r.bottom > c.top && r.top < c.bottom }, sel)
const top = (t) => t.page.evaluate(() => { document.getElementById('content').scrollTop = 0 })
const said = (t, start) => t.page.evaluate((start) => window.__app.editor.getText().split('\n').find((x) => x.startsWith(start)), start)

await suite('figure-links', { files, open: 'a.md' }, {
  'the mouse on a link shows the figure, and a click with Ctrl goes there': async (t) => {
    const figure = await peek(t, '图 2')
    assert.deepEqual(figure, { title: '图 2\u2002通路', img: 'b.svg', table: false, hint: 'Ctrl + 单击跳到那里' })
    await t.shot('figure-link')
    const table = await peek(t, '表 1')
    assert.ok(table.table && table.title === '表 1\u2002占用', JSON.stringify(table))
    assert.deepEqual(await peek(t, '标题'), { title: '后面', img: '', table: false, hint: 'Ctrl + 单击跳到那里' })
    assert.deepEqual(await peek(t, '没有'), { title: '没有叫“没有的”的标题或图注', img: '', table: false, hint: '' })
    assert.equal(await link(t, '图 2').getAttribute('title'), '')
    await away(t)
    await link(t, '图 2').click({ modifiers: ['Control'] })
    await inView(t, '#write img[src*="b.svg"]')
    await top(t)
    await link(t, '标题').click({ modifiers: ['Control'] })
    await inView(t, '#write h2')
    assert.equal(await t.text(), MD)
  },
  'two brackets offer the figures of the document beside the others': async (t) => {
    await t.load(MD)
    await t.caret('看这里', 3)
    await t.type('[[')
    const all = await list(t)
    assert.deepEqual(all.map((x) => x.replace(/^式\|E = mc\^2.*/, '式')), ['# 图', '图 1|整机', '图 2|通路', '# 表', '表 1|占用', '# 公式', '式', '# 文档', '另一篇'])
    await t.shot('figure-links-list')
    await t.type('图')
    assert.deepEqual((await list(t)).slice(0, 3), ['# 图', '图 1|整机', '图 2|通路'])
    await t.type('2')
    await wait(t, () => [...document.querySelectorAll('.md-suggest')].some((x) => !x.hidden && x.querySelector('[role=option]').textContent.startsWith('图 2')))
    await t.press('Enter')
    assert.equal(await said(t, '看这里'), '看这里[图 2](#通路)。')
    // A word that is there already is not written twice.
    await t.type('，见图[[整机')
    await list(t)
    await t.press('Enter')
    assert.equal(await said(t, '看这里'), '看这里[图 2](#通路)，见[图 1](#整机)。')
    // A formula gets the number that it needs, in the same step, and in a way that other programs show as well.
    await t.type('，由公式[[')
    await list(t)
    await t.type('mc')
    await wait(t, () => [...document.querySelectorAll('.md-suggest')].some((x) => !x.hidden && x.textContent.includes('mc^2')))
    await t.press('Enter')
    assert.equal(await said(t, '看这里'), '看这里[图 2](#通路)，见[图 1](#整机)，由[公式 (1)](#eq-1)。')
    assert.ok((await t.text()).includes('E = mc^2 \\tag{1}\n'))
    await t.press('Control+z')
    assert.ok(!(await t.text()).includes('tag'))
  },
  'of a formula with several lines only the one that is meant is shown': async (t) => {
    await t.load('按[式 (1)](#eq-1) 和[式 (2)](#eq-2)。\n\n$$\n\\begin{align}\nE &= mc^2 \\tag{1} \\\\\nG &= \\frac{a}{b} \\tag{2}\n\\end{align}\n$$\n')
    for (const [words, there, not] of [['式 (1)', 'mc^2', 'frac'], ['式 (2)', 'frac', 'mc^2']]) {
      await peek(t, words)
      const [tex, number] = await t.page.evaluate(() => { const x = document.querySelector('.link-peek .peek-page').shadowRoot; return [x.querySelector('annotation').textContent, /\(\d\)$/.exec(x.querySelector('.katex-html').textContent.trim())?.[0]] })
      assert.ok(tex.includes(there) && !tex.includes(not), tex)
      assert.equal(number, words.slice(2))
    }
    await away(t)
  },
  'a figure put in before them: the links follow without a word, and the rest stays as it was written': async (t) => {
    await t.load(MD)
    await t.caret('看这里')
    await t.press('Home', 'Enter', 'ArrowUp')
    await t.page.keyboard.type('![新图](c.svg)')
    const now = MD.replace('看这里', '![新图](c.svg)\n\n看这里').replaceAll('[图 2]', '[图 3]')
    await wait(t, () => window.__app.editor.getText().includes('见[图 3](#通路)'))
    assert.equal(await t.text(), now)
    assert.equal(await t.page.locator('.md-toast').count(), 0)
    for (let i = 0; i < 12 && await t.text() !== MD; i++) await t.press('Control+z')
    assert.equal(await t.text(), MD)
    assert.ok(!await t.page.evaluate(() => window.__app.dirty))
  },
  'another caption, typed by letters or by an input method, takes the links along': async (t) => {
    await t.load(MD)
    await t.caret('通路]', 2)
    await t.press('Backspace', 'Backspace')
    // Without a caption there is no name; the links keep the last one, and what they mean.
    assert.equal(await t.text(), MD.replace('![通路]', '![]').replaceAll('#通路', '#通'))
    const cdp = await t.page.context().newCDPSession(t.page)
    for (const text of ['x', 'xin', '信号']) await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    await cdp.send('Input.insertText', { text: '信号' })
    await t.type('流向')
    await wait(t, () => window.__app.editor.getText().includes('![信号流向]'))
    assert.equal(await t.text(), MD.replace('![通路]', '![信号流向]').replaceAll('#通路', '#信号流向'))
  },
  'written in source mode, it is made up for on the way back': async (t) => {
    await t.load(MD)
    await t.cmd('sourceMode')
    await t.page.evaluate(() => window.__app.editor.source.dispatch({ changes: { from: 6, insert: '![新图](c.svg)\n\n' } }))
    // The way there works in the source as well.
    assert.ok(await t.page.evaluate(() => window.__app.editor.jumpTo('通路')))
    assert.match(await t.page.evaluate(() => { const { state } = window.__app.editor.source; return state.doc.lineAt(state.selection.main.head).text }), /b\.svg/)
    await t.cmd('sourceMode')
    assert.equal(await t.text(), MD.replace('看这里', '![新图](c.svg)\n\n看这里').replaceAll('[图 2]', '[图 3]'))
    await t.press('Control+z')
    assert.equal(await t.text(), MD)
  },
  'numbers written by hand become links by one command, which can be undone': async (t) => {
    const text = MD.replace('看这里。', '看图 2 和表 1，说的是式 (1)。流程图 1 不动。').replace('E = mc^2', 'E = mc^2 \\tag{1}').replace('| LUT | 1200 |', '| LUT，见图 1   | 1200 |')
    await t.load(text)
    await t.page.locator('.menu-name', { hasText: '格式' }).click()
    await t.page.waitForSelector('.menu-panel')
    await t.shot('figure-links-menu')
    await t.page.locator('.menu-item', { hasText: '把手写的图号换成链接' }).click()
    await wait(t, () => document.querySelector('.md-toast'))
    const now = text.replace('看图 2 和表 1，说的是式 (1)。', '看[图 2](#通路) 和[表 1](#占用)，说的是[式 (1)](#eq-1)。').replace('LUT，见图 1 ', 'LUT，见[图 1](#整机) ')
    assert.equal(await t.text(), now)
    assert.match(await t.page.textContent('.md-toast'), /4 处换成了链接.*1 处拿不准/)
    await t.shot('figure-links-made')
    await t.page.click('.md-toast button')
    assert.equal(await t.text(), text)
    await t.load('没有\n')
    await t.cmd('linkNumbers')
    assert.match(await t.page.textContent('.md-toast'), /没有手写的图号/)
  },
  'formulas keep counting, wherever one is put in, and the links follow': async (t) => {
    const text = '见[式 (1)](#eq-1)、[式 (2)](#eq-2)。\n\n$$\na=b \\tag{1}\n$$\n\n中间\n\n$$\nc=d \\tag{2}\n$$\n\n末尾\n'
    await t.load(text)
    // Hovering shows the formula.
    await link(t, '式 (2)').hover()
    await wait(t, () => !document.querySelector('.link-peek').hidden && document.querySelector('.peek-page').shadowRoot.querySelector('.katex'))
    assert.match(await t.page.textContent('.peek-title'), /公式 \(2\)/)
    await t.shot('figure-links-formula')
    await away(t)
    // Written by hand between the two, with a number that is taken: the other one makes room once this is done.
    await t.caret('中间', 2)
    await t.press('Enter')
    await t.page.keyboard.type('$$')
    await t.press('Enter')
    await t.page.keyboard.type('x=y \\tag{2')
    await t.page.waitForTimeout(150)
    assert.ok((await t.text()).includes('c=d \\tag{2}') && (await t.text()).includes('[式 (2)](#eq-2)'), await t.text())
    await t.caret('末尾', 1)
    await wait(t, () => window.__app.editor.getText().includes('c=d \\tag{3}'))
    const now = text.replace('c=d \\tag{2}', 'c=d \\tag{3}').replace('[式 (2)](#eq-2)', '[式 (3)](#eq-3)').replace('中间\n', () => '中间\n\n$$\nx=y \\tag{2}\n$$\n')
    assert.equal(await t.text(), now)
    await wait(t, () => [...document.querySelectorAll('#write .md-math-block .katex-tag')].map((x) => x.textContent.replace(/[^\d()]/g, '')).join() === '(1),(2),(3)')
    for (let i = 0; i < 20 && await t.text() !== text; i++) await t.press('Control+z')
    assert.equal(await t.text(), text)
  },
  'labels of LaTeX become numbers that every program shows': async (t) => {
    const text = '由式 \\eqref{eq:a} 得。\n\n$$\nE = mc^2 \\label{eq:a}\n$$\n\n* 星\n'
    await t.load(text)
    await t.page.locator('.menu-name', { hasText: '格式' }).click()
    await t.page.locator('.menu-item', { hasText: '公式编号换成通用写法' }).click()
    await wait(t, () => document.querySelector('.md-toast')?.textContent.includes('1 个公式的编号写成了 \\tag，1 处引用换成了链接'))
    assert.equal(await t.text(), '由[式 (1)](#eq-1) 得。\n\n$$\nE = mc^2 \\tag{1}\n$$\n\n* 星\n')
    await t.page.click('.md-toast button')
    assert.equal(await t.text(), text)
    await t.load('$$\nx \\tag{1}\n$$\n')
    await t.cmd('spellNumbers')
    await wait(t, () => document.querySelector('.md-toast')?.textContent.includes('不用换'))
  },
  'a formula that a number written by hand becomes a link to gets a portable number as well': async (t) => {
    const text = '由式 (2) 和式 \\eqref{eq:a} 得，见图 1。\n\n$$\nE = mc^2 \\label{eq:a}\n$$\n\n$$\na = b \\label{b}\n$$\n\n![通路](a.svg)\n\n* 星\n'
    const now = '由[式 (2)](#eq-2) 和[式 (1)](#eq-1) 得，见[图 1](#通路)。\n\n$$\nE = mc^2 \\tag{1}\n$$\n\n$$\na = b \\tag{2}\n$$\n\n![通路](a.svg)\n\n* 星\n'
    await t.load(text)
    await t.cmd('linkNumbers')
    await wait(t, () => /2 处换成了链接.*2 个公式的编号改写成了 \\tag/.test(document.querySelector('.md-toast')?.textContent))
    assert.equal(await t.text(), now)
    await t.page.click('.md-toast button')
    assert.equal(await t.text(), text)
    // Without a number of a formula nobody has asked for that.
    await t.load(text.replace('式 (2) 和', ''))
    await t.cmd('linkNumbers')
    assert.ok((await t.text()).includes('见[图 1](#通路)') && (await t.text()).includes('\\label{b}'))
    // What an older version had made of it.
    await t.load('由[式 (1)](#eq-eq-a) 得。\n\n$$\nE = mc^2 \\label{eq:a}\n$$\n')
    await t.cmd('linkNumbers')
    await wait(t, () => document.querySelector('.md-toast')?.textContent.includes('LaTeX'))
    await t.page.click('.md-toast button')
    await wait(t, () => window.__app.editor.getText() === '由[式 (1)](#eq-1) 得。\n\n$$\nE = mc^2 \\tag{1}\n$$\n')
  },
  'a wrong number in a link is found by proofreading': async (t) => {
    await t.load(MD.replace('见[图 2]', '见[图 7]'))
    await t.press('F7')
    await wait(t, () => [...document.querySelectorAll('.proof-row')].some((x) => x.textContent.includes('图 7')))
    await t.page.click('.proof-all [data-rule="number"]')
    await wait(t, () => window.__app.editor.getText().includes('见[图 2](#通路)'))
    await t.press('F7')
  },
  'exported pages have the places that they lead to': async (t) => {
    await t.load(MD.replace('看这里', '看[式 (1)](#eq-1)这里').replace('mc^2', 'mc^2 \\tag{1}'))
    const out = join(t.work, 'out.html')
    await t.saveTo(out)
    await t.cmd('export', 'html')
    await wait(t, () => document.querySelector('.md-toast')?.textContent.includes('已导出'))
    const page = readFileSync(out, 'utf8')
    for (const x of ['<a href="#通路">图 2</a>', '<a href="#占用">表 1</a>', '<p id="通路">', '<p id="占用" class="md-tabcaption">表 1 占用</p>', '<h2 id="后面">', '<a href="#eq-1">式 (1)</a>', '<div class="md-math-block" id="eq-1">']) assert.ok(page.includes(x), x)
  }
})
