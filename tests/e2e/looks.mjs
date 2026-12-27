/** What the eye notices first: colours that fit the paper, words that fit their frame, lists that begin where they should. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, start, suite } from './harness.mjs'

const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 8000 })
const theme = async (t, id) => { await t.cmd('theme', id); await until(t, (x) => document.querySelectorAll('#theme').length === 1 && document.getElementById('theme').dataset.id === x && window.__app.themeDark === document.documentElement.classList.contains('dark-paper'), id) }
const open = async (t, name) => { await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, name)); await until(t, (n) => window.__app.name === n, name) }
const luminance = `(c) => { const [r, g, b] = c.match(/[\\d.]+/g).map(Number).map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b }`

const fence = (code) => '```mermaid\n' + code + '\n```\n\n'
const diagrams = '# 图\n\n' + fence('classDiagram\n  class Filter {\n    +float quaternion[4]\n    +predict(float dt)\n  }') + fence('stateDiagram-v2\n  空闲 --> 运行: 启动') + fence("%%{init: {'theme': 'forest'}}%%\nflowchart LR\n  A --> B")
const long = '这一行前面有很长的一段话，长到侧边栏里根本放不下，所以找到的那个词必须自己先露面，这个词就是协方差矩阵，后面还有一些别的话。'

await suite('looks', { files: { 'diagrams.md': diagrams, 'math.md': '行内 $a_1 + b_1 * c * d$ 与 *斜体* 和 价格 $5 到 $6_a_。\n\n$$\n\\hat{x}_{k} = \\hat{f}_{k} * g_{k} * h\n$$\n\n> $$\n> \\hat{y}_{1} + \\hat{y}_{2}\n> $$\n> *引用*\n\n_最后_\n', 'long.md': `# long 的标题\n\n${long}\n`, 'a.md': '# 甲\n\n滤波一次，滤波两次，再滤波。\n' }, open: 'a.md' }, {
  'words in diagrams fit into their boxes, which have the colours of the page': async (t) => {
    await open(t, 'diagrams.md')
    await until(t, () => document.querySelectorAll('#write svg[id^=mermaid]').length === 3)
    const boxes = () => t.page.evaluate(() => {
      const [cls, state, own] = document.querySelectorAll('#write svg[id^=mermaid]')
      const fill = (svg) => getComputedStyle(svg.querySelector('.node rect')).fill
      const right = (sel) => Math.max(...[...cls.querySelectorAll(sel)].map((x) => x.getBoundingClientRect().right))
      const probe = document.createElement('i')
      probe.style.color = 'var(--code-bg-color)'
      document.body.append(probe)
      const paper = getComputedStyle(probe).color
      probe.remove()
      return { over: right('.node text') - right('.node rect, .node path, .node polygon'), words: cls.querySelectorAll('.node text').length, state: fill(state), paper, own: fill(own) }
    })
    for (const id of ['xuetao', 'beita', 'sujian']) {
      await theme(t, id)
      await until(t, () => document.querySelectorAll('#write svg[id^=mermaid]').length === 3)
      const b = await boxes()
      assert.ok(b.words >= 3 && b.over < 0, `${id}: words end ${b.over}px beyond the frame`)
      assert.equal(b.state, b.paper, id)
      // A theme the author has asked for stays.
      assert.notEqual(b.own, b.paper, id)
    }
    await t.shot('diagrams')
  },
  'what was found can be read on dark paper, and is counted before one of them is chosen': async (t) => {
    await open(t, 'a.md')
    await theme(t, 'beita')
    await t.press('Control+f')
    await t.page.locator('#find-bar input').first().fill('滤波')
    await until(t, () => document.querySelectorAll('#write .ProseMirror-search-match').length >= 3)
    const ratios = await t.page.evaluate((lum) => {
      const l = eval(lum)
      return [...document.querySelectorAll('#write .ProseMirror-search-match, #write .ProseMirror-active-search-match')].map((x) => { const s = getComputedStyle(x); const [hi, lo] = [l(s.color), l(s.backgroundColor)].sort((a, b) => b - a); return (hi + .05) / (lo + .05) })
    }, luminance)
    assert.ok(ratios.every((r) => r >= 7), ratios.join(', '))
    const counted = () => t.page.evaluate(() => [document.querySelector('.find-count').textContent, !!document.querySelector('#write .ProseMirror-active-search-match')])
    const [text, chosen] = await counted()
    assert.equal(text, chosen ? '1/3' : '3 处')
    await t.shot('find-dark')
    await t.press('Escape')
    await theme(t, 'sujian')
  },
  'the side bar shows what the search has found, and no title twice': async (t) => {
    await t.page.evaluate(() => window.cinnabar.setSettings({ sidebarVisible: true, fileView: 'list' }))
    await t.cmd('fileList')
    await until(t, () => document.querySelectorAll('.article').length === 4)
    const texts = await t.page.evaluate(() => [...document.querySelectorAll('.article')].map((x) => [x.querySelector('.article-title').textContent, x.querySelector('.article-text').textContent]))
    assert.ok(texts.find(([title]) => title === 'long')[1].startsWith('的标题'), JSON.stringify(texts))
    await t.cmd('searchFiles')
    await t.page.locator('.search-input input').fill('协方差')
    await until(t, () => document.querySelectorAll('.search-hit mark').length === 1)
    const seen = await t.page.evaluate(() => { const m = document.querySelector('.search-hit mark').getBoundingClientRect(); const row = document.querySelector('.search-hit').getBoundingClientRect(); return m.right <= row.right && m.left >= row.left })
    assert.ok(seen, 'the word is within the row')
    await t.shot('search-folder')
    await t.page.evaluate(() => window.cinnabar.setSettings({ sidebarVisible: false, fileView: 'tree' }))
  },
  'formulas are no emphasis in source mode': async (t) => {
    await open(t, 'math.md')
    await t.cmd('sourceMode')
    // The colours come piece by piece.
    await until(t, () => [...document.querySelectorAll('.source-mode .cm-em')].some((x) => x.textContent.includes('最后')))
    const italic = await t.page.evaluate(() => [...document.querySelectorAll('.source-mode .cm-em')].map((x) => x.textContent).join(''))
    assert.equal(italic.replace(/[*_]/g, ''), '斜体引用最后')
    await t.cmd('sourceMode')
    await until(t, () => !window.__app.editor.source)
  },
  'a page of the preferences begins at its top': async (t) => {
    const [prefs] = await Promise.all([t.app.waitForEvent('window'), t.press('Control+,')])
    await prefs.waitForSelector('#prefs-nav button')
    const pages = prefs.locator('#prefs-nav button')
    const left = () => prefs.evaluate(() => Math.round(document.querySelector('#prefs-body h3').getBoundingClientRect().left + document.querySelector('#prefs-body').clientWidth))
    const lefts = new Set()
    for (let i = 0; i < await pages.count(); i++) {
      await pages.nth(i).click()
      assert.equal(await prefs.evaluate(() => document.getElementById('prefs-body').scrollTop), 0)
      lefts.add(await left())
      await prefs.evaluate(() => { document.getElementById('prefs-body').scrollTop = 200 })
    }
    assert.equal(lefts.size, 1, 'nothing moves sideways: ' + [...lefts].join(', '))
    await prefs.close()
  },
  'numbers meet at the decimal point, here and in exported pages': async (t) => {
    const md = '| 量 | 取值 |\n| --- | ---: |\n| 甲 | 0.0038 |\n| 乙 | 2.1 |\n| 丙 | **175** |\n| 丁 | 9.80665 |\n| 戊 | — |\n'
    await t.load(md)
    /** How far the points are from the edge of their cell, and whether each number is in one line. */
    const points = `(() => [...document.querySelectorAll('#write td:nth-child(2)')].map((td) => {
      const walk = document.createTreeWalker(td, NodeFilter.SHOW_TEXT)
      let at = null
      for (let x; (x = walk.nextNode());) { if (!x.data.trim()) continue; const r = document.createRange(), i = x.data.indexOf('.'); r.setStart(x, i < 0 ? 0 : i); r.setEnd(x, i < 0 ? x.length : i + 1); const b = r.getBoundingClientRect(); if (!b.width) continue; at = i < 0 ? b.right : b.left; if (r.getClientRects().length > 1) at = NaN }
      return Math.round((td.getBoundingClientRect().right - at) * 2) / 2
    }))()`
    for (const id of ['sujian', 'dengxia', 'xuetao']) {
      await theme(t, id)
      await t.page.waitForTimeout(120)
      const [a, b, , d, dash] = await t.page.evaluate(points)
      const whole = (await t.page.evaluate(points))[2]
      for (const x of [b, whole, d]) assert.ok(Math.abs(x - a) <= 1, `${id}: ${[a, b, whole, d]}`)
      assert.ok(a > dash + 20, `${id}: ${a} ${dash}`)
      const file = join(t.work, 'numbers.html')
      writeFileSync(file, await t.page.evaluate(() => window.__app.exportHtml('html')))
      const there = await t.app.evaluate(async ({ BrowserWindow }, [f, m]) => { const w = new BrowserWindow({ width: 1100, height: 800, show: false }); await w.loadFile(f); const r = await w.webContents.executeJavaScript(m); w.destroy(); return r }, [file, points])
      for (const x of there.slice(1, 4)) assert.ok(Math.abs(x - there[0]) <= 1, `${id}, exported: ${there}`)
    }
    // While a number is being written the others make room for it.
    await t.caret('2.1', 3)
    await t.type('234567')
    const now = await t.page.evaluate(points)
    for (const x of now.slice(1, 4)) assert.ok(Math.abs(x - now[0]) <= 1, String(now))
    assert.match(await t.text(), /\| +2\.1234567 \|/)
    await theme(t, 'sujian')
  },
  'a number that has changed in a table stays in one piece in an earlier version': async (t) => {
    writeFileSync(join(t.work, 'table.md'), '# 表\n\n| 名称 | 数值 | 说明 |\n| --- | --- | --- |\n| 甲 | 1024.55 | 这里是一段比较长的说明文字，会把别的列挤得很窄，一直写到这一行放不下为止，再多写一点才好 |\n')
    await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(800, 700))
    await open(t, 'table.md')
    await t.page.evaluate(() => { const v = window.__app.editor.view; let at = 0; v.state.doc.descendants((n, p) => { if (n.isText && n.text === '1024.55') at = p }); v.dispatch(v.state.tr.insertText('2048.77', at, at + 7)) })
    await t.cmd('save')
    await until(t, () => !window.__app.dirty)
    await t.cmd('history')
    await until(t, () => document.querySelectorAll('.history-list button').length === 2)
    await t.page.locator('.history-list button').nth(1).click()
    await until(t, () => window.__app.version && document.querySelector('#write td'))
    await t.page.waitForTimeout(100)
    const cell = await t.page.evaluate(() => { const td = [...document.querySelectorAll('#write td')].find((x) => x.textContent.includes('1024')); const r = document.createRange(); r.selectNodeContents(td); const rects = [...r.getClientRects()].filter((x) => x.width > 1); return { text: td.textContent, tops: rects.map((x) => Math.round(x.top * 10) / 10), line: rects[0].height, width: td.clientWidth } })
    assert.match(cell.text, /2048/)
    assert.ok(Math.max(...cell.tops) - Math.min(...cell.tops) < cell.line / 2, JSON.stringify(cell))
    await t.shot('table-version')
  },
  'the columns of a very long table wait for a pause in typing, those of others follow at once': async (t) => {
    const table = (rows) => `| 甲 | 乙 |\n| --- | --- |\n${Array.from({ length: rows }, (_x, i) => `| 第${i}行 | 值${i} |`).join('\n')}\n`
    const width = () => t.page.evaluate(() => Math.round(document.querySelector('#write td').getBoundingClientRect().width))
    for (const [rows, waits] of [[230, true], [20, false]]) {
      await t.load(table(rows))
      const before = await width()
      await t.caret('第1行', 3)
      await t.type('写得比别的都长')
      const typing = await width()
      assert.equal(typing === before, waits, `${rows} rows: ${before} ${typing}`)
      await until(t, () => !document.querySelector('#write table').style.tableLayout)
      assert.ok(await width() > before)
      // Nothing of it stays in the page or gets into the text.
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('#write td[style*=contain], #write th[style*="width:"]').length), 0)
      assert.match(await t.text(), /第1行写得比别的都长/)
    }
  },
  'lists of forty levels are no wider than the page': async (t) => {
    await t.load('# 深\n\n' + Array.from({ length: 40 }, (_x, i) => '  '.repeat(i) + `- 第 ${i + 1} 层`).join('\n') + '\n')
    const [wide, room, steps] = await t.page.evaluate(() => { const c = document.getElementById('content'); const x = [...document.querySelectorAll('#write li > p')].map((p) => p.getBoundingClientRect().left); return [c.scrollWidth, c.clientWidth, x.slice(1).map((l, i) => Math.round(l - x[i]))] })
    assert.equal(wide, room)
    assert.ok(steps.slice(0, 7).every((x) => x === 30) && steps.every((x) => x > 0), String(steps))
    await t.shot('deep-list')
  }
})
