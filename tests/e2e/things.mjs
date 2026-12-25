/** Beside the outline: the pictures, tables, formulas and open tasks of the document. */
import { deflateSync } from 'node:zlib'
import { assert, suite } from './harness.mjs'

const png = () => {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = c & 1 ? c >>> 1 ^ 0xedb88320 : c >>> 1 } return ~c >>> 0 }
  const part = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(8 + body.length); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), out.length - 4); return out }
  const [w, h] = [120, 80]
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, (_, x) => Buffer.from(x % 20 < 10 ? [60, 110, 160] : [235, 240, 245])))])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(Buffer.concat(Array(h).fill(row)))), part('IEND', Buffer.alloc(0))])
}
const fill = '一段文字。\n\n'.repeat(12)
const MD = `# 滤波\n\n${fill}![滤波前后](a.png)\n\n![](没有.png)\n\n## 模型\n\n${fill}$$\n\\hat{x}_k = A\\hat{x}_{k-1} + B u_k \\label{eq:x}\n$$\n\n$$\n\\begin{align}\nK &= \\frac{P}{P+R} \\\\\nP &= (1-K)P\n\\end{align}\n$$\n\n$$\n\\bad{\n$$\n\n` +
  `表 1　噪声参数\n\n| 参数 | 值 |\n| --- | ---: |\n| Q | 0.01 |\n| R | 1 |\n\n- [ ] 补一条曲线\n- [x] 写完推导\n\n## 实现\n\n${fill}\`\`\`mermaid\ngraph LR\n  A[采样] --> B[滤波]\n\`\`\`\n\n- [ ] 量一下 **延迟**\n\n${fill}`

const kinds = (t) => t.page.evaluate(() => [...document.querySelectorAll('.outline-kinds:not([hidden]) button')].map((x) => x.textContent + (x.classList.contains('active') ? '*' : '')))
const rows = (t) => t.page.evaluate(() => [...document.querySelectorAll('#sidebar-content > *')].map((x) => (x.matches('.article-group') ? '§' : '') + x.innerText.replace(/\s+/g, ' ').trim()))
const choose = (t, name) => t.page.locator('.outline-kinds button', { hasText: name }).click()
const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 5000 })
/** The block that is pointed at, once it is in view. */
const inView = (t, sel, nth = 0) => wait(t, ([s, i]) => { const r = document.querySelectorAll('#write ' + s)[i].getBoundingClientRect(), c = document.getElementById('content').getBoundingClientRect(); return r.top >= c.top && r.bottom <= c.bottom }, [sel, nth])

