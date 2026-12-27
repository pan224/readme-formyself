/** Captions of diagrams: a line below with its number in the text, counted together with the pictures. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const svg = (w) => `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='40'><rect width='${w}' height='40' fill='%23357'/></svg>`.replaceAll(' ', '%20').replaceAll("'", '%27').replaceAll('<', '%3C').replaceAll('>', '%3E')
const flow = (a) => '```mermaid\ngraph LR\n  ' + a + ' --> 结束\n```'
const wave = '```wavedrom\n{ signal: [{ name: "rst", wave: "10.1" }] }\n```'
const TEXT = `# 试

![甲甲](${svg(200)})

${wave}

图 2　复位

${flow('读')}

![乙乙](${svg(260)})

见[图 2](#复位)和图 3。

末尾
`
/** What a reader sees below each figure. */
const shown = (t) => t.page.evaluate(() => [...document.querySelectorAll('#write .md-image, #write p.md-figcaption')].map((x) => {
  if (x.localName === 'p') return x.textContent
  const s = getComputedStyle(x, '::after')
  return `${x.dataset.word} ${JSON.parse(s.getPropertyValue('--figure'))}　${x.dataset.caption}`
}))
const choose = (t, id) => t.app.evaluate(({ ipcMain }, x) => { ipcMain.removeHandler('popup-menu'); ipcMain.handle('popup-menu', (_e, items) => { globalThis.__items = items; return x }) }, id)
const offered = (t) => t.app.evaluate(() => globalThis.__items.map((x) => x.id).filter((x) => x === 'caption'))
const until = async (t, want) => { try { await t.page.waitForFunction((w) => [...document.querySelectorAll('#write p.md-figcaption')].map((x) => x.textContent).join('|') === w, want, { timeout: 4000 }) } catch { assert.equal((await t.page.evaluate(() => [...document.querySelectorAll('#write p.md-figcaption')].map((x) => x.textContent))).join('|'), want) } }
const drawings = (t, count) => t.page.waitForFunction((c) => document.querySelectorAll('#write .md-preview svg').length === c, count)

