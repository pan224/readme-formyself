/** The skill for AI programs: offered on a new computer, chosen in the help menu, kept up to date. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, start } from './harness.mjs'

const step = async (name, run) => { try { await run(); console.log('  ok    skills › ' + name) } catch (e) { console.log('  FAIL  skills › ' + name + '\n        ' + String(e.stack ?? e).slice(0, 900)); process.exitCode = 1 } }
const home = mkdtempSync(join(tmpdir(), 'cinnabar-home-'))
const env = { CINNABAR_HOME: home }
const at = (dir, name = 'SKILL.md') => join(home, dir, 'skills/cinnabar-markdown', name)
const dialog = '.md-dialog.skills'
const rows = (t) => t.page.evaluate(() => [...document.querySelectorAll('.skill-list label')].map((x) => [x.dataset.id, x.querySelector('input').checked, x.querySelector('em').textContent]))
/** What stands above the list, as `已装上: A、B`. */
const above = (t) => t.page.evaluate(() => [...document.querySelectorAll('.skill-summary > div')].map((x) => x.children[0].textContent + ': ' + x.children[1].textContent))
const gone = (t) => t.page.waitForFunction((s) => !document.querySelector(s), dialog)
// The message of the last time would be taken for that of this one.
const ok = async (t) => { await t.page.evaluate(() => document.querySelectorAll('.md-toast').forEach((x) => x.remove())); await t.page.click(dialog + ' .primary'); await gone(t); await t.page.waitForSelector('.md-toast') }
const clean = (t) => assert.deepEqual(t.errors, [])

