/** Goes back and forth between documents and their earlier versions at random while they are changed, saved, undone and closed. Whatever happens, no text may get into another document or file. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, start } from './harness.mjs'

const seed = +(process.env.MONKEY_SEED ?? 1)
let state = seed
const random = (n) => { state = (state * 1103515245 + 12345) & 0x7fffffff; return Math.floor(state / 65536) % n }
const pick = (list) => list[random(list.length)]
const names = ['一.md', '二.md', '三.md', '四.md', '五.md']
/** Each says in every block whose text it is. */
const textOf = (n, blocks) => `# ${n}\n\n` + Array.from({ length: blocks }, (_, i) => pick([`${n}第 ${i} 段，有**粗体**。`, `- ${n}甲${i}\n- 乙`, `> ${n}引用 ${i}`, `\`\`\`js\n${n}${i}\n\`\`\``, `$$\n${n}_${i}\n$$`, `| ${n} | ${i} |\n| --- | --- |\n| 1 | 2 |`])).join('\n\n') + '\n'
const files = Object.fromEntries(names.map((n, i) => [n, textOf(n[0], i < 2 ? 1500 : 6)]))
const t = await start({ files, open: names[0], settings: { sidebarVisible: true, sidebarMode: 'files' } })
const log = []
/** What each tab must hold, and each file. */
const texts = new Map()
const disk = new Map(Object.entries(files))
const now = () => t.page.evaluate(async () => { const a = window.__app; await a.turn; return { id: a.tab.id, name: a.tab.file.path?.split('\\').at(-1) ?? null, text: a.tab.left ? a.editor.textOf(a.tab.left.sheet) : a.editor.getText(), version: a.version?.text ?? null, history: a.historyOpen, dirty: a.dirty, ids: a.tabs.map((x) => x.id), source: !!a.editor.source, page: a.editor.source ? '' : document.querySelector('#write').textContent } })
const steps = +(process.env.MONKEY_STEPS ?? 160)
let closed = []
try {
  let is = await now()
  texts.set(is.id, is.text)
  await t.app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }) })
  for (let i = 0; i < steps; i++) {
    const what = pick(['type', 'type', 'type', 'next', 'next', 'next', 'prev', 'click', 'click', 'open', 'undo', 'redo', 'save', 'source', 'close', 'reopen', 'outside', 'quick', 'new', 'history', 'version', 'version', 'version', 'restore', 'escape'])
    const name = pick(names)
    log.push(`${i} ${what} ${name}`)
    let edited = false
    if (what === 'type') { await t.page.evaluate((k) => { const e = window.__app.editor; if (!e.source) e.view.dispatch(e.view.state.tr.setSelection(e.view.state.selection.constructor.near(e.view.state.doc.resolve(k % e.view.state.doc.content.size)))) }, random(1e6)); await t.type(`字${i}`); edited = true }
    else if (what === 'next') await t.press('Control+Tab')
    else if (what === 'prev') await t.press('Control+Shift+Tab')
    else if (what === 'click' || what === 'open') await t.page.evaluate(([p, temp]) => { void window.__app.openPath(p, { temp }) }, [join(t.work, name), what === 'click'])
    else if (what === 'undo' || what === 'redo') { await t.press(what === 'undo' ? 'Control+z' : 'Control+y'); edited = true }
    else if (what === 'save') { if (is.name) { const saved = await t.page.evaluate(() => window.__app.save()); assert.equal(saved, is.version === null); if (saved) disk.set(is.name, is.text) } }
    else if (what === 'source') await t.cmd('sourceMode')
    else if (what === 'close') { if (is.ids.length > 1) { closed = [is.name, ...closed]; await t.press('Control+w') } }
    else if (what === 'reopen') await t.press('Control+Shift+t')
    else if (what === 'new') await t.press('Control+n')
    else if (what === 'outside') { const text = textOf(name[0], 5) + `外${i}\n`; writeFileSync(join(t.work, name), text); disk.set(name, text); await t.page.waitForTimeout(350) }
    else if (what === 'history') await t.cmd('history')
    else if (what === 'version') {
      if (!is.history) await t.cmd('history')
      await t.page.waitForTimeout(60)
      // Sometimes two at once.
      await t.page.evaluate((k) => { for (const x of k) { const all = document.querySelectorAll('.history-list button'); all[x % all.length]?.click() } }, random(3) ? [random(9)] : [random(9), random(9)])
    } else if (what === 'restore') { await t.page.evaluate(() => { if (window.__app.version) document.querySelector('.version-restore').click() }); edited = is.version !== null }
    else if (what === 'escape') await t.press('Escape')
    // Several without waiting for one another.
    else await t.page.evaluate(() => { for (const id of ['nextTab', 'prevTab', 'nextTab', 'nextTab']) window.__app.run(id) })
    if (what === 'click' || what === 'open' || what === 'reopen') await t.page.waitForTimeout(60)
    const old = is
    is = await now()
    for (const id of texts.keys()) if (!is.ids.includes(id)) texts.delete(id)
    const same = is.id === old.id
    if (same && edited && old.version === null) texts.set(is.id, is.text)
    else if (same && what === 'restore' && old.version !== null) {
      assert.equal(is.version, null)
      assert.ok(is.text === old.version || is.text === disk.get(is.name), 'the text that was restored')
      texts.set(is.id, is.text)
    }
    else {
      const fromDisk = is.name && is.text === disk.get(is.name)
      // Text that was not changed follows the file.
      if (!fromDisk) assert.equal(is.text, texts.get(is.id) ?? (is.name ? undefined : ''), `the text of ${is.name}`)
      texts.set(is.id, is.text)
    }
    if (is.name) for (const n of names) if (n !== is.name) assert.ok(!is.page.includes(`${n[0]}第 `) && !is.text.includes(`# ${n[0]}\n`), `${n} on the page of ${is.name}`)
    for (const [n, text] of disk) assert.equal(readFileSync(join(t.work, n), 'utf8'), text, `the file ${n}`)
    assert.deepEqual(t.errors, [])
  }
  console.log(`  ok    tabs-monkey › ${steps} steps, seed ${seed}`)
} catch (e) {
  process.exitCode = 1
  await t.shot('FAIL-tabs-monkey').catch(() => {})
  console.log(`  FAIL  tabs-monkey › seed ${seed}\n        ${log.slice(-12).join('\n        ')}\n        ${String(e.stack).slice(0, 1500).split('\n').join('\n        ')}`)
}
await t.close()
