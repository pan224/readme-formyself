/** A picture that is chosen as a whole, and reading: what keys, commands and clicks do there, and what they leave alone. */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const svg = (width) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="90"><rect width="100%" height="100%" fill="teal"/></svg>`
const CAT = '![猫](猫.svg)'
const pick = async (t, md) => { if (md) await t.load(md); await t.page.locator('#write .md-image').first().click(); await t.page.waitForFunction(() => document.querySelector('#write .md-picked')) }
const settle = (t) => t.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30)))))
const reading = (t, on) => t.page.waitForFunction((on) => document.body.classList.contains('reader') === on, on, { timeout: 6000 })
const state = (t) => t.page.evaluate(() => ({ name: window.__app.name, reader: document.body.classList.contains('reader'), source: !!window.__app.editor.source }))
const show = async (t, name) => { await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, name)); await t.page.waitForFunction((n) => window.__app.name === n && !window.__app.tab.left, name) }
const head = (t) => t.page.evaluate(() => window.__app.editor.view.state.selection.head)

await suite('picked', { files: { 'a.md': '# A\n\nalpha\n', 'b.md': `# B\n\nbravo\n\n${CAT}\n`, '猫.svg': svg(300) }, open: 'a.md', settings: { autoSave: false } }, {
  'what is written goes behind the picture and all that is around it': async (t) => {
    for (const whole of [`[${CAT}](https://example.com)`, `**${CAT}**`, CAT, `*[${CAT}](x.md)*`]) {
      const md = (x) => `上\n\n${whole}${x}\n\n下\n`
      const does = async (keys, after) => { await pick(t, md('')); await keys(); assert.equal(await t.text(), after, whole) }
      await does(() => t.type('字'), md('字'))
      await does(async () => { await t.press('Enter'); await t.type('新的一段') }, md('\n\n新的一段'))
      await does(async () => {
        await t.app.evaluate(({ clipboard, ClipboardItem }) => clipboard.write([new ClipboardItem({ 'text/plain': '贴来的' })]))
        await t.press('Control+v')
      }, md('贴来的'))
      await does(() => t.press('Delete'), '上\n\n\n\n下\n')
    }
  },
  'formats for text say that they do nothing to it, and a copy or a link takes it': async (t) => {
    const md = `上\n\n${CAT}\n\n下\n`
    for (const [id, arg] of [['strong'], ['em'], ['underline'], ['highlight'], ['code'], ['textColor', '#d0402b'], ['textSize', '120%']]) {
      await pick(t, md)
      await t.cmd(id, arg)
      assert.equal(await t.text(), md, id)
      assert.match(await t.page.evaluate(() => document.querySelector('.md-toast')?.textContent ?? ''), /选中的是图片/, id)
    }
    await pick(t)
    await t.cmd('copyMarkdown')
    await t.page.waitForTimeout(80)
    assert.equal(await t.app.evaluate(({ clipboard }) => clipboard.readText()), CAT)
    await t.cmd('link')
    assert.equal(await t.text(), `上\n\n[${CAT}]()\n\n下\n`)
  },
  'a click chooses it while the caret is in code or in the front matter, without the page going back there': async (t) => {
    for (const block of ['---\ntitle: 题\n---', '```js\nlet a = 1\n```']) {
      const md = (x) => `${block}\n\n${'一段话。\n\n'.repeat(40)}${x}\n\n末尾\n`
      await t.load(md(CAT))
      await t.page.locator('#write .cm-content').first().click()
      await settle(t)
      await t.page.evaluate(() => document.querySelector('#write .md-image').scrollIntoView({ block: 'center' }))
      await settle(t)
      const top = () => t.page.evaluate(() => Math.round(document.querySelector('#write .md-image').getBoundingClientRect().top))
      const before = await top()
      await pick(t)
      await settle(t)
      // Its source has come above it, which is one line.
      assert.ok(Math.abs(await top() - before) < 40, `${before} ${await top()}`)
      await t.press('Delete')
      assert.equal(await t.text(), md(''))
    }
  },
  'nothing can be pasted while reading, no picture either': async (t) => {
    await show(t, 'b.md')
    await t.caret('bravo', 2)
    const text = await t.text()
    await t.press('F6'); await reading(t, true)
    await t.page.locator('#write p').first().click()
    await t.page.evaluate(async () => {
      const c = new OffscreenCanvas(40, 30); c.getContext('2d').fillRect(0, 0, 40, 30)
      const data = new DataTransfer(); data.items.add(new File([await c.convertToBlob({ type: 'image/png' })], 'image.png', { type: 'image/png' }))
      const n = getSelection().anchorNode
      const el = n ? n.nodeType === 1 ? n : n.parentElement : document.body
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await t.press('Control+x')
    await t.page.waitForTimeout(300)
    if (await t.page.evaluate(() => document.body.classList.contains('reader'))) await t.press('Escape')
    await reading(t, false)
    assert.equal(await t.text(), text)
    assert.deepEqual(readdirSync(t.work).sort(), ['a.md', 'b.md', '猫.svg'])
  },
  'a picture clicked while reading is not what a key deletes afterwards': async (t) => {
    await t.caret('bravo', 5)
    const before = await head(t)
    await t.press('F6'); await reading(t, true)
    await t.page.locator('#write .md-image').first().click()
    await settle(t)
    await t.press('Escape')
    await settle(t)
    if (await t.page.evaluate(() => document.body.classList.contains('reader'))) await t.press('Escape')
    await reading(t, false)
    assert.equal(await head(t), before)
    await t.press('Backspace')
    assert.equal(await t.text(), `# B\n\nbrav\n\n${CAT}\n`)
    await t.type('o')
  },
  'nobody writes while reading in a tab that was in source mode, and it goes back there': async (t) => {
    await show(t, 'a.md')
    await t.load('# A\n\nalpha\n')
    await t.press('Control+/')
    await show(t, 'b.md')
    await t.press('F6'); await reading(t, true)
    await show(t, 'a.md')
    assert.deepEqual(await state(t), { name: 'a.md', reader: true, source: false })
    await t.type('ZZZ')
    assert.equal(await t.text(), '# A\n\nalpha\n')
    await show(t, 'b.md')
    await t.press('Escape'); await reading(t, false)
    assert.deepEqual(await state(t), { name: 'b.md', reader: false, source: false })
    await show(t, 'a.md')
    assert.deepEqual(await state(t), { name: 'a.md', reader: false, source: true })
    // Asked for while reading, source mode is what one gets.
    await t.press('F6'); await reading(t, true)
    await t.press('Control+/'); await reading(t, false)
    assert.deepEqual(await state(t), { name: 'a.md', reader: false, source: true })
    await t.press('Control+/')
    assert.equal(readFileSync(join(t.work, 'a.md'), 'utf8'), '# A\n\nalpha\n')
  },
  'replacing everything leaves links that lead somewhere': async (t) => {
    await t.load('## 系统结构\n\n见[系统结构](#系统结构)和[文件](系统.md)，系统。\n')
    await t.press('Control+h')
    await t.page.keyboard.type('系统')
    await t.page.getByPlaceholder('替换为').fill('My System')
    await t.page.getByRole('button', { name: '全部' }).click()
    await settle(t)
    const now = await t.text()
    assert.equal(now, '## My System结构\n\n见[My System结构](#my-system结构)和[文件](My%20System.md)，My System。\n')
    await t.press('Escape')
  },
  'several pictures dropped together have a paragraph each where nothing else stands': async (t) => {
    const cdp = await t.page.context().newCDPSession(t.page)
    const drop = async (md, find) => {
      await t.load(md)
      const at = await t.page.evaluate((find) => { const b = [...document.querySelectorAll('#write p')].find((p) => p.textContent.trim() === find).getBoundingClientRect(); return { x: b.right - 5, y: b.y + b.height / 2 } }, find)
      const files = ['甲.svg', '乙.svg'].map((n) => { writeFileSync(join(t.dir, n), svg(200 + n.charCodeAt(0) % 50)); return join(t.dir, n) })
      for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, ...at, data: { items: [], files, dragOperationsMask: 1 } })
      await t.page.waitForFunction(() => /甲.*\n*.*乙/.test(window.__app.editor.getText()))
      await settle(t)
      return (await t.text()).replace(/\]\([^)]*\)/g, ']()')
    }
    // An empty paragraph is only there while one writes.
    await show(t, 'a.md')
    assert.equal(await drop('# A\n\n一句话\n', '一句话'), '# A\n\n一句话![甲]() ![乙]()\n')
    await t.load('# A\n\n一句话\n')
    await t.page.evaluate(() => window.__app.editor.jumpToPos(window.__app.editor.view.state.doc.content.size))
    await t.press('End', 'Enter')
    await t.page.evaluate((files) => window.__app.images.insertPaths(files), ['甲.svg', '乙.svg'].map((n) => join(t.dir, n)))
    await settle(t)
    assert.equal((await t.text()).replace(/\]\([^)]*\)/g, ']()'), '# A\n\n一句话\n\n![甲]()\n\n![乙]()\n')
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('#write .md-image[data-caption]')].map((x) => x.dataset.caption)), ['甲', '乙'])
    await t.press('Control+z')
    assert.equal((await t.text()).trim(), '# A\n\n一句话')
  },
  'the scope of a chosen picture is the picture': async (t) => {
    await pick(t, `甲\n\n${CAT}\n\n乙\n`)
    await t.cmd('deleteScope')
    assert.doesNotMatch(await t.text(), /猫/)
  },
  'links open and are copied from source mode, and everything can be selected while reading': async (t) => {
    await t.load('见 [first](https://first.example) 处\n\n和 [second](https://second.example "题") 处\n\n```\n[code](https://code.example)\n```\n')
    await t.press('Control+/')
    await t.page.waitForFunction(() => window.__app.editor.source)
    const copied = async (word) => {
      await t.app.evaluate(({ clipboard, ClipboardItem }) => clipboard.write([new ClipboardItem({ 'text/plain': 'nothing' })]))
      await t.page.evaluate((w) => { const s = window.__app.editor.source; s.dispatch({ selection: { anchor: s.state.doc.toString().indexOf(w) + 2 } }) }, word)
      await t.cmd('copyLink')
      await settle(t)
      return t.app.evaluate(({ clipboard }) => clipboard.readText())
    }
    assert.deepEqual([await copied('second]'), await copied('first]'), await copied('处'), await copied('code]')], ['https://second.example', 'https://first.example', 'nothing', 'nothing'])
    await t.press('Control+/', 'F6')
    await reading(t, true)
    await t.cmd('selectAll')
    assert.match(await t.page.evaluate(() => getSelection().toString()), /first[^]*second[^]*code/)
    // First what is selected, then the mode.
    await t.press('Escape')
    assert.deepEqual(await t.page.evaluate(() => [getSelection().toString(), !!document.querySelector('#write.md-all')]), ['', false])
    await reading(t, true)
    await t.press('Escape')
    await reading(t, false)
  },
  'everything is copied while reading, whatever stands at the end': async (t) => {
    for (const last of ['```\nlast\n```', '$$\nlast\n$$', '| a | b |\n| --- | --- |\n| c | last |', '- last', '> last', '![last](x.png)', 'last']) {
      const text = `first\n\n${last}\n`
      await t.load('空')
      await t.load(text)
      await t.press('F6')
      await reading(t, true)
      await t.press('Control+a')
      // The library reads the selection a moment later.
      await t.page.waitForTimeout(60)
      await t.press('Control+c')
      await settle(t)
      const copied = await t.app.evaluate(({ clipboard }) => clipboard.readText())
      assert.match(copied, /^first/, last)
      if (!last.startsWith('![')) assert.match(copied, /last/, last)
      await t.press('Escape', 'Escape')
      await reading(t, false)
    }
  }
})
