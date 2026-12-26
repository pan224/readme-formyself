/** Documents open where they were left, also after the app has really been closed. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, start } from './harness.mjs'

const words = '文字要长到能折行，这样宽度一变高度也跟着变。'
const text = '# 开头\n\n' + Array.from({ length: 160 }, (_, i) => `## 第 ${i + 1} 节\n\n${words.repeat(1 + (i % 9))}\n\n$$\nE_{${i}} = \\frac{a}{b}\n$$\n\n- 甲${i}\n- 乙${i}\n`).join('\n')
const options = { open: 'long.md', settings: { textWidth: 65, sidebarVisible: true, sidebarMode: 'files' } }

/** The heading at the upper edge of the window, how far it is from it, and the block with the caret. */
const seen = (t) => t.page.evaluate(async () => {
  // As it is painted: between a change of size and the frame that makes up for it nobody sees the page.
  await new Promise((r) => { requestAnimationFrame(() => setTimeout(r)) })
  const edge = document.getElementById('content').getBoundingClientRect().top
  const el = [...document.querySelector('#write').children].find((e) => e.getBoundingClientRect().bottom > edge + 1)
  return { at: el.textContent.trim(), off: Math.round(el.getBoundingClientRect().top - edge), caret: window.__app.editor.view.state.selection.$from.parent.textContent }
})
const goTo = async (t, section) => {
  await t.caret(`第 ${section} 节`, 2)
  await t.page.evaluate((s) => { [...document.querySelectorAll('#write > h2')][s - 1].scrollIntoView() }, section)
}
const isAt = async (t, section, when) => {
  await t.page.waitForFunction(() => window.__app.editor.offscreen.exact, null, { timeout: 15_000 })
  const { at, off, caret } = await seen(t)
  assert.deepEqual({ at, caret }, { at: `第 ${section} 节`, caret: `第 ${section} 节` }, when)
  assert.ok(Math.abs(off) <= 3, `${when}: ${off} px off`)
}
/** Closes the window as a person would, right after what came before. */
const closeWindow = async (t) => {
  const gone = new Promise((r) => t.app.process().once('exit', r))
  await t.app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0].close()) })
  await gone
}

let t = await start({ ...options, files: { 'long.md': text, 'other.md': '# 另一篇\n' } })
const again = async () => { await closeWindow(t); t = await start({ reuse: t, open: 'long.md', settings: null }) }
const steps = {
  'after closing the window at once': async () => { await goTo(t, 90); await again(); await isAt(t, 90, 'opened again') },
  'after other widths of window and text': async () => {
    await t.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; const [x, y] = w.getSize(); w.setSize(x + 300, y + 60) })
    await t.page.waitForTimeout(300)
    await isAt(t, 90, 'larger window')
    await t.cmd('toggleSidebar')
    await isAt(t, 90, 'no side bar')
    await goTo(t, 70)
    await t.cmd('textWidth', 80)
    await again()
    await isAt(t, 70, 'opened again')
  },
  'from a maximized window': async () => {
    await t.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].maximize() })
    await t.page.waitForTimeout(400)
    await goTo(t, 120)
    await again()
    assert.ok(await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()))
    await isAt(t, 120, 'opened again')
  },
  'when another program has written into the file': async () => {
    await closeWindow(t)
    writeFileSync(join(t.work, 'long.md'), text.replace('# 开头\n', '# 开头\n\n' + '新的一段。\n\n'.repeat(25)).replace('甲30\n', '甲三十\n'))
    t = await start({ reuse: t, open: 'long.md', settings: null })
    await isAt(t, 120, 'opened again')
    writeFileSync(join(t.work, 'long.md'), text)
    await t.page.waitForFunction((x) => window.__app.editor.getText() === x, text)
    await isAt(t, 120, 'while it is open')
  },
  'from source mode': async () => {
    await t.cmd('sourceMode')
    await t.page.evaluate(() => {
      const cm = window.__app.editor.source
      const host = document.getElementById('source')
      const at = cm.state.doc.toString().indexOf('## 第 40 节')
      cm.dispatch({ selection: { anchor: at + 5 } })
      host.scrollTop = cm.lineBlockAt(at).top
    })
    await t.page.waitForTimeout(200)
    // Until now that place was an estimate.
    await t.page.evaluate(() => { const cm = window.__app.editor.source; const host = document.getElementById('source'); host.scrollTop += cm.coordsAtPos(cm.state.selection.main.head).top - host.getBoundingClientRect().top })
    await t.page.waitForTimeout(200)
    await again()
    await isAt(t, 40, 'opened again')
  },
  'under a new name': async () => {
    await goTo(t, 55)
    await t.page.evaluate((p) => { window.__app.keepPlace(); window.__app.setPath(window.__app.tab, p) }, join(t.work, 'other.md'))
    assert.deepEqual(await t.page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('places'))).map((p) => p.split('\\').at(-1))), ['other.md'])
    assert.equal(readFileSync(join(t.work, 'long.md'), 'utf8'), text)
  }
}
let failed = 0
for (const [label, step] of Object.entries(steps)) {
  try {
    await step()
    assert.deepEqual(t.errors.splice(0), [], 'renderer errors')
    console.log(`  ok    places › ${label}`)
  } catch (e) {
    failed++
    console.log(`  FAIL  places › ${label}\n        ${String(e.message).split('\n').slice(0, 20).join('\n        ')}`)
  }
}
await t.close()
process.exitCode = failed ? 1 : 0
