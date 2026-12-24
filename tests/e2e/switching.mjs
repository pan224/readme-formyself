/** Going back and forth between long documents: they stay as they were drawn, and must be the file's text all the same. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'
import { boxes, frames, measured, text, topOf, wait } from './long-text.mjs'

await suite('switching', { files: { 'long.md': text }, open: 'long.md', settings: { textWidth: 60 } }, {
  'going back and forth between two documents': async (t) => {
    const second = text.replaceAll('目标', '另一个').replace('# 长文档', '# 第二篇')
    const files = { 'long.md': text, 'second.md': second, 'short.md': '# 短\n\n一段。\n' }
    for (const [name, body] of Object.entries(files)) writeFileSync(join(t.work, name), body)
    const open = async (name) => {
      await t.page.evaluate((p) => { window.__app.openPath(p) }, join(t.work, name))
      await wait(t, (x) => window.__app.name === x, name)
      await frames(t)
      assert.equal(await t.page.evaluate(() => document.querySelectorAll('#write').length), 1)
      // What another program wrote meanwhile comes a moment later.
      await wait(t, (x) => window.__app.editor.getText() === x, readFileSync(join(t.work, name), 'utf8'))
    }
    const mark = () => t.page.evaluate(() => { document.querySelector('#write').marked = true })
    const marked = () => t.page.evaluate(() => !!document.querySelector('#write').marked)
    const scrollTo = (i) => t.page.evaluate((x) => { [...document.querySelectorAll('#write > h2')][x - 1].scrollIntoView() }, i)
    // What the steps before left in the window is not in a file.
    await t.load(text)
    await t.page.evaluate(() => { window.__app.editor.markSaved(window.__app.editor.getText()) })
    await scrollTo(30)
    const place = await topOf(t, '第 30 节')
    await mark()
    await open('second.md')
    assert.equal(await marked(), false)
    await scrollTo(60)
    await open('long.md')
    assert.ok(await marked(), 'drawn anew')
    assert.ok(Math.abs(await topOf(t, '第 30 节') - place) <= 3)
    // Every height is right in a document that was put back.
    await measured(t)
    const skipped = await boxes(t)
    await t.page.evaluate(() => document.getElementById('content').classList.remove('md-long'))
    assert.deepEqual((await boxes(t)).filter((x, i) => x !== skipped[i]).slice(0, 5), [])
    await t.page.evaluate(() => document.getElementById('content').classList.add('md-long'))
    // Nothing was typed that could be undone; what is typed goes into the right file, and can be undone after a while in the other.
    await t.press('Control+z')
    assert.equal(await t.text(), text)
    await t.caret('目标31号', 4)
    await t.type('改')
    await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, 'second.md'))
    await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, 'long.md'))
    assert.ok(await marked(), 'drawn anew')
    await t.press('Control+z')
    assert.equal(await t.text(), text)
    await t.press('Control+y')
    await t.page.evaluate(() => window.__app.save())
    assert.equal(readFileSync(join(t.work, 'long.md'), 'utf8'), text.replace('目标31号', '目标31改号'))
    assert.equal(readFileSync(join(t.work, 'second.md'), 'utf8'), second)
    // Another program writes into a document while it is away.
    const left = await topOf(t, '目标31改号。')
    await open('second.md')
    writeFileSync(join(t.work, 'long.md'), '前面多一段。\n\n' + text.replace('这一段讲第 33 个量', '这一段现在讲别的'))
    await open('long.md')
    assert.ok(await marked(), 'drawn anew')
    assert.ok(Math.abs(await topOf(t, '目标31号。') - left) <= 3, `was ${left}, is ${await topOf(t, '目标31号。')}`)
    assert.ok(await t.page.evaluate(() => { const { view } = window.__app.editor; return view.dom.textContent.includes('这一段现在讲别的') && !view.dom.textContent.includes('目标31改号') && [...view.dom.children].every((e, i) => view.nodeDOM(view.state.doc.resolve(0).posAtIndex(i)) === e) }))
    // With other settings it is drawn again; a short document in between has no part in this.
    await open('short.md')
    assert.equal(await t.page.evaluate(() => !!document.querySelector('.md-long')), false)
    await open('long.md')
    assert.ok(await marked())
    await open('short.md')
    await t.page.evaluate(() => { void window.cinnabar.setSettings({ inlineMath: false }) })
    await wait(t, () => window.__app.settings.inlineMath === false)
    await open('long.md')
    assert.equal(await t.page.evaluate(() => document.querySelectorAll('#write > p .katex').length), 0)
    await t.page.evaluate(() => { void window.cinnabar.setSettings({ inlineMath: true }) })
    await wait(t, () => document.querySelectorAll('#write > p .katex').length > 100)
    writeFileSync(join(t.work, 'long.md'), text)
    await wait(t, (x) => window.__app.editor.getText() === x, text)
  },
  'one that is clicked again after another took its place': async (t) => {
    const second = readFileSync(join(t.work, 'second.md'), 'utf8')
    writeFileSync(join(t.work, 'third.md'), second.replace('# 第二篇', '# 第三篇'))
    const click = async (name) => {
      await t.page.evaluate((p) => { window.__app.openPath(p, { temp: true }) }, join(t.work, name))
      await wait(t, (x) => window.__app.name === x, name)
      await frames(t)
      assert.equal(await t.text(), readFileSync(join(t.work, name), 'utf8'))
    }
    await t.page.evaluate(async () => { const a = window.__app; for (const x of a.tabs.filter((y) => y.file.path.endsWith('second.md'))) await a.closeNow(x) })
    await click('third.md')
    const tabs = await t.page.locator('.tab').count()
    await t.page.evaluate(() => { document.querySelector('#write').marked = true; [...document.querySelectorAll('#write > h2')][44].scrollIntoView() })
    const place = await topOf(t, '第 45 节')
    await click('second.md')
    writeFileSync(join(t.work, 'third.md'), readFileSync(join(t.work, 'third.md'), 'utf8').replace('这一段讲第 47 个量', '这一段现在讲别的'))
    await click('third.md')
    assert.equal(await t.page.locator('.tab').count(), tabs)
    assert.ok(await t.page.evaluate(() => document.querySelector('#write').marked), 'drawn anew')
    assert.ok(Math.abs(await topOf(t, '第 45 节') - place) <= 3)
    assert.ok(await t.page.evaluate(() => { const { view } = window.__app.editor; return view.dom.textContent.includes('这一段现在讲别的') && [...view.dom.children].every((e, i) => view.nodeDOM(view.state.doc.resolve(0).posAtIndex(i)) === e) }))
  }
})
