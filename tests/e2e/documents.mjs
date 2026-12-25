import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { assert, output, suite } from './harness.mjs'

const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 8000 })
const hasPandoc = !spawnSync('pandoc', ['--version'], { windowsHide: true }).error

await suite('documents', {
  open: 'a.md', env: { CINNABAR_EXPORT_TO: join(output, 'pandoc') },
  files: { 'a.md': 'one\n', 'other.md': '# Other\n\n## Deep Part\n\ntext\n', 'in.html': '<h1>Hi</h1><p>a <b>b</b></p>' }
}, {
  'keeping my version, then saving': async (t) => {
    await t.press('Control+End')
    await t.type(' mine')
    await t.answer(0)
    writeFileSync(join(t.work, 'a.md'), 'theirs\n')
    await t.page.waitForTimeout(900)
    assert.equal(await t.text(), 'one mine\n')
    await t.press('Control+s')
    await wait(t, () => !window.__app.dirty)
    assert.equal(readFileSync(join(t.work, 'a.md'), 'utf8'), 'one mine\n')
  },
  'a save never silently overwrites a newer file': async (t) => {
    await t.type('!')
    await t.answer(2)
    // Save at once, before the watcher reports the change.
    writeFileSync(join(t.work, 'a.md'), 'newer\n')
    await t.press('Control+s')
    await t.page.waitForTimeout(700)
    assert.equal(readFileSync(join(t.work, 'a.md'), 'utf8'), 'newer\n')
    assert.match(await t.text(), /mine/)
    await t.answer(0)
    await t.press('Control+s')
    await wait(t, () => !window.__app.dirty)
    assert.match(readFileSync(join(t.work, 'a.md'), 'utf8'), /mine/)
  },
  'the alerts preference changes how quotes are read': async (t) => {
    await t.load('> [!NOTE]\n> hi')
    assert.equal(await t.page.locator('#write .md-alert').count(), 1)
    await t.page.evaluate(() => window.cinnabar.setSettings({ alerts: false }))
    await wait(t, () => !document.querySelector('#write .md-alert'))
    assert.equal(await t.text(), '> [!NOTE]\n> hi')
    assert.equal(await t.page.evaluate(() => window.__app.dirty), false)
    await t.page.evaluate(() => window.cinnabar.setSettings({ alerts: true }))
    await wait(t, () => document.querySelector('#write .md-alert'))
  },
  'heading links jump, file links open': async (t) => {
    await t.load('[down](#target) [file](other.md)\n\n' + 'x\n\n'.repeat(60) + '# Target\n')
    const ctrlClick = (text) => t.page.locator('#write a, #write .md-link', { hasText: text }).first().click({ modifiers: ['Control'] })
    await ctrlClick('down')
    await wait(t, () => document.getElementById('content').scrollTop > 300)
    await t.page.evaluate(() => { document.getElementById('content').scrollTop = 0 })
    // The paragraph is drawn anew once the caret has left it, which can turn the element to be clicked into the other link.
    await wait(t, () => document.querySelector('#write p').innerText === 'down file')
    await ctrlClick('file')
    await wait(t, () => window.__app.name === 'other.md' && document.querySelectorAll('.tab').length === 2)
    await t.press('Control+w')
    await wait(t, () => window.__app.name === 'a.md' && document.getElementById('tabs').hidden)
  },
  ...(hasPandoc ? {
    'exports Word and EPUB through Pandoc': async (t) => {
      await t.load('# T\n\n**b** $x^2$\n\n| a |\n|---|\n| 1 |\n\n![滚转角](data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=)\n')
      const done = await Promise.all(['docx', 'epub', 'latex'].map((f) => t.page.evaluate((x) => window.__app.export(x), f)))
      assert.ok(done.every(Boolean), String(done))
      assert.equal(readFileSync(join(output, 'pandoc.docx')).subarray(0, 2).toString(), 'PK')
      const latex = readFileSync(join(output, 'pandoc.latex'), 'utf8')
      assert.match(latex, /\\textbf\{b\}/)
      // LaTeX counts the figures itself, Word gets the number with the caption.
      assert.match(latex, /\\caption\{滚转角\}/)
      const word = execFileSync(join(process.env.SystemRoot, 'System32/tar.exe'), ['-xOf', join(output, 'pandoc.docx'), 'word/document.xml'], { encoding: 'utf8' })
      assert.match(word.slice(word.indexOf('"ImageCaption"')).replace(/<[^>]*>/g, ''), /图 1　滚转角/)
    },
    'imports HTML through Pandoc': async (t) => {
      await t.app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, join(t.work, 'in.html'))
      await t.answer(1)
      await t.cmd('import')
      await wait(t, () => window.__app.editor.getText().startsWith('# Hi'))
      assert.match(await t.text(), /a \*\*b\*\*/)
      assert.equal(await t.page.evaluate(() => window.__app.dirty), true)
    }
  } : {}),
  'closing after choosing Save writes the file': async (t) => {
    await t.page.evaluate(async () => { const a = window.__app; for (const tab of a.tabs.filter((x) => x !== a.tab)) await a.closeNow(tab, true) })
    await t.load('')
    await t.type('final')
    await t.saveTo(join(t.work, 'closed.md'))
    await t.answer(0)
    // Keep the process alive so the result can be read after the window is gone.
    await t.app.evaluate(({ app }) => { app.removeAllListeners('window-all-closed'); app.on('window-all-closed', () => {}) })
    await t.cmd('close')
    // The file is there, but empty, before the text is in it. Once the window has gone it must be complete.
    const open = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
    for (let i = 0; i < 100 && await open(); i++) await new Promise((r) => setTimeout(r, 50))
    assert.equal(await open(), 0)
    assert.equal(readFileSync(join(t.work, 'closed.md'), 'utf8').trim(), 'final')
  }
})
