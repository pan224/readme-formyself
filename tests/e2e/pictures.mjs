/** Pictures and aligned text stand in the editor where they stand in an exported page, however the author wrote them. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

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
    const images = all.flatMap((el) => [...el.querySelectorAll('img:not(.ProseMirror-separator)')]).map((i) => { const r = i.getBoundingClientRect(); return [r.left - left, r.width, r.height, r.top - top].map(Math.round) })
    return { height: Math.round(all.at(-1).getBoundingClientRect().bottom - top), images }
  })
})()`

await suite('pictures', { files: { 'a.md': 'x\n', 'big.svg': svg(3000, 600), 'small.svg': svg(200, 100) }, open: 'a.md' }, {
  'stand where they do in an exported page': async (t) => {
    await t.page.addStyleTag({ content: COLUMN })
    await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 800))
    const names = Object.keys(CASES)
    await t.load('前面\n\n---\n\n' + names.join('\n\n---\n\n') + '\n\n---\n\n后面\n')
    await t.page.waitForFunction(() => [...document.querySelectorAll('.md-image img')].every((i) => i.complete && i.naturalWidth))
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
  'stay where they are when clicked': async (t) => {
    await t.load('前面\n\n<div align="center"><img src="big.svg" width="40%" /></div>\n\n后面\n')
    const left = () => t.page.evaluate(() => Math.round(document.querySelector('.md-image').getBoundingClientRect().left))
    await t.page.waitForTimeout(100)
    const before = await left()
    await t.page.locator('.md-image').click()
    assert.ok(await t.page.locator('.md-image-src').isVisible())
    assert.equal(await left(), before)
  }
})
