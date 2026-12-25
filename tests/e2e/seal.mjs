/** The seal: beside the name while something is unsaved, put down when it is saved, and at the end of exported documents. */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 5000 })
const mark = (t, sel) => t.page.evaluate((s) => { const c = getComputedStyle(document.querySelector(s), '::after'); return { shown: c.content !== 'none', color: c.backgroundColor, moves: c.animationName } }, sel)
const pandoc = (() => { try { execFileSync('pandoc', ['--version'], { stdio: 'ignore' }); return true } catch { return false } })()
/** How often the seal has been put down, by the class it gets. */
const count = (t, sel) => t.page.evaluate((s) => { window.__pressed = 0; const el = document.querySelector(s); let on = false; window.__seal?.disconnect(); window.__seal = new MutationObserver(() => { const now = el.classList.contains('pressed'); if (now && !on) window.__pressed++; on = now }); window.__seal.observe(el, { attributeFilter: ['class'] }) }, sel)

await suite('seal', { open: 'a.md', files: { 'a.md': '# 信\n\n正文\n', 'b.md': '乙\n' } }, {
  'stands beside the name, which stays where it is, and is put down by saving': async (t) => {
    const left = () => t.page.evaluate(() => document.querySelector('.titlebar-title > span').getBoundingClientRect().left)
    const at = await left()
    assert.equal((await mark(t, '.titlebar-title')).shown, false)
    await t.caret('正文', 2)
    await t.type('一')
    await t.page.waitForSelector('.titlebar-title.dirty')
    assert.deepEqual(await mark(t, '.titlebar-title'), { shown: true, color: 'rgb(194, 58, 36)', moves: 'none' })
    assert.equal(await left(), at)
    await count(t, '.titlebar-title')
    await t.press('Control+s')
    await t.page.waitForSelector('.titlebar-title.pressed:not(.dirty)')
    assert.equal((await mark(t, '.titlebar-title')).moves, 'seal')
    await t.page.waitForSelector('.titlebar-title:not(.pressed)')
    assert.equal((await mark(t, '.titlebar-title')).shown, false)
    assert.equal(await t.page.evaluate(() => window.__pressed), 1)
  },
  'in the tab as well, but not when a document is saved by itself': async (t) => {
    await t.page.evaluate((p) => window.__app.openPath(p, { beside: true }), join(t.work, 'b.md'))
    await until(t, () => window.__app.name === 'b.md')
    await t.caret('乙', 1)
    await t.type('二')
    const tab = '.tab[aria-selected=true]'
    await t.page.waitForSelector(`${tab}.unsaved`)
    await t.page.mouse.move(300, 400)
    assert.equal((await mark(t, `${tab} .tab-close`)).shown, true)
    await count(t, tab)
    await t.press('Control+s')
    await t.page.waitForSelector(`${tab}:not(.unsaved, .pressed)`)
    assert.equal(await t.page.evaluate(() => window.__pressed), 1)
    await t.page.evaluate(() => window.cinnabar.setSettings({ autoSave: true }))
    await until(t, () => window.__app.settings.autoSave)
    await t.type('三')
    await t.page.waitForSelector(`${tab}.unsaved`)
    await t.page.waitForSelector(`${tab}:not(.unsaved)`)
    assert.equal(readFileSync(join(t.work, 'b.md'), 'utf8'), '乙二三\n')
    assert.equal(await t.page.evaluate(() => window.__pressed), 1)
    await t.page.evaluate(() => window.cinnabar.setSettings({ autoSave: false }))
  },
  'with less motion only its ink fades': async (t) => {
    await t.page.emulateMedia({ reducedMotion: 'reduce' })
    await t.press('Control+s')
    await t.page.waitForSelector('.tab.pressed')
    const frames = await t.page.evaluate(() => document.getAnimations().find((a) => a.animationName === 'seal').effect.getKeyframes().map((k) => k.transform))
    assert.ok(frames.every((x) => x === undefined), String(frames))
    // Nor does the window go over from day to night by and by.
    await t.page.evaluate(() => { window.__veils = []; new MutationObserver((l) => { for (const x of l) for (const n of x.addedNodes) if (n.className === 'veil') window.__veils.push(n.style.background) }).observe(document.body, { childList: true }) })
    await t.cmd('theme', 'night')
    await until(t, () => document.body.classList.contains('dark'))
    assert.deepEqual(await t.page.evaluate(() => window.__veils), [])
    // Not what the system says: over a remote desktop Windows asks for less motion.
    await t.page.emulateMedia({ reducedMotion: 'no-preference' })
  },
  'day and night fade into each other, and the page can be used meanwhile': async (t) => {
    await t.cmd('theme', 'sujian')
    await until(t, () => !document.body.classList.contains('dark'))
    // The colour of the night, below which the page is there already.
    assert.deepEqual(await t.page.evaluate(() => window.__veils.splice(0)), ['rgb(43, 45, 48)'])
    assert.ok(await t.page.evaluate(() => { document.querySelector('.veil')?.getAnimations()[0].pause(); return document.elementFromPoint(400, 300).closest('#content') }))
    await t.page.evaluate(() => document.querySelector('.veil')?.getAnimations()[0].play())
    await until(t, () => !document.querySelector('.veil'))
    // From one day to another nothing has to lift.
    await t.cmd('theme', 'zhuqing')
    await until(t, () => getComputedStyle(document.body).backgroundColor === 'rgb(220, 233, 213)')
    assert.deepEqual(await t.page.evaluate(() => window.__veils), [])
    // Several in a row: the last one asked for is the one that stays.
    for (const id of ['night', 'zhuqing', 'ciqing']) await t.page.evaluate((x) => window.cinnabar.mainCommand('theme', x), id)
    await until(t, () => document.querySelectorAll('#theme').length === 1 && document.getElementById('theme').dataset.id === 'ciqing' && document.body.classList.contains('dark'))
    await t.cmd('theme', 'sujian')
    await until(t, () => !document.body.classList.contains('dark'))
  },
  'is shown in the preferences while its name is written': async (t) => {
    const [prefs] = await Promise.all([t.app.waitForEvent('window'), t.press('Control+,')])
    await prefs.getByText('导出', { exact: true }).click()
    assert.equal(await prefs.locator('#seal-preview').isVisible(), false)
    await prefs.locator('#pref-sealText').pressSequentially('苏东坡')
    await prefs.locator('#seal-preview').waitFor()
    assert.deepEqual(await prefs.evaluate(() => { const x = document.querySelector('#seal-preview canvas'); return [x.offsetWidth, x.offsetHeight, x.width] }), [64, 64, 254])
    await prefs.screenshot({ path: join(import.meta.dirname, 'output/prefs-seal.png') })
    await prefs.locator('#pref-sealText').press('Tab')
    await until(t, () => window.__app.settings.sealText === '苏东坡')
    await prefs.close()
  },
  'ends the documents that are exported, but not their bare HTML': async (t) => {
    await t.load('# 信\n\n正文[^1]\n\n[^1]: 注\n')
    const html = (format) => t.page.evaluate((f) => window.__app.exportHtml(f), format)
    for (const f of ['html', 'pdf', 'image']) assert.match(await html(f), /<div class="md-colophon"><img src="data:image\/png;base64,[^"]+" width="64" height="64" alt="印章：苏东坡"><\/div>\s*<\/div>\s*<\/div>\s*<\/body>/)
    assert.doesNotMatch(await html('html-plain'), /colophon|印章/)
    // The same name gives the same seal.
    const [a, b] = [await html('html'), await html('html')]
    assert.equal(a, b)
    if (pandoc) {
      for (const f of ['docx', 'latex']) { await t.saveTo(join(t.work, `out.${f}`)); assert.ok(await t.page.evaluate((x) => window.__app.export(x), f), f) }
      assert.match(execFileSync('pandoc', ['-f', 'docx', '-t', 'native', join(t.work, 'out.docx')], { encoding: 'utf8' }), /Image[\s\S]*media/)
      assert.ok(existsSync(join(t.work, 'out.latex')))
      assert.doesNotMatch(readFileSync(join(t.work, 'out.latex'), 'utf8'), /includegraphics/)
    }
    await t.page.evaluate(() => window.cinnabar.setSettings({ sealText: '' }))
    await until(t, () => window.__app.settings.sealText === '')
    assert.doesNotMatch(await html('html'), /<div class="md-colophon"/)
  }
})
