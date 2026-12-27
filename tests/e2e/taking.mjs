/** Diagrams, formulas and tables as pictures: what is taken along looks like the page, stands on white and needs nothing of the app. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const fence = (code, lang) => '```' + lang + '\n' + code + '\n```\n'
const WAVE = `{ signal: [
  { name: "时钟", wave: "p...", node: "..A" }, { name: "D<sub>in</sub>", wave: "x3.4", node: ".B.c", data: ["甲", "a < b"] }, { name: "en", wave: "01|." }
], edge: ["B~>A 建立"], config: { hbounds: [0, 3] } }`
const TIMED = `{ signal: [ { name: "CLK", wave: "p...." }, { name: "DIN", wave: "x=x=x", times: [3, 6.2, 13, 16.2], data: ["D0", "D1"] } ],
timing: [{ name: "tSU", text: "建立时间", from: "DIN edge 1", to: "CLK rise 2", min: 1.5 }], highlight: [{ from: "15ns", text: "采样" }], zoom: ["2ns", "7ns"], config: { cycle: "5ns" }, head: { time: true } }`
const FLOW = 'graph LR\n  A["采样（1 kHz）"] -->|够了| B{"大于 0？"}\n  B -.-> C([结束])\n  subgraph 一组\n    A\n  end'
const SEQUENCE = 'sequenceDiagram\n  participant 主机\n  主机->>从机: 请求\n  Note over 主机,从机: 等一等\n  从机-->>主机: 应答'
const OLD = 'st=>start: 开始\nop=>operation: 做事\ncond=>condition: 好了?\ne=>end: 结束\nst->op->cond\ncond(yes)->e\ncond(no)->op'
const TEXT = `# 试

${fence(WAVE, 'wavedrom')}
${fence(TIMED, 'wavedrom')}
${fence(FLOW, 'mermaid')}
${fence(SEQUENCE, 'mermaid')}
${fence(OLD, 'flow')}
$$
\\int_0^1 \\frac{\\sqrt{x}}{2}\\,dx \\tag{7}
$$

表 1 几个数

| 名称 | 值 |
| :--- | ---: |
| 甲 | 1.5 |
| 乙 | 20 |
`
const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 8000 })
const choose = (t, id) => t.app.evaluate(({ ipcMain }, x) => { ipcMain.removeHandler('popup-menu'); ipcMain.handle('popup-menu', (_e, items) => { globalThis.__items = items; return x }) }, id)
const offered = (t) => t.app.evaluate(() => globalThis.__items.filter((x) => /^take:/.test(x.id ?? '')).map((x) => x.label))
const DRAWING = (i) => `#write .md-fences:nth-of-type(n) >> nth=${i} >> .md-preview svg >> nth=0`
const load = async (t) => { await t.load('甲'); await t.load(TEXT); await wait(t, () => document.querySelectorAll('#write .md-fences .md-preview > svg, #write .md-fences .md-preview > * > svg').length === 5) }
const told = (t) => wait(t, () => /复制为图片|已存到/.test(document.querySelector('.md-toast')?.textContent ?? ''))
const right = async (t, where, id) => {
  await t.page.evaluate(() => document.querySelector('.md-toast')?.remove())
  await choose(t, id)
  await t.page.locator(where).scrollIntoViewIfNeeded()
  await t.page.locator(where).click({ button: 'right' })
  await told(t)
}
const save = async (t, where, name) => { const path = join(t.work, name); await t.saveTo(path); await right(t, where, 'take:file'); assert.ok(existsSync(path), name); return readFileSync(path) }
/** Size of a PNG, its points for each metre, and how far the ink is from the edges. */
const look = (t, png) => t.page.evaluate(async (data) => {
  const img = new Image()
  img.src = 'data:image/png;base64,' + data
  await img.decode()
  const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext('2d')
  c.drawImage(img, 0, 0)
  const { data: d, width, height } = c.getImageData(0, 0, img.naturalWidth, img.naturalHeight)
  let [x0, y0, x1, y1, dark] = [width, height, 0, 0, 0]
  for (let i = 0; i < d.length; i += 4) if (d[i] < 255 || d[i + 1] < 255 || d[i + 2] < 255) { const [x, y] = [i / 4 % width, Math.floor(i / 4 / width)]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); if (d[i] + d[i + 1] + d[i + 2] < 300) dark++ }
  return { width, height, edges: [x0, y0, width - 1 - x1, height - 1 - y1], dark: dark / (width * height), clear: d[3] }
}, png.toString('base64'))
/** How different two pictures are where there is ink: 0 is not at all. */
const differs = (t, png, svg) => t.page.evaluate(async ([a, b]) => {
  const ink = async (src, scale) => {
    const img = new Image()
    img.src = src
    await img.decode()
    const [w, h] = [Math.round(img.naturalWidth * scale), Math.round(img.naturalHeight * scale)]
    const c = new OffscreenCanvas(w, h).getContext('2d')
    c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.drawImage(img, 0, 0, w, h)
    const { data } = c.getImageData(0, 0, w, h)
    let [x0, y0, x1, y1] = [w, h, 0, 0]
    for (let i = 0; i < data.length; i += 4) if (data[i] < 250 || data[i + 1] < 250 || data[i + 2] < 250) { const [x, y] = [i / 4 % w, Math.floor(i / 4 / w)]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
    return { data, w, x0, y0, width: x1 - x0, height: y1 - y0 }
  }
  const [p, q] = [await ink('data:image/png;base64,' + a, 1), await ink('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(b), 2)]
  let [off, all] = [0, 0]
  // A line that is half a point aside is no difference, so each point may look for its like beside it.
  const at = (o, x, y) => { const i = 4 * ((y + o.y0) * o.w + x + o.x0); return o.data[i] + o.data[i + 1] + o.data[i + 2] }
  for (let y = 2; y < Math.min(p.height, q.height) - 2; y++) for (let x = 2; x < Math.min(p.width, q.width) - 2; x++) {
    const v = at(p, x, y)
    if (v > 700) continue
    all++
    let best = 765
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) best = Math.min(best, Math.abs(v - at(q, x + dx, y + dy)))
    if (best > 90) off++
  }
  return { size: [p.width - q.width, p.height - q.height], off: off / all }
}, [png.toString('base64'), svg.toString('utf8')])

await suite('taking', {}, {
  'a diagram, a formula and a table are copied as pictures on white': async (t) => {
    await load(t)
    const text = await t.text()
    const copied = () => t.app.evaluate(async ({ clipboard }) => { const [x] = await clipboard.read(); return [x.types, Buffer.from(await (await x.getType('image/png')).arrayBuffer()).toString('base64')] })
    for (const [name, where, label] of [['wave', DRAWING(0), '另存为图片（PNG、SVG）…'], ['formula', '#write .md-math-block .katex', '另存为图片…'], ['table', '#write table td >> nth=1', '另存为图片…']]) {
      await right(t, where, 'take:clipboard')
      assert.deepEqual(await offered(t), ['复制为图片', label])
      const [types, data] = await copied()
      assert.deepEqual(types, ['image/png'])
      const png = Buffer.from(data, 'base64')
      writeFileSync(join(t.work, name + '.png'), png)
      const is = await look(t, png)
      assert.deepEqual([is.edges, is.clear], [[16, 16, 16, 16], 255], name)
      assert.ok(is.dark > .002, name)
      // 192 points for each inch.
      assert.equal(png.readUInt32BE(png.indexOf('pHYs') + 4), 7559)
      if (name === 'wave') { const w = await t.page.locator(where).evaluate((x) => x.viewBox.baseVal.width); assert.ok(Math.abs(is.width - 2 * w) < 60, `${is.width} for ${w}`) }
      // Neither its number nor the width of the page.
      if (name === 'formula') assert.ok(is.width < 400, String(is.width))
    }
    assert.equal(await t.text(), text)
    assert.equal(await t.page.locator('iframe').count(), 0)
  },
  'a drawing in a file is the same without the page': async (t) => {
    for (const [i, name] of ['wave', 'timed', 'flow', 'sequence', 'old'].entries()) {
      const svg = await save(t, DRAWING(i), name + '.svg')
      const png = await save(t, DRAWING(i), name + '.png')
      const code = svg.toString('utf8')
      assert.ok(!/class=| style=|<style|var\(|foreignObject|<marker|data-|color\(|xhtml/.test(code), `${name}: ${/.{30}(?:class=| style=|<style|var\(|foreignObject|<marker|data-|color\(|xhtml).{40}/s.exec(code)?.[0]}`)
      const { size, off } = await differs(t, png, svg)
      assert.ok(size.every((x) => Math.abs(x) <= 4) && off < .02, `${name}: ${size} ${off}`)
    }
    const [flow, old] = ['flow', 'old'].map((x) => readFileSync(join(t.work, x + '.svg'), 'utf8'))
    // Groups have the colours of the page, and the four arrows of the other one a head each.
    assert.ok(/<rect[^>]*fill="(#f9fafa)"[^>]*\/>\s*<text[^>]*>一组/.test(flow), flow.slice(0, 900))
    assert.equal(old.match(/<g transform="translate\([^"]*rotate\([^"]*"[^>]*><path/g)?.length, 4)
    for (const word of ['采样（1 kHz）', '够了', '大于 0？', '结束', '一组']) assert.ok(new RegExp(`<text[^>]*>${word.replace(/[?()]/g, '\\$&')}</text>`).test(flow), word)
  },
  'at night it stands on white as well, and while reading it is offered': async (t) => {
    const day = await look(t, readFileSync(join(t.work, 'timed.png')))
    await t.page.evaluate(() => window.cinnabar.setSettings({ colorMode: 'dark' }))
    await wait(t, () => document.body.classList.contains('dark'))
    const night = await look(t, await save(t, DRAWING(1), 'night.png'))
    assert.deepEqual([night.width, night.height, night.edges], [day.width, day.height, day.edges])
    const svg = await save(t, DRAWING(2), 'night.svg')
    assert.ok((await differs(t, readFileSync(join(t.work, 'flow.png')), svg)).off < .3)
    await t.cmd('readingMode')
    await right(t, '#write table td >> nth=1', 'take:clipboard')
    assert.equal(await t.page.evaluate(() => document.body.classList.contains('reader')), true)
    await t.cmd('readingMode')
    await t.page.evaluate(() => window.cinnabar.setSettings({ colorMode: 'light' }))
  },
  'the file is called after what is in it': async (t) => {
    await t.app.evaluate(({ dialog }) => { dialog.showSaveDialog = async (_w, o) => { globalThis.__save = o; return { canceled: true } } })
    const asked = async (where) => {
      await t.app.evaluate(() => { globalThis.__save = null })
      await choose(t, 'take:file')
      await t.page.locator(where).click({ button: 'right' })
      for (let i = 0; i < 60; i++) { const x = await t.app.evaluate(() => globalThis.__save && [globalThis.__save.defaultPath.split(/[\\/]/).at(-1), globalThis.__save.filters.map((x) => x.extensions[0]).join()]); if (x) return x; await t.page.waitForTimeout(50) }
      return null
    }
    assert.deepEqual(await asked('#write table td >> nth=1'), ['表 1 几个数.png', 'png'])
    assert.deepEqual(await asked(DRAWING(0)), ['未命名 图.png', 'png,svg'])
  }
})
