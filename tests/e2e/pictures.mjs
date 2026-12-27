/** Pictures and aligned text stand in the editor where they stand in an exported page, however the author wrote them. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

/** Lines on white, as a program for charts draws them. */
const chart = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="100%" height="100%" fill="#fff"/><path d="M10 10V190H390M20 150L150 40L260 120L380 30" fill="none" stroke="#1f5fbf" stroke-width="5"/></svg>'
const svg = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="teal"/></svg>`
/** What the picture should measure: [distance from the left, width, height] in a text 760 wide. */
const CASES = {
  '![](big.svg)': [0, 760, 152],
  '![](small.svg)': [0, 200, 100],
  '<img src="big.svg" width="50%" />': [0, 380, 76],
  '<img src="small.svg" width="50%" />': [0, 380, 190],
  '<img src="big.svg" width="300" />': [0, 300, 60],
  '<img src="small.svg" style="width:30%" />': [0, 228, 114],
  '<img src="small.svg" style="width:120px" />': [0, 120, 60],
  '<img src="big.svg" style="max-width:20%" />': [0, 152, 30],
  '<img src="small.svg" style="zoom:50%;" />': [0, 100, 50],
  '<img src="small.svg" style="zoom:200%;" />': [0, 400, 200],
  '<img src="big.svg" style="zoom:10%;" />': [0, 300, 60],
  '<img src="small.svg" width="50%" style="zoom:50%" />': null,
  '<img src="small.svg" style="margin-left:40px" />': [40, 200, 100],
  '<img src="small.svg" align="left" />文字': [0, 200, 100],
  '<img src="small.svg" align="right" />文字': [560, 200, 100],
  '<img src="small.svg" style="float:left" />文字': [0, 200, 100],
  '<img src="small.svg" style="display:block;margin:0 auto" />': [280, 200, 100],
  '<img src="small.svg" width="50%" style="display:block;margin:0 auto" />': [190, 380, 190],
  '文字 ![](small.svg) 文字': null,
  '![](small.svg) ![](small.svg)': null,
  '<div align="center"><img src="small.svg" /></div>': [280, 200, 100],
  '<div align="center"><img src="big.svg" width="50%" /></div>': [190, 380, 76],
  '<p align="right"><img src="small.svg" /></p>': [560, 200, 100],
  '<p style="text-align:center"><img src="small.svg" /></p>': [280, 200, 100],
  '<center>图 1</center>': null,
  '<div align="right">\n\n![](small.svg)\n\n文字 **粗**\n\n</div>': [560, 200, 100],
  '<img src="small.svg" width="50%" style="display:inline" />': [0, 380, 190],
  '<img src="big.svg" style="display:inline;max-width:20%" />': [0, 152, 30],
  '<img src="small.svg" style="zoom:50%;margin-left:40px" />': [20, 100, 50],
  '<img src="small.svg" style="width:calc(50% - 10px)" />': [0, 370, 185],
  '<img src="small.svg" style="width:min(100%, 400px)" />': [0, 400, 200],
  '<img src="small.svg" style="min-width:50%" />': [0, 380, 190],
  '<img src="small.svg" width="50%" style="border:1px solid;padding:20px" />': null,
  '<img src="small.svg" width="50%;" />': [0, 380, 190],
  '<img src="small.svg" width="10%" width="90%" />': [0, 76, 38],
  '文 <img src="formula.svg" style="vertical-align:-5px" /> 字': null,
  '文 <img src="formula.svg" style="vertical-align:-0.6ex" /> 字': null,
  '文 <img src="formula.svg" style="vertical-align:baseline" /> 字': null,
  '![](free.svg)': [0, 760, 380],
  '![说明](free.svg)': [0, 760, 380],
  '文字 ![说明](free.svg) 文字': null,
  '| ![说明](free.svg) |\n| --- |\n| 一格 |': null,
  '<img src="free.svg" alt="说明" width="50%" />': [0, 380, 190],
  '<img src="free.svg" alt="说明" height="100" />': [0, 200, 100],
  '<div align="center">\n\n![说明](free.svg)\n\n</div>': [0, 760, 380],
  '- <img src="free.svg" style="max-width:300px" />': null,
  '<img src=small.svg width=100>': [0, 100, 50],
  '<img alt="a > b" src="small.svg">': [0, 200, 100],
  '<p><img src="small.svg"> 字</p>': [0, 200, 100],
  '![说明](small.svg)': [0, 200, 100],
  '![说明](chart.svg)': [0, 400, 200],
  '![](chart.svg)': [0, 400, 200],
  '文字 ![](chart.svg) 文字': null,
  '<img src="chart.svg" alt="说明" width="50%" style="display:block;margin:0 auto" />': [190, 380, 190],
  '<img src="chart.svg" alt="说明" style="zoom:50%" />': [0, 200, 100],
  '<img src="formula.svg" alt="小图下面的一段比图长得多的说明" />': [0, 40, 24],
  '<div align="center">\n\n![说明](chart.svg)\n\n</div>': [180, 400, 200],
  '- 甲\n\n  ![说明](small.svg)\n- 乙': null,
  '> ![说明](chart.svg)': null,
  '| ![说明](chart.svg) |\n| --- |\n| ![](small.svg) |': null,
  '<div align="center">\n\n## 标题\n\n- 甲\n- 乙\n\n```js\nlet a\n```\n\n</div>': null
}
const COLUMN = '#write { width: 760px !important; max-width: none !important; padding-left: 0 !important; padding-right: 0 !important; } #write > hr { clear: both; }'
const measure = `(() => {
  const root = document.querySelector('#write')
  const left = root.getBoundingClientRect().left
  const groups = []
  for (const el of root.children) {
    if (el.matches('hr, .md-hr')) groups.push([])
    else groups.at(-1)?.push(el)
  }
  return groups.slice(0, -1).map((all) => {
    const top = all[0].getBoundingClientRect().top
    const images = all.flatMap((el) => [...el.querySelectorAll('img:not(.ProseMirror-separator)')]).map((i) => { const frame = i.closest('.md-image'); const r = (frame && getComputedStyle(frame).paddingLeft !== '0px' ? frame : i).getBoundingClientRect(); return [r.left - left, r.width, r.height, r.top - top].map(Math.round) })
    return { height: Math.round(all.at(-1).getBoundingClientRect().bottom - top), images }
  })
})()`

await suite('pictures', { files: { 'a.md': 'x\n', 'big.svg': svg(3000, 600), 'small.svg': svg(200, 100), 'chart.svg': chart, 'formula.svg': svg(40, 24), 'free.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="100%" height="100%" fill="teal"/></svg>' }, open: 'a.md' }, {
  'stand where they do in an exported page': async (t) => {
    await t.page.addStyleTag({ content: COLUMN })
    await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 800))
    const names = Object.keys(CASES)
    await t.load('前面\n\n---\n\n' + names.join('\n\n---\n\n') + '\n\n---\n\n后面\n')
    await t.page.waitForFunction(() => [...document.querySelectorAll('.md-image img')].every((i) => i.complete && i.naturalWidth))
    // An SVG without a size of its own gets one when it has loaded.
    await t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const here = await t.page.evaluate(measure)
    const file = join(t.work, 'out.html')
    writeFileSync(file, (await t.page.evaluate(() => window.__app.exportHtml('html'))).replace('</head>', `<style>${COLUMN}</style></head>`))
    const there = await t.app.evaluate(async ({ BrowserWindow }, [f, m]) => {
      const w = new BrowserWindow({ width: 1100, height: 800, show: false, useContentSize: true })
      await w.loadFile(f)
      const r = await w.webContents.executeJavaScript(m)
      w.destroy()
      return r
    }, [file, measure])
    assert.equal(here.length, names.length)
    assert.equal(there.length, names.length)
    names.forEach((md, i) => {
      assert.deepEqual(here[i].images, there[i].images, md)
      assert.ok(Math.abs(here[i].height - there[i].height) <= 1, `${md}: ${here[i].height} here, ${there[i].height} exported`)
      if (CASES[md]) assert.deepEqual(here[i].images[0].slice(0, 3), CASES[md], md)
    })
  },
  'on white are printed on the paper, by day and at night, and each can be left out': async (t) => {
    const look = () => t.page.evaluate(() => [...document.querySelectorAll('#write .md-image')].map((x) => { const s = getComputedStyle(x.querySelector('img')); return `${x.classList.contains('md-on-paper')} ${s.mixBlendMode} ${s.filter !== 'none'} ${s.visibility}` }))
    const until = async (want) => { for (let i = 0; i < 80 && String(await look()) !== String(want); i++) await t.page.waitForTimeout(25); assert.deepEqual(await look(), want) }
    await t.load('![](chart.svg)\n\n![](small.svg)\n\n字\n')
    await until(['true multiply false visible', 'false normal false visible'])
    const page = (format) => t.page.evaluate((f) => window.__app.exportHtml(f), format)
    assert.equal((await page('html')).match(/class="md-image md-on-paper md-art"/g)?.length, 1)
    // The paper of a page is as white as the picture.
    assert.doesNotMatch(await page('pdf'), /class="md-image/)
    await t.page.evaluate(() => window.cinnabar.setSettings({ colorMode: 'dark' }))
    await until(['true screen true visible', 'false normal false visible'])
    assert.match(await page('image'), /class="md-image md-on-paper md-art"/)
    assert.doesNotMatch(await page('pdf'), /class="md-image/)
    // What it looks like: the ground is the paper, to the dot.
    const { x, y } = await t.page.locator('.md-image').first().boundingBox()
    const png = (await t.page.screenshot({ clip: { x: x - 20, y: y + 100, width: 40, height: 4 } })).toString('base64')
    const colours = await t.page.evaluate(async (s) => {
      const b = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob())
      const c = new OffscreenCanvas(b.width, b.height).getContext('2d'); c.drawImage(b, 0, 0)
      return [4, 24].map((at) => [...c.getImageData(at, 2, 1, 1).data].join())
    }, png)
    assert.equal(colours[0], colours[1])
    await t.page.locator('.md-image').first().click()
    await t.cmd('imageOnPaper')
    assert.equal(await t.text(), '<img src="chart.svg" alt="" style="mix-blend-mode:normal" />\n\n![](small.svg)\n\n字\n')
    await until(['false normal false visible', 'false normal false visible'])
    assert.doesNotMatch(await page('html'), /class="md-image/)
    await t.cmd('imageOnPaper')
    assert.equal(await t.text(), '![](chart.svg)\n\n![](small.svg)\n\n字\n')
    await until(['true screen true visible', 'false normal false visible'])
    // There is nothing to choose for one that is not on white.
    await t.page.locator('.md-image').nth(1).click()
    await t.cmd('imageOnPaper')
    assert.equal(await t.text(), '![](chart.svg)\n\n![](small.svg)\n\n字\n')
    await t.page.evaluate(() => window.cinnabar.setSettings({ picturesOnPaper: false }))
    await until(['false normal false visible', 'false normal false visible'])
    await t.page.evaluate(() => window.cinnabar.setSettings({ picturesOnPaper: true, colorMode: 'light' }))
  },
  'that stand alone show what their text says, numbered in order': async (t) => {
    const shown = () => t.page.evaluate(() => [...document.querySelectorAll('#write .md-image')].map((x) => {
      const s = getComputedStyle(x, '::after')
      return s.content === 'none' ? '' : (x.dataset.word ? `${x.dataset.word} ${JSON.parse(s.getPropertyValue('--figure'))}　` : '') + x.dataset.caption
    }))
    await t.load('![甲](small.svg)\n\n> - ![乙](chart.svg)\n\n![image](small.svg)\n\n![图 8 自己编号](small.svg)\n\n行内 ![丙](small.svg)\n\n![丁](small.svg)\n')
    assert.deepEqual(await shown(), ['图 1　甲', '图 2　乙', '', '图 8 自己编号', '', '图 3　丁'])
    const captions = async (format) => (await t.page.evaluate((f) => window.__app.exportHtml(f), format)).match(/(?<=class="md-caption">)[^<]*/g)
    for (const f of ['html', 'pdf']) assert.deepEqual(await captions(f), ['图 1　甲', '图 2　乙', '图 8 自己编号', '图 3　丁'], f)
    assert.equal(await captions('html-plain'), null)
    // The numbers follow, and the pictures are not drawn again for that, except in the block that moves up.
    await t.page.evaluate(() => { document.querySelectorAll('#write .md-image img').forEach((i) => { i.kept = true }) })
    await t.caret('行内', 0)
    await t.page.evaluate(() => { const { view } = window.__app.editor; view.dispatch(view.state.tr.delete(0, view.state.doc.child(0).nodeSize)) })
    assert.deepEqual(await shown(), ['图 1　乙', '', '图 8 自己编号', '', '图 2　丁'])
    assert.ok(await t.page.evaluate(() => [...document.querySelectorAll('#write .md-image img')].slice(1).every((i) => i.kept)))
    await t.press('Control+z')
    assert.deepEqual((await shown()).filter(Boolean), ['图 1　甲', '图 2　乙', '图 8 自己编号', '图 3　丁'])
    // Text beside a picture makes it a part of the line.
    await t.caret('![丁](small.svg)', 0)
    await t.page.keyboard.type('看')
    assert.equal((await shown()).at(-1), '')
    await t.press('Backspace')
    assert.equal((await shown()).at(-1), '图 3　丁')
    await t.page.evaluate(() => window.cinnabar.setSettings({ pictureCaptions: false }))
    assert.deepEqual((await shown()).filter(Boolean), [])
    assert.equal(await captions('html'), null)
    await t.page.evaluate(() => window.cinnabar.setSettings({ pictureCaptions: true }))
    assert.equal((await shown())[0], '图 1　甲')
    // No caption below a picture that is not there.
    await t.load('![甲](none.png)\n')
    await t.page.waitForSelector('.md-img-error')
    assert.doesNotMatch((await t.page.evaluate(() => getComputedStyle(document.querySelector('.md-img-error'), '::after').content)), /counter|甲/)
  },
  'stay where they are when clicked': async (t) => {
    await t.load('前面\n\n<div align="center"><img src="big.svg" width="40%" /></div>\n\n后面\n')
    const left = () => t.page.evaluate(() => Math.round(document.querySelector('.md-image').getBoundingClientRect().left))
    await t.page.waitForTimeout(100)
    const before = await left()
    await t.page.locator('.md-image').click()
    assert.ok(await t.page.locator('.md-image-src').isVisible())
    assert.equal(await left(), before)
  },
  'at the side leave their line to the text, and the keys still reach them': async (t) => {
    for (const style of ['display:block;margin:0 auto', 'float:right']) {
      await t.load(`ab\n\n<img src="small.svg" style="${style}" />\n\ncd\n`)
      await t.page.waitForFunction(() => { const i = document.querySelector('.md-image img'); return i?.complete && i.naturalWidth })
      await t.page.waitForTimeout(80)
      for (const [from, key] of [['ab', 'ArrowDown'], ['cd', 'ArrowUp'], ['cd', 'ArrowLeft']]) {
        await t.caret(from, key === 'ArrowDown' ? 2 : 0)
        await t.press(key)
        // The browser moves the caret, and the editor hears of it later.
        const there = () => t.page.evaluate(() => window.__app.editor.view.state.selection.$from.parent.textContent)
        for (let i = 0; i < 40 && !/^<img/.test(await there()); i++) await t.page.waitForTimeout(25)
        assert.match(await there(), /^<img/, `${style}: ${key} from ${from}`)
      }
    }
  },
  'a width leaves what follows alone, whatever the picture says already': async (t) => {
    const size = async (md, percent) => { await t.load(md); await t.page.waitForTimeout(60); await t.page.locator('.md-image').first().click(); await t.cmd('imageWidth', percent); return t.text() }
    assert.equal(await size('## Shot\n![s](small.svg)\n## Next\ntext\n', 50), '## Shot\n<img src="small.svg" alt="s" width="50%" />\n\n## Next\ntext\n')
    assert.equal(await size('![s](small.svg)\n**caption**\n', 50), '<img src="small.svg" alt="s" width="50%" />\\\n**caption**\n')
    assert.equal(await size('<img src="small.svg" style="max-width:300px;min-width:4px" />\n', 80), '<img src="small.svg" width="80%" />\n')
    assert.equal(await size('<img src="img\\_c.svg" width="100">\n', 0), '![](img\\\\_c.svg)\n')
    const md = await size('![File > Open](small.svg)\n', 50)
    await t.load(md)
    assert.equal(await t.page.locator('.md-image').count(), 1)
  },
  'a document cannot cover the window': async (t) => {
    await t.load('<div><img src="small.svg" style="position:fixed;inset:0;width:100vw;height:100vh;max-width:none;z-index:9999"></div>\n')
    await t.page.waitForTimeout(80)
    assert.ok(!await t.page.evaluate(() => [[200, 10], [200, innerHeight - 8]].some(([x, y]) => document.elementFromPoint(x, y)?.closest('#write'))))
  },
  'are in exported pages however their address is written': async (t) => {
    await t.load('<img src=small.svg>\n\n<img alt="a > b" src="small.svg">\n\n<div><img src="it&#39;s.svg"></div>\n')
    const pdf = await t.page.evaluate(() => window.__app.exportHtml('pdf'))
    assert.equal((pdf.match(/src="cinnabar:\/\/file\/[^"]*small\.svg"/g) ?? []).length, 2)
    assert.match(pdf, /src="cinnabar:\/\/file\/[^"]*it(?:'|%27|&#39;)s\.svg"/)
  },
  'text moved with the mouse shows its pictures': async (t) => {
    await t.load('one ![](small.svg) two\n\nthree\n\nfour\n')
    await t.page.waitForTimeout(80)
    // As ProseMirror does it on a drop: text moves while the mouse button is down.
    await t.page.locator('#write p').first().dispatchEvent('mousedown', { button: 0 })
    await t.page.evaluate(() => { const { view } = window.__app.editor; const { tr, doc } = view.state; const slice = doc.slice(1, doc.child(0).nodeSize - 1); tr.delete(1, doc.child(0).nodeSize - 1); tr.insert(tr.mapping.map(doc.content.size - 1), slice.content); view.dispatch(tr); window.dispatchEvent(new Event('drop')) })
    await t.page.waitForTimeout(60)
    assert.equal(await t.page.locator('.md-image').count(), 1)
    assert.ok(!await t.page.locator('#write').evaluate((w) => w.innerText.includes('](')))
  }
})