try {
  await step('nobody is asked where there is none of the programs', async () => {
    const t = await start({ settings: null, env })
    try { await t.page.waitForTimeout(500); assert.equal(await t.page.locator(dialog).count(), 0); clean(t) } finally { await t.close() }
  })
  for (const d of ['.claude', '.dsh', '.codex', '.codewhale']) mkdirSync(join(home, d))
  await step('nor in front of a document, nor where the app has been before', async () => {
    const [a, b] = await Promise.all([start({ settings: null, env, files: { 'a.md': '甲\n' }, open: 'a.md' }), start({ env })])
    try { await a.page.waitForTimeout(500); assert.deepEqual([await a.page.locator(dialog).count(), await b.page.locator(dialog).count()], [0, 0]) } finally { await a.close(); await b.close() }
  })
  await step('a new computer is asked once, and the programs in use are chosen', async () => {
    const t = await start({ settings: null, env })
    try {
      await t.page.waitForSelector(dialog)
      const all = await rows(t)
      assert.deepEqual(all.slice(0, 4), [['claude', true, '会装上'], ['codex', true, '会装上'], ['dsh', false, '会读 Codex 那份，不用另装'], ['codewhale', true, '会装上']])
      assert.ok(all.length > 8 && all.slice(4).every((x) => !x[1] && /没找到/.test(x[2])), JSON.stringify(all))
      assert.deepEqual(await above(t), ['已装上: 无', '还没装: Claude Code、Codex、DeepSeek Harness、CodeWhale'])
      // Whether another is read changes with it.
      await t.page.click('.skill-list [data-id="codex"]')
      assert.deepEqual((await rows(t))[2], ['dsh', false, '还没装'])
      await t.page.click('.skill-list [data-id="claude"]')
      assert.match(await t.page.textContent(dialog + ' .primary'), /装上 1 个/)
      await ok(t)
      assert.deepEqual(['.claude', '.dsh', '.agents', '.codewhale'].map((d) => existsSync(at(d))), [false, false, false, true])
    } finally { await t.close() }
  })
  await step('the help menu shows by name which have it, and has them first', async () => {
    const t = await start({ env })
    const again = async () => { await t.cmd('skills'); await t.page.waitForSelector(dialog) }
    const inView = () => t.page.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth }, dialog)
    try {
      await again()
      assert.deepEqual(await above(t), ['已装上: CodeWhale', '还没装: Claude Code、Codex、DeepSeek Harness'])
      assert.deepEqual((await rows(t)).slice(0, 4).map((x) => x.slice(0, 2)), [['codewhale', true], ['claude', false], ['codex', false], ['dsh', false]])
      await t.page.click('.skill-list [data-id="codex"]')
      assert.match(await t.page.textContent(dialog + ' .primary'), /装上 1 个/)
      await ok(t)
      await again()
      assert.deepEqual(await above(t), ['已装上: Codex、CodeWhale', '不用装: DeepSeek Harness（会读 Codex 那份）', '还没装: Claude Code'])
      assert.ok(await inView())
      await t.shot('skills')
      for (const id of ['claude', 'dsh', 'codex', 'codewhale']) await t.page.click(`.skill-list [data-id="${id}"]`)
      assert.match(await t.page.textContent(dialog + ' .primary'), /装 2 个，移走 2 个/)
      await ok(t)
      assert.deepEqual(['.claude', '.dsh', '.agents', '.codewhale'].map((d) => existsSync(at(d))), [true, true, false, false])
      assert.equal(readFileSync(at('.claude', 'scripts/check.mjs'), 'utf8').startsWith('#!/usr/bin/env node'), true)
      // There is nothing to do, and Escape changes nothing.
      await again()
      assert.deepEqual((await rows(t)).slice(0, 2), [['claude', true, '已装上'], ['dsh', true, '已装上']])
      assert.equal(await t.page.locator(dialog + ' .primary').isDisabled(), true)
      await t.page.click('.skill-list [data-id="dsh"]')
      assert.match(await t.page.textContent(dialog + ' .primary'), /移走 1 个/)
      await t.press('Escape')
      await gone(t)
      assert.ok(existsSync(at('.dsh')))
      // All of them installed, in a low window.
      for (const d of ['.cursor', '.gemini', '.copilot', '.config/opencode', '.qwen', '.kimi']) mkdirSync(join(home, d), { recursive: true })
      await t.page.evaluate(() => window.cinnabar.setSkill(['claude', 'codex', 'dsh', 'cursor', 'gemini', 'copilot', 'opencode', 'qwen', 'kimi', 'codewhale']))
      await again()
      assert.equal((await above(t)).length, 1)
      assert.ok(await inView())
      await t.shot('skills-all')
      await t.press('Escape')
      await t.page.evaluate(() => window.cinnabar.setSkill(['claude', 'dsh']))
      clean(t)
    } finally { await t.close() }
  })
  await step('an update brings the skill along, but not where somebody has changed it', async () => {
    const own = readFileSync(at('.claude'), 'utf8')
    const note = JSON.parse(readFileSync(at('.claude', 'cinnabar.json'), 'utf8'))
    // As an older version would have left it.
    const { createHash } = process.getBuiltinModule('crypto')
    writeFileSync(at('.claude'), 'old\n')
    writeFileSync(at('.claude', 'cinnabar.json'), JSON.stringify({ version: '0.5.0', files: { ...note.files, 'SKILL.md': createHash('sha256').update('old\n').digest('hex') } }))
    writeFileSync(at('.dsh'), 'mine\n')
    const t = await start({ env })
    try {
      for (let i = 0; i < 80 && readFileSync(at('.claude'), 'utf8') !== own; i++) await t.page.waitForTimeout(50)
      assert.equal(readFileSync(at('.claude'), 'utf8'), own)
      assert.equal(readFileSync(at('.dsh'), 'utf8'), 'mine\n')
      await t.app.evaluate(({ shell }) => { shell.trashItem = async (p) => { process.getBuiltinModule('fs').rmSync(p, { recursive: true }) } })
      await t.cmd('skills')
      await t.page.waitForSelector(dialog)
      assert.match((await rows(t)).find((x) => x[0] === 'dsh')[2], /你改过，不会动它/)
      await t.page.click('.skill-list [data-id="dsh"]')
      await t.page.click('.skill-list [data-id="claude"]')
      await ok(t)
      assert.deepEqual([existsSync(at('.claude', '')), existsSync(at('.dsh', ''))], [false, false])
      // As the last step found it.
      await t.page.evaluate(() => window.cinnabar.setSkill(['claude', 'dsh']))
      clean(t)
    } finally { await t.close() }
  })
  await step('whoever has changed it hears of a new one, once, and can have it', async () => {
    const own = readFileSync(at('.claude'), 'utf8')
    // An older one, in which somebody has written.
    const note = JSON.parse(readFileSync(at('.claude', 'cinnabar.json'), 'utf8'))
    writeFileSync(at('.claude', 'cinnabar.json'), JSON.stringify({ version: '0.5.0', files: { ...note.files, 'SKILL.md': '0'.repeat(64) } }))
    writeFileSync(at('.claude'), 'mine\n')
    let t = await start({ env })
    try {
      await t.page.waitForSelector('.md-toast')
      assert.match(await t.page.textContent('.md-toast'), /有新版。Claude Code 里的你改过，没有换/)
      await t.shot('skill-behind')
      await t.app.evaluate(({ shell }) => { shell.trashItem = async (p) => { process.getBuiltinModule('fs').rmSync(p, { recursive: true }) } })
      await t.page.click('.md-toast button')
      await t.page.waitForSelector(dialog)
      const row = async () => (await rows(t))[0]
      assert.deepEqual(await row(), ['claude', true, '有新版，你改过换成新版'])
      assert.equal(await t.page.locator(dialog + ' .primary').isDisabled(), true)
      await t.shot('skill-newer')
      // The button chooses, the box stays as it is, and nothing happens before the dialog is confirmed.
      const swap = '.skill-list [data-id="claude"] button'
      await t.page.click(swap)
      assert.deepEqual(await row(), ['claude', true, '会换掉，旧的进回收站还是留着'])
      await t.page.click(swap)
      assert.equal(await t.page.locator(dialog + ' .primary').isDisabled(), true)
      await t.page.click(swap)
      assert.match(await t.page.textContent(dialog + ' .primary'), /换掉 1 个/)
      assert.equal(readFileSync(at('.claude'), 'utf8'), 'mine\n')
      await t.shot('skill-swapped')
      await ok(t)
      assert.equal(readFileSync(at('.claude'), 'utf8'), own)
      clean(t)
      // Told once, also if it stays as it is.
      writeFileSync(at('.claude'), 'mine\n')
      writeFileSync(at('.claude', 'cinnabar.json'), JSON.stringify({ version: '0.5.0', files: { ...note.files, 'SKILL.md': '0'.repeat(64) } }))
      const gone = new Promise((r) => t.app.process().once('exit', r))
      await t.app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0].close()) })
      await gone
      t = await start({ reuse: t, env, settings: null })
      await t.page.waitForTimeout(700)
      assert.equal(await t.page.locator('.md-toast').count(), 0)
      assert.equal(readFileSync(at('.claude'), 'utf8'), 'mine\n')
      clean(t)
    } finally { await t.close() }
  })
} finally { rmSync(home, { recursive: true, force: true }) }
