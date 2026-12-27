/** Numbers by chapter: chosen in the menu, written into the document, and followed by all that speaks of them. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const svg = (w) => `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='40'><rect width='${w}' height='40' fill='%23357'/></svg>`.replaceAll(' ', '%20').replaceAll("'", '%27').replaceAll('<', '%3C').replaceAll('>', '%3E')
const flow = (a) => '```mermaid\ngraph LR\n  ' + a + ' --> 结束\n```'
const TEXT = `# 试

![总图](${svg(200)})

## 引言

${flow('读')}

图 2　复位

表 1　参数

| 名称 | 数值 |
| --- | ---: |
| 甲 | 12.5 |

$$
a=b \\tag{1}
$$

## 方法

![装置](${svg(260)})

表 2　结果

| 名称  | 数值 |
|:--|--:|
| 乙 | 3 |

见[图 3](#装置)和[表 2](#结果)，如图 2 与表 1 所示，由式 (1) 可知。

末尾
`
/** All numbers that a reader sees. */
const seen = (t) => t.page.evaluate(() => [...document.querySelectorAll('#write .md-image, #write p, #write .katex-tag')].flatMap((x) => {
  if (x.matches('.md-image')) return [`${x.dataset.word}${JSON.parse(getComputedStyle(x, '::after').getPropertyValue('--figure'))}`]
  if (x.matches('.katex-tag')) return [x.textContent.replace(/[^\d().-]/g, '')]
  const m = /^([图表]) (\S+)　/.exec(x.textContent)
  return m ? [m[1] + m[2]] : []
}).join(' '))
const until = async (t, want) => { for (let i = 0; i < 80; i++) { if (await seen(t) === want) return; await t.page.waitForTimeout(50) } assert.equal(await seen(t), want) }
const ticked = (t) => t.app.evaluate(({ Menu }) => { const find = (m) => m.items.flatMap((x) => (x.submenu ? /^(?:图表编号|Numbers of Figures)$/.test(x.label) ? x.submenu.items.filter((y) => y.checked).map((y) => y.label) : find(x.submenu) : [])); return find(Menu.getApplicationMenu()).join() })
const untilTicked = async (t, want) => { for (let i = 0; i < 60; i++) { if (want.test(await ticked(t))) return; await t.page.waitForTimeout(50) } assert.match(await ticked(t), want) }
const toast = (t) => t.page.evaluate(() => [...document.querySelectorAll('.md-toast')].at(-1)?.textContent ?? '')
const line = (t, words) => t.page.evaluate((w) => { let out = ''; window.__app.editor.view.state.doc.descendants((x) => { if (!out && x.isTextblock && x.textContent.includes(w)) out = x.textContent }); return out }, words)
const PLAIN = '图1 图2 表1 (1) 图3 表2'
const CHAPTERS = '图1-1 图1-2 表1-1 (1-1) 图2-1 表2-1'

