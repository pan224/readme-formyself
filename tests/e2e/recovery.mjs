import { assert, suite } from './harness.mjs'

await suite('recovery', { drafts: { 'd1.json': { id: 'd1', path: null, content: '# Rescued\n', time: 1 } } }, {
  'restores a draft as unsaved': async (t) => {
    assert.equal(await t.text(), '# Rescued\n')
    assert.equal(await t.page.evaluate(() => window.__app.dirty), true)
  },
  'large documents stay responsive': async (t) => {
    const big = Array.from({ length: 3000 }, (_, i) => (i % 10 ? `Paragraph ${i} with **bold**, *italic*, \`code\` and [link](http://x.y/${i}).` : `## Section ${i}`)).join('\n\n')
    const load = await t.page.evaluate((m) => { const s = performance.now(); window.__app.editor.load(m); return performance.now() - s }, big)
    await t.caret('Paragraph 1501', 3)
    const times = await t.page.evaluate(() => {
      const { view } = window.__app.editor
      const out = []
      for (let i = 0; i < 20; i++) { const s = performance.now(); view.dispatch(view.state.tr.insertText('x')); out.push(performance.now() - s) }
      return out.sort((a, b) => a - b)
    })
    console.log(`        3000 blocks: load ${load.toFixed(0)} ms, median keystroke ${times[10].toFixed(1)} ms, worst ${times[19].toFixed(1)} ms`)
    assert.ok(times[10] < 30)
  }
})
