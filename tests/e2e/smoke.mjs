import { assert, suite } from './harness.mjs'

await suite('smoke', {}, {
  'starts empty and clean': async (t) => {
    assert.equal(await t.text(), '')
    assert.equal(await t.page.evaluate(() => window.__app.dirty), false)
    await t.shot('empty')
  },
  'shows the guide with everything rendered': async (t) => {
    await t.cmd('quickStart')
    await t.page.waitForSelector('.md-preview svg', { timeout: 15000 })
    await t.page.waitForTimeout(400)
    await t.shot('guide-1')
    await t.page.evaluate(() => { document.getElementById('content').scrollTop = 1150 })
    await t.page.waitForTimeout(200)
    await t.shot('guide-2')
    await t.page.evaluate(() => { document.getElementById('content').scrollTop = 99999 })
    await t.page.waitForTimeout(200)
    await t.shot('guide-3')
  },
  'shows sidebar and outline': async (t) => {
    await t.cmd('outline')
    await t.page.waitForTimeout(200)
    await t.page.evaluate(() => { document.getElementById('content').scrollTop = 0 })
    await t.shot('outline')
  },
  'shows every kind of Markdown in the reference': async (t) => {
    await t.cmd('markdownReference')
    await t.page.waitForFunction(() => window.__app.name === 'Markdown 语法参考.md' && document.querySelectorAll('#write .md-preview:has(svg:not(.katex *))').length === 16, null, { timeout: 15000 })
    // Each block is drawn once, out of view as well.
    await t.page.waitForFunction(() => !document.querySelector('#write .md-later'))
    const is = await t.page.evaluate(() => ({
      errors: [...document.querySelectorAll('#write :is(.md-math-error, .md-diagram-error)')].map((x) => x.textContent),
      pictures: [...document.querySelectorAll('#write .md-image img')].map((x) => x.naturalWidth > 0), dirty: window.__app.dirty,
      refs: [...document.querySelectorAll('#write .md-ref')].map((x) => x.textContent)
    }))
    assert.deepEqual(is, { errors: [], pictures: [true, true], dirty: false, refs: ['(甲)', '甲'] })
    // As wide as the text, or the letters in it would be too small to read.
    const gantt = await t.page.evaluate(() => { const s = document.querySelector('#write svg[aria-roledescription="gantt"]'); return s.getBoundingClientRect().width / s.viewBox.baseVal.width })
    assert.ok(gantt > .75, `the Gantt chart is shrunk to ${gantt}`)
    // Mermaid writes a colour of its own on every bar and line.
    const colours = () => t.page.evaluate(() => ['.bar-plot-0 rect', '.line-plot-1 path'].map((x) => { const e = document.querySelector('#write svg[data-paper] ' + x); return getComputedStyle(e)[e.localName === 'rect' ? 'fill' : 'stroke'] }))
    const day = await colours()
    await t.cmd('theme', 'night')
    await t.page.waitForFunction((x) => getComputedStyle(document.querySelector('#write svg[data-paper] .bar-plot-0 rect')).fill !== x, day[0])
    assert.ok((await colours()).every((x, i) => x !== day[i]))
    // Nobody in a sequence has a colour of their own in a theme of ink and paper.
    assert.equal(await t.page.evaluate(() => new Set([...document.querySelectorAll('#write svg[data-paper] rect.actor')].map((x) => getComputedStyle(x).fill)).size), 1)
  }
})
