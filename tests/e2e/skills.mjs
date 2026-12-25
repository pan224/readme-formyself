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
const gone = (t) => t.page.waitForFunction((s) => !document.querySelector(s), dialog)
const ok = async (t) => { await t.page.click(dialog + ' .primary'); await gone(t); await t.page.waitForSelector('.md-toast') }
const clean = (t) => assert.deepEqual(t.errors, [])

try {
  await step('nobody is asked where there is none of the programs', async () => {
    const t = await start({ settings: null, env })
    try { await t.page.waitForTimeout(500); assert.equal(await t.page.locator(dialog).count(), 0); clean(t) } finally { await t.close() }
  })
  for (const d of ['.claude', '.dsh', '.codex']) mkdirSync(join(home, d))
  await step('nor in front of a document, nor where the app has been before', async () => {
    const [a, b] = await Promise.all([start({ settings: null, env, files: { 'a.md': '甲\n' }, open: 'a.md' }), start({ env })])
    try { await a.page.waitForTimeout(500); assert.deepEqual([await a.page.locator(dialog).count(), await b.page.locator(dialog).count()], [0, 0]) } finally { await a.close(); await b.close() }
  })
  await step('a new computer is asked once, and the programs in use are chosen', async () => {
    const t = await start({ settings: null, env })
    try {
      await t.page.waitForSelector(dialog)
      const all = await rows(t)
      assert.deepEqual(all.slice(0, 3).map((x) => x.slice(0, 2)), [['claude', true], ['codex', true], ['dsh', true]])
      assert.ok(all.length > 8 && all.slice(3).every((x) => !x[1] && x[2]), JSON.stringify(all))
      // All of it is in view, with room to spare.
      assert.ok(await t.page.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth }, dialog))
      await t.shot('skills')
      await t.page.click('.skill-list [data-id="codex"]')
      assert.match(await t.page.textContent(dialog + ' .primary'), /2/)
      await ok(t)
      assert.deepEqual(['.claude', '.dsh', '.agents'].map((d) => existsSync(at(d))), [true, true, false])
      assert.equal(readFileSync(at('.claude', 'scripts/check.mjs'), 'utf8').startsWith('#!/usr/bin/env node'), true)
      // What is there is chosen the next time, and Escape changes nothing.
      await t.cmd('skills')
      await t.page.waitForSelector(dialog)
      assert.deepEqual((await rows(t)).filter((x) => x[1]).map((x) => x[0]), ['claude', 'dsh'])
      await t.page.click('.skill-list [data-id="dsh"]')
      await t.press('Escape')
      await gone(t)
      assert.ok(existsSync(at('.dsh')))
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
      assert.match((await rows(t)).find((x) => x[0] === 'dsh')[2], /改过/)
      await t.page.click('.skill-list [data-id="dsh"]')
      await t.page.click('.skill-list [data-id="claude"]')
      await ok(t)
      assert.deepEqual([existsSync(at('.claude', '')), existsSync(at('.dsh', ''))], [false, false])
      clean(t)
    } finally { await t.close() }
  })
} finally { rmSync(home, { recursive: true, force: true }) }