await suite('chapters', {}, {
  'are chosen in the menu, and everything follows in one step': async (t) => {
    await t.load(TEXT)
    await until(t, PLAIN)
    await untilTicked(t, /全文连续/)
    await t.page.locator('#write p', { hasText: '末尾' }).click()
    const place = () => t.page.evaluate(() => [...document.querySelectorAll('#write h2')][1].getBoundingClientRect().top)
    const before = await place()
    await t.cmd('numbering', '-')
    await until(t, CHAPTERS)
    assert.equal(await line(t, '所示'), '见[图 2-1](#装置)和[表 2-1](#结果)，如图 1-2 与表 1-1 所示，由式 (1-1) 可知。')
    const text = await t.text()
    assert.ok(text.startsWith('---\nnumbering: 1-1\n---\n\n# 试\n'), text.slice(0, 60))
    // Only the numbers are written anew: this table keeps the look its author gave it.
    assert.ok(text.includes('| 名称  | 数值 |\n|:--|--:|\n| 乙 | 3 |'), text)
    assert.match(await toast(t), /按章编号了.*图 1-1/)
    await untilTicked(t, /图 1-1/)
    assert.ok(Math.abs(await place() - before) < 2, 'the text has moved')
    await t.press('Control+z')
    await until(t, PLAIN)
    assert.equal(await t.text(), TEXT)
    await untilTicked(t, /全文连续/)
    await t.press('Control+y')
    await until(t, CHAPTERS)
  },
  'and through the whole text again': async (t) => {
    await t.cmd('numbering', '.')
    await until(t, CHAPTERS.replaceAll('-', '.'))
    await untilTicked(t, /图 1\.1/)
    assert.equal(await line(t, '所示'), '见[图 2.1](#装置)和[表 2.1](#结果)，如图 1.2 与表 1.1 所示，由式 (1.1) 可知。')
    await t.cmd('numbering', null)
    await until(t, PLAIN)
    assert.equal(await t.text(), TEXT)
  },
  'and go on counting in each chapter, with a title for a new table': async (t) => {
    await t.cmd('numbering', '-')
    await until(t, CHAPTERS)
    await t.page.locator('#write h2').nth(1).click()
    await t.press('End')
    await t.press('Enter')
    await t.page.keyboard.type(`![新图](${svg(120)})`)
    await t.press('ArrowDown')
    await until(t, '图1-1 图1-2 表1-1 (1-1) 图2-1 图2-2 表2-1')
    assert.match(await line(t, '所示'), /^见\[图 2-2\]\(#装置\)/)
    await t.page.locator('#write p', { hasText: '末尾' }).click()
    await t.cmd('tableTitle')
    await t.page.waitForFunction(() => /先点一下要加表题/.test([...document.querySelectorAll('.md-toast')].at(-1)?.textContent ?? ''))
    await t.press('End')
    await t.press('Enter')
    await t.cmd('table')
    const dialog = t.page.locator('.md-dialog button', { hasText: /确定|插入|OK/ })
    if (await dialog.count()) await dialog.first().click()
    await t.page.waitForFunction(() => document.querySelectorAll('#write table').length === 3)
    const click = async (id) => { await t.app.evaluate(({ ipcMain }, x) => { ipcMain.removeHandler('popup-menu'); ipcMain.handle('popup-menu', (_e, items) => { globalThis.__items = items.map((y) => y.label); return x }) }, id); await t.page.locator('#write table').nth(2).locator('th, td').first().click({ button: 'right' }) }
    await click('caption')
    await t.page.waitForFunction(() => /^表 2-2/.test(window.__app.editor.view.state.selection.$head.parent.textContent))
    assert.ok((await t.app.evaluate(() => globalThis.__items)).includes('加表题'))
    await t.page.keyboard.type('新表')
    await t.page.locator('#write p', { hasText: '末尾' }).click()
    await until(t, '图1-1 图1-2 表1-1 (1-1) 图2-1 图2-2 表2-1 表2-2')
    assert.match(await t.text(), /末尾\n\n表 2-2　新表\n\n\|/)
    // It has one now.
    await click(null)
    await t.page.waitForTimeout(150)
    assert.ok(!(await t.app.evaluate(() => globalThis.__items)).includes('加表题'))
  },
  'are the same in a file that is opened again, and in an exported page': async (t) => {
    const path = join(t.work, '按章.md')
    writeFileSync(path, `---\ntitle: 甲\nnumbering: 1-1\n---\n\n` + TEXT.replace('图 2　', '图 1-2　').replace('表 1　', '表 1-1　').replace('表 2　', '表 2-1　').replace('\\tag{1}', '\\tag{1-1}').replace('[图 3]', '[图 2-1]').replace('[表 2]', '[表 2-1]').replace('如图 2 与表 1', '如图 1-2 与表 1-1').replace('式 (1)', '式 (1-1)'))
    await t.page.evaluate((p) => window.__app.openPath(p), path)
    await t.page.waitForFunction(() => window.__app.name === '按章.md')
    await until(t, CHAPTERS)
    await untilTicked(t, /图 1-1/)
    const page = join(t.work, '按章.html')
    t.saveTo(page)
    await t.cmd('export', 'html')
    for (let i = 0; i < 100; i++) { try { if (/图 2-1　装置/.test(readFileSync(page, 'utf8'))) break } catch { /* not yet */ } await t.page.waitForTimeout(100) }
    const html = readFileSync(page, 'utf8')
    for (const x of ['图 1-1　总图', '图 1-2　复位', '图 2-1　装置', '表 2-1　结果']) assert.ok(html.includes(x), x)
    assert.ok(!html.includes('numbering:'))
  },
  'titles stand close above their table and look like captions of figures': async (t) => {
    await t.load(`正文一段。\n\n表 1　参数\n\n| 名称 | 数值 |\n| --- | ---: |\n| 甲 | 12.5 |\n\n${flow('读')}\n\n图 1　复位\n\n| 没有 | 表题 |\n| --- | --- |\n| 乙 | 3 |\n\n末尾\n`)
    await t.page.waitForSelector('#write .md-preview svg')
    const look = () => t.page.evaluate(() => {
      const of = (x) => ['fontSize', 'color', 'textAlign', 'lineHeight', 'letterSpacing'].map((k) => getComputedStyle(x)[k])
      const box = (x) => { const r = x.getBoundingClientRect(); return { top: r.top, bottom: r.bottom } }
      const [title, line, [first, second]] = [document.querySelector('#write p.md-tabcaption'), document.querySelector('#write p.md-figcaption'), document.querySelectorAll('#write .md-table-fig')]
      return { title: of(title), line: of(line), words: title.textContent, at: [title.previousElementSibling, title, first, second].map(box), bare: second.className }
    })
    const x = await look()
    assert.deepEqual(x.title, x.line)
    assert.equal(x.words, '表 1　参数')
    const [before, title, table] = x.at
    assert.ok(table.top - title.bottom > 3 && table.top - title.bottom < 14, JSON.stringify(x.at))
    assert.ok(title.top - before.bottom >= 34, JSON.stringify(x.at))
    assert.ok(!x.bare.includes('md-titled'))
    // The tools stand above the title, and nothing moves for them.
    await t.page.locator('#write td', { hasText: '甲' }).click()
    await t.page.waitForSelector('.md-table-tools:not([hidden])')
    assert.deepEqual((await look()).at, x.at)
    const bar = await t.page.evaluate(() => { const r = document.querySelector('.md-table-tools').getBoundingClientRect(); return [r.top, r.bottom] })
    assert.ok(bar[1] <= title.top && bar[0] >= before.bottom - 1, JSON.stringify([bar, title, before]))
    // It keeps its looks while it is written, when the table gets another row and when it is cut in and out.
    await t.caret('表 1　参数', 6)
    await t.page.keyboard.type('一览')
    assert.equal((await look()).words, '表 1　参数一览')
    await t.page.locator('#write td', { hasText: '甲' }).click()
    await t.cmd('tableRowBelow')
    await t.page.waitForFunction(() => document.querySelectorAll('#write .md-table-fig.md-titled tr').length === 3)
    await t.cmd('tableDelete')
    await t.page.waitForFunction(() => !document.querySelector('#write .md-titled, #write .md-tabcaption'))
    await t.press('Control+z')
    await t.page.waitForFunction(() => document.querySelector('#write .md-tabcaption')?.textContent === '表 1　参数一览' && document.querySelectorAll('#write .md-titled').length === 1)
  },
  'are offered where the captions count like that and a new picture does not': async (t) => {
    await t.load(`# 试\n\n## 引言\n\n${flow('读')}\n\n图 1-1　复位\n\n空行\n\n末尾\n`)
    await t.page.waitForTimeout(400)
    await t.page.locator('#write p', { hasText: '空行' }).click()
    await t.press('End')
    await t.press('Enter')
    await t.page.keyboard.type(`![新图](${svg(120)})`)
    await t.press('ArrowDown')
    await t.page.waitForFunction(() => /这篇的图注按章编号/.test([...document.querySelectorAll('.md-toast')].at(-1)?.textContent ?? ''))
    await t.page.locator('.md-toast button', { hasText: '都按章编号' }).click()
    await until(t, '图1-1 图1-2')
    assert.match(await t.text(), /^---\nnumbering: 1-1\n---\n/)
  }
})
