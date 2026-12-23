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
  }
})