await suite('things', { open: 'a.md', files: { 'a.md': MD, 'b.md': '# 只有标题\n\n字\n', 'a.png': png() }, settings: { sidebarVisible: true, sidebarMode: 'outline' } }, {
  'have small tabs of their own': async (t) => {
    await wait(t, () => document.querySelectorAll('.outline-kinds button').length === 5)
    assert.deepEqual(await kinds(t), ['标题*', '图3', '表1', '公式3', '待办2'])
    assert.deepEqual(await rows(t), ['滤波', '模型', '实现'])
    await choose(t, '图')
    assert.deepEqual(await rows(t), ['§滤波', '图 1 滤波前后', '图 2 没有.png', '§实现', '图 1 采样、滤波'])
    await wait(t, () => document.querySelector('.thing-picture img')?.naturalWidth === 120 && document.querySelectorAll('.thing-picture .icon').length === 2)
    await t.shot('things-figures')
    await choose(t, '公式')
    await wait(t, () => document.querySelectorAll('.thing-math .katex').length === 2)
    assert.equal(await t.page.evaluate(() => [...document.querySelectorAll('.thing-number')].map((x) => x.textContent).join()), '(1),(2)–(3)')
    const formulas = await rows(t)
    assert.deepEqual([formulas.length, formulas[0], formulas[3]], [4, '§模型', '公式 3 \\bad{'])
    assert.deepEqual(formulas.slice(1, 3).map((x) => x.slice(0, 4)), ['公式 1', '公式 2'])
    await t.shot('things-formulas')
    await choose(t, '待办')
    assert.deepEqual(await rows(t), ['§模型', '补一条曲线', '§实现', '量一下 延迟'])
    await choose(t, '表')
    assert.deepEqual(await rows(t), ['§模型', '表 1 噪声参数'])
  },
  'lead to their place': async (t) => {
    const at = () => t.page.evaluate(() => window.__app.editor.view.state.selection.from)
    const before = await at()
    await choose(t, '图')
    await t.page.locator('.thing').nth(2).click()
    await inView(t, '.md-fences')
    await t.page.locator('.thing').first().click()
    await inView(t, '.md-image')
    await choose(t, '公式')
    await t.page.locator('.thing').nth(1).click()
    await inView(t, '.md-math-block', 1)
    // Nothing is opened for editing, and the caret stays.
    assert.equal(await at(), before)
    assert.equal(await t.page.locator('.md-math-block.md-editing').count(), 0)
    // To a task it goes along.
    await choose(t, '待办')
    await t.page.locator('.thing').last().click()
    await inView(t, 'li', 2)
    await t.type('！')
    assert.match(await t.text(), /- \[ \] 量一下 \*\*延迟！?\*\*！?\n/)
    await t.press('Control+z')
    assert.equal(await t.text(), MD)
  },
  'follow the text': async (t) => {
    await t.page.locator('#write li input').first().click()
    await wait(t, () => document.querySelector('.outline-kinds .active').textContent === '待办1')
    assert.deepEqual(await rows(t), ['§实现', '量一下 延迟'])
    await t.page.locator('#write li input').last().click()
    // Without any left the headings are listed, and what was chosen comes back with the next one.
    await wait(t, () => document.querySelector('.outline-kinds .active').textContent === '标题')
    assert.deepEqual(await rows(t), ['滤波', '模型', '实现'])
    await t.press('Control+z')
    await wait(t, () => document.querySelector('.outline-kinds .active').textContent === '待办1')
    // A document that has none of them has no tabs either.
    await t.load('# 只有标题\n\n字\n')
    await wait(t, () => document.querySelector('.outline-kinds').hidden)
    assert.deepEqual(await rows(t), ['只有标题'])
    await t.load(MD)
    await wait(t, () => document.querySelector('.outline-kinds .active').textContent === '待办2')
    await t.cmd('fileTree')
    assert.ok(await t.page.evaluate(() => document.querySelector('.outline-kinds').hidden))
    await t.cmd('outline')
    assert.deepEqual(await rows(t), ['§模型', '补一条曲线', '§实现', '量一下 延迟'])
  },
  'in source mode as well': async (t) => {
    await t.cmd('sourceMode')
    await choose(t, '公式')
    await t.page.locator('.thing').nth(1).click()
    const line = () => t.page.evaluate(() => { const s = window.__app.editor.source.state; return s.doc.lineAt(s.selection.main.head).number })
    const text = MD.split('\n')
    assert.equal(await line(), text.indexOf('\\begin{align}'))
    // Clicked right after the text above has changed.
    await t.page.evaluate(() => { const s = window.__app.editor.source; s.dispatch({ changes: { from: 0, insert: '\n\n\n' } }) })
    await t.page.locator('.thing').nth(1).click()
    assert.equal(await line(), text.indexOf('\\begin{align}') + 3)
    await choose(t, '待办')
    await t.page.locator('.thing').last().click()
    assert.equal(await line(), text.findIndex((x) => x.includes('量一下')) + 4)
    await t.cmd('sourceMode')
  },
  'are counted within their chapter, beside the number in the text': async (t) => {
    const table = (title) => `${title}\n\n| 参数 | 值 |\n| --- | --- |\n| Q | 1 |\n\n`
    await t.load(`![总览](a.png)\n\n# 滤波\n\n![滤波前后](a.png)\n\n![图 9-2 旧的编号](a.png)\n\n${table('表 1 噪声参数')}# 模型\n\n![框图](a.png)\n\n${table('表 2 时间参数')}${table('字')}$$\na=b \\label{x}\n$$\n\n$$\nc=d\n$$\n`)
    await choose(t, '图')
    await wait(t, () => document.querySelectorAll('.thing-figure').length === 4)
    assert.deepEqual(await rows(t), ['图 1 总览', '§滤波', '图 1 文中图 2 滤波前后', '图 2 文中图 9-2 旧的编号', '§模型', '图 1 文中图 3 框图'])
    assert.equal(await t.page.locator('.thing').last().getAttribute('title'), '模型 图 1　框图　文中图 3')
    await wait(t, () => [...document.querySelectorAll('.thing-picture img')].every((x) => x.naturalWidth))
    await t.shot('things-chapters')
    await choose(t, '表')
    assert.deepEqual(await rows(t), ['§滤波', '表 1 噪声参数', '§模型', '表 1 文中表 2 时间参数', '表 2 参数、值'])
    await t.shot('things-tables')
    // One that has no number in the text has a name here all the same.
    await choose(t, '公式')
    await wait(t, () => document.querySelectorAll('.thing-math .katex').length === 2)
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('.thing-name')].map((x) => [...x.children].map((y) => y.textContent).join(' '))), ['公式 1 (1)', '公式 2'])
    await t.shot('things-numbered')
    await t.load(MD)
  },
  'can be reached by keyboard': async (t) => {
    await t.page.locator('.outline-kinds button').first().focus()
    await t.press('Tab')
    await t.press('Enter')
    await wait(t, () => document.querySelector('.outline-kinds .active').textContent.startsWith('图') && document.activeElement.matches('.outline-kinds .active'))
    // On to the list, past the other tabs.
    for (let i = 0; i < 4; i++) await t.press('Tab')
    assert.equal(await t.page.evaluate(() => document.activeElement.className), 'outline-item thing thing-figure')
    await t.press('ArrowDown')
    await t.press('ArrowDown')
    await t.press('Enter')
    await inView(t, '.md-fences')
  }
})