await suite('captions', {}, {
  'a line below a diagram counts with the pictures and looks like their captions': async (t) => {
    await t.load(TEXT)
    await drawings(t, 2)
    assert.deepEqual(await shown(t), ['图 1　甲甲', '图 2　复位', '图 3　乙乙'])
    const look = await t.page.evaluate(() => {
      const of = (s) => ['fontSize', 'color', 'textAlign', 'lineHeight', 'letterSpacing'].map((k) => s[k])
      const [line, box] = [document.querySelector('#write p.md-figcaption'), document.querySelector('#write .md-has-preview, #write .md-fences')]
      const [svg, words] = [document.querySelector('#write .md-preview svg').getBoundingClientRect(), document.createRange()]
      words.selectNodeContents(line)
      const w = words.getBoundingClientRect()
      return { line: of(getComputedStyle(line)), picture: of(getComputedStyle(document.querySelector('#write .md-image'), '::after')), gap: w.top - svg.bottom, off: (w.left + w.right - svg.left - svg.right) / 2, box: !!box }
    })
    assert.deepEqual(look.line, look.picture)
    assert.ok(look.gap > 0 && look.gap < 40 && Math.abs(look.off) < 2, JSON.stringify(look))
  },
  'a right click puts one below, with its number, and those behind go on': async (t) => {
    await choose(t, 'caption')
    await t.page.locator('#write .md-preview svg').nth(1).click({ button: 'right' })
    await until(t, '图 2　复位|图 3　')
    await t.page.keyboard.type('读出过程')
    await until(t, '图 2　复位|图 3　读出过程')
    assert.deepEqual(await shown(t), ['图 1　甲甲', '图 2　复位', '图 3　读出过程', '图 4　乙乙'])
    assert.match(await t.text(), /```\n\n图 3　读出过程\n\n!\[乙乙\]/)
    // It has one now.
    await choose(t, null)
    await t.page.locator('#write .md-preview svg').nth(1).click({ button: 'right' })
    await t.page.waitForFunction(() => true)
    assert.deepEqual(await offered(t), [])
    // By the menu the caret goes there.
    await t.page.locator('#write p', { hasText: '末尾' }).click()
    await t.cmd('diagramCaption')
    await t.page.waitForFunction(() => /先点一下/.test(document.querySelector('.md-toast')?.textContent ?? ''))
  },
  'a picture put in before them moves their numbers and the links in one step, and an undo takes all of it back': async (t) => {
    const before = await t.text()
    await t.page.locator('#write h1').click()
    await t.press('End')
    await t.press('Enter')
    await t.page.keyboard.type(`![新图](${svg(120)})`)
    await until(t, '图 3　复位|图 4　读出过程')
    assert.match(await t.text(), /见\[图 3\]\(#复位\)和图 3。/)
    assert.match(await t.text(), /图 3　复位/)
    for (let i = 0; i < 12 && await t.text() !== before; i++) await t.press('Control+z')
    assert.equal(await t.text(), before)
  },
  'the outline and the list behind two brackets have it once': async (t) => {
    const list = await t.page.evaluate(() => [window.__app.editor.things().filter((x) => x.kind === 'figure').map((x) => `${x.number} ${x.text}`), window.__app.editor.references().map((x) => `${x.label} ${x.detail}`)])
    assert.deepEqual(list, [['图 1 甲甲', '图 2 复位', '图 3 读出过程', '图 4 乙乙'], ['图 1 甲甲', '图 2 复位', '图 3 读出过程', '图 4 乙乙']])
  },
  'nothing moves while a sentence is written below a diagram': async (t) => {
    await t.load(TEXT.replace('图 2　复位', '下面').replace('见[图 2](#复位)和图 3。', ''))
    await drawings(t, 2)
    await t.page.locator('#write p', { hasText: '下面' }).dblclick()
    const at = () => t.page.evaluate(() => document.querySelectorAll('#write .md-image')[1].closest('p').style.getPropertyValue('--figure').replaceAll('"', '') + document.querySelectorAll('p.md-figcaption').length)
    for (const c of '图 7 复位') {
      await t.page.keyboard.type(c)
      assert.equal(await at(), '20')
      // The page may be drawn anew at any moment.
      await t.page.evaluate(() => window.__app.editor.refresh())
      assert.equal(await at(), '20')
    }
    await t.page.locator('#write p', { hasText: '末尾' }).click()
    await until(t, '图 2 复位')
    assert.equal(await at(), '31')
  },
  'exports have it, and say the same numbers': async (t) => {
    await t.load(TEXT)
    await drawings(t, 2)
    const out = join(t.work, 'out.html')
    await t.saveTo(out)
    await t.cmd('export', 'html')
    await t.page.waitForFunction(() => document.querySelector('.md-toast')?.textContent.includes('已导出'))
    const page = readFileSync(out, 'utf8')
    assert.match(page, /<p class="md-figcaption">图 2　复位<\/p>/)
    assert.match(page, /图 3　乙乙/)
    assert.match(page, /<a href="#复位">图 2<\/a>/)
    assert.match(page, /id="复位"/)
  },
  'a wrong number is found by proofreading and put right': async (t) => {
    await t.load(TEXT.replace('图 2　复位', '图 5　复位'))
    await drawings(t, 2)
    assert.deepEqual(await shown(t), ['图 1　甲甲', '图 5　复位', '图 3　乙乙'])
    const issue = await t.page.evaluate(() => window.__app.editor.issues(new Map()).filter((x) => x.rule === 'number').map((x) => [x.text, x.now]))
    assert.deepEqual(issue, [['图 5', '图 2']])
    await t.press('F7')
    await t.page.click('.proof-all [data-rule="number"]')
    await until(t, '图 2　复位')
    assert.match(await t.text(), /见\[图 2\]\(#复位\)和图 3。/)
    await t.press('F7')
  }
})
