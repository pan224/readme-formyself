/**
 * Measures a packaged version and adds it to the archive: node tests/perf/run.mjs release/0.9.5
 * Options: `--into <folder>` writes elsewhere, `--rounds 1` for a try, `--only long,start` for parts, `--anyway` although the computer is busy.
 *
 * The documents are always the same bytes (`数据/测试文档.zip` of the archive, whose hash is noted), each part gets an app of its own,
 * and all is done in rounds, of which the median counts, so that a moment in which the computer was busy does not decide.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { cpus, release, tmpdir, totalmem } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { report } from './report.mjs'
import { rows } from './rows.mjs'

const root = resolve(import.meta.dirname, '../..')
const archive = join(root, 'md_test', '性能测试')
const args = process.argv.slice(2)
const option = (name, otherwise) => { const i = args.indexOf('--' + name); return i < 0 ? otherwise : args.splice(i, 2)[1] }
const into = resolve(option('into', archive))
const rounds = Number(option('rounds', 3))
const only = option('only')?.split(',')
const anyway = args.includes('--anyway')
const folder = resolve(args.find((x) => !x.startsWith('--')) ?? '')
const exe = join(folder, 'win-unpacked', 'Cinnabar.exe')
if (!existsSync(exe)) { console.log('usage: node tests/perf/run.mjs release/<version>'); process.exit(1) }
// The harness reads it when it is loaded.
process.env.CINNABAR_EXE = exe
const { start } = await import('../e2e/harness.mjs')

const zip = join(archive, '数据', '测试文档.zip')
if (!existsSync(zip)) { console.log(`the documents are missing: ${zip}`); process.exit(1) }
const docs = mkdtempSync(join(tmpdir(), 'cinnabar-perf-'))
const unpacked = spawnSync('C:/Windows/System32/tar.exe', ['-xf', zip, '-C', docs])
if (unpacked.status) throw new Error(String(unpacked.stderr))
const files = readdirSync(docs).filter((x) => x.endsWith('.md'))
const DOCS = { long: '1', formulas: '2', pictures: '3', tables: '4', diagrams: '5', code: '6', odd: '7' }
const fileOf = (doc) => files.find((x) => x.startsWith(DOCS[doc]))

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 }
const found = {}
/** What could not be measured, by row, and what else went wrong. */
const failed = {}
const troubles = []
const note = (id, value) => { if (!rows.some((r) => r.id === id)) throw new Error('not in rows.mjs: ' + id); (found[id] ??= []).push(value) }

/** How busy all cores are, in per cent. */
const load = async (ms = 3000) => {
  const sum = () => cpus().reduce(([i, t], c) => [i + c.times.idle, t + Object.values(c.times).reduce((a, b) => a + b)], [0, 0])
  const [i, t] = sum(); await pause(ms); const [j, u] = sum()
  return Math.round(100 * (1 - (j - i) / (u - t)))
}
/** Always the same work, without the app: tells a slower computer from a slower program. */
const yardstick = () => {
  const once = () => {
    const s = performance.now()
    let seed = 1
    const words = Array.from({ length: 200000 }, () => ((seed = (seed * 48271) % 2147483647)).toString(36))
    words.sort(); const all = words.join(' '); let n = 0
    for (const m of all.matchAll(/[a-f]\d+/g)) n += m[0].length
    return performance.now() - s + (n ? 0 : 1)
  }
  return Math.min(...Array.from({ length: 5 }, once))
}

/** A folder as `start` makes them, with some of the documents in it. */
const place = (...names) => {
  const dir = mkdtempSync(join(tmpdir(), 'cinnabar-e2e-'))
  const work = join(dir, 'work')
  mkdirSync(work)
  for (const name of names) {
    cpSync(join(docs, name), join(work, name), { recursive: true })
    const asset = join('asset', name.replace(/\.md$/, ''))
    if (existsSync(join(docs, asset))) cpSync(join(docs, asset), join(work, asset), { recursive: true })
  }
  return { dir }
}

/** What the parts have in common, for an app that runs. */
async function tools(t) {
  const { page } = t
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const busy = async () => 1000 * (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value
  await page.evaluate(() => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)))
    window.__perf = {
      frame,
      /** From the call to the frame that shows what came of it, and the longest frame on the way. */
      async timed(f, arg) {
        let longest = 0, last = performance.now(), on = true
        const tick = () => { const n = performance.now(); longest = Math.max(longest, n - last); last = n; if (on) requestAnimationFrame(tick) }
        requestAnimationFrame(tick)
        const began = performance.now()
        await f(window.__app, frame, arg)
        await frame()
        const ms = performance.now() - began
        await frame(); on = false
        return { ms, longest }
      },
      async until(f, ms = 20000) { const s = performance.now(); while (!f()) { if (performance.now() - s > ms) throw new Error('nothing came of it'); await frame() } }
    }
  })
  const timed = (f, arg) => page.evaluate(`window.__perf.timed(${f}, ${JSON.stringify(arg ?? null)})`)
  const frame = () => page.evaluate(() => window.__perf.frame())
  const quiet = async () => { await page.waitForFunction(() => window.__app.editor.offscreen.exact !== false, null, { timeout: 60000 }); await page.waitForTimeout(400) }
  /** What the page has to do for each of `n` strokes, which are real ones. */
  const strokes = async (n, press) => {
    await frame(); await page.waitForTimeout(200)
    const size = () => page.evaluate(() => window.__app.editor.view.state.doc.content.size)
    const [before, from] = [await size(), await busy()]
    for (let i = 0; i < n; i++) { await press(i); await frame() }
    const ms = (await busy() - from) / n
    if (await size() === before) throw new Error('the keys changed nothing')
    return ms
  }
  return {
    page, timed, busy, quiet, strokes,
    letters: (n) => strokes(n, (i) => page.keyboard.press('abcdefghij'[i % 10])),
    /** The caret into the first text that contains it, or the first paragraph from the middle on. */
    go: async (needle, offset = 1) => {
      await page.evaluate(([needle, o]) => {
        const v = window.__app.editor.view; const { doc } = v.state
        const middle = doc.resolve(0).posAtIndex(Math.floor(doc.childCount / 2)); let pos = 0
        doc.descendants((x, p) => { if (!pos && (needle ? x.isTextblock && x.textContent.includes(needle) : p >= middle && x.type.name === 'paragraph' && x.textContent.length > 12)) pos = p + 1 + (needle ? x.textContent.indexOf(needle) : 0) + o; return !pos })
        if (!pos) throw new Error('not found: ' + needle)
        v.focus(); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(doc.resolve(pos))).scrollIntoView())
      }, [needle, offset])
      await quiet()
    },
    undo: async () => { await page.evaluate(async () => { for (let i = 0; i < 200 && window.__app.dirty; i++) { window.__app.run('undo'); await window.__perf.frame() } if (window.__app.dirty) throw new Error('not as before') }); await quiet() },
    /** MB of all processes of the app. */
    memory: async () => { for (let i = 0; i < 3; i++) { await cdp.send('HeapProfiler.collectGarbage'); await page.waitForTimeout(100) } return t.app.evaluate(({ app }) => app.getAppMetrics().reduce((n, x) => n + x.memory.privateBytes / 1024, 0)) },
    exported: async (kind) => {
      await t.saveTo(join(t.dir, 'out.' + kind))
      await page.evaluate(() => document.querySelectorAll('.md-toast').forEach((x) => x.remove()))
      await t.app.evaluate(({ dialog }) => { globalThis.said = null; dialog.showMessageBox = async (...a) => { globalThis.said = `${a.at(-1).message} ${a.at(-1).detail ?? ''}`; return { response: 0 } }; dialog.showErrorBox = (...a) => { globalThis.said = a.join(' ') } })
      const s = performance.now()
      await t.cmd('export', kind)
      let ms
      for (;;) {
        if (await page.evaluate(() => /已导出/.test(document.querySelector('.md-toast')?.textContent))) { ms = performance.now() - s; break }
        const said = await t.app.evaluate(() => globalThis.said)
        if (said) throw new Error(said)
        if (performance.now() - s > 130000) throw new Error('no answer')
        await pause(kind === 'pdf' ? 50 : 5)
      }
      if (!existsSync(join(t.dir, 'out.' + kind))) throw new Error('no file')
      return ms
    }
  }
}

/** One measurement. If it fails, the others still count, and it is said at the end. */
const step = async (id, work) => {
  const s = performance.now()
  try { note(id, await work()); if (process.env.SHOW_TIMES) console.log(`        ${id}: ${found[id].at(-1).toFixed(1)}, after ${Math.round(performance.now() - s)} ms`) } catch (e) { failed[id] = String(e.message).split('\n')[0].replace(/^page\.\w+: (Error: )?/, '').slice(0, 200) }
}
/** The app for one part, ended in any case. */
const using = async (what, options, work) => {
  let t
  try { t = await start({ limit: 240_000, ...options }); await work(t, await tools(t)); if (t.errors.length) troubles.push(`${what}: ${t.errors[0].slice(0, 200)}`) } catch (e) {
    // Somebody may have put the window away: it hardly draws then, and whatever waits for a frame gives up.
    const away = await t?.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isMinimized())).catch(() => false)
    troubles.push(`${what}: ${away ? 'the window was minimized; ' : ''}${[String(e.message).split('\n')[0], ...t?.errors ?? []].join('; ').slice(0, 300)}`)
  } finally { await t?.close() }
}

/** From the start of the process to the frame with the text in it. The first start of a profile fills caches, and does not count. */
async function starting(id, name) {
  let reuse = place(...name ? [name] : [])
  if (!name) writeFileSync(join(reuse.dir, 'work', '短文.md'), '# 短文\n\n' + '一段普通的文字，用来看启动要多久。'.repeat(4) + '\n')
  for (let i = 0; i < 4; i++) {
    const t = await start({ reuse, open: name ?? '短文.md' })
    if (i) await step(id, async () => {
      const seen = await t.page.evaluate(() => new Promise((done, fail) => { setTimeout(() => fail(new Error('no text was painted')), 3000); new PerformanceObserver((l) => { const x = l.getEntries().filter((e) => e.element?.closest('#write')); if (x.length) done(performance.timeOrigin + x[0].startTime) }).observe({ type: 'largest-contentful-paint', buffered: true }) }))
      return seen - await t.app.evaluate(() => process.getCreationTime())
    })
    if (i === 3 && !name) {
      const { memory } = await tools(t)
      refresh = await t.page.evaluate(async () => { const all = []; let last = 0; for (let i = 0; i < 60; i++) { const now = await new Promise((r) => requestAnimationFrame(r)); if (last) all.push(now - last); last = now } return Math.round(1000 / all.sort((a, b) => a - b)[30]) })
      await t.page.waitForTimeout(1500)
      await step('memory.start', memory)
      await step('idle.cpu', async () => { const of = () => t.app.evaluate(({ app }) => app.getAppMetrics().reduce((n, x) => n + x.cpu.percentCPUUsage, 0)); await of(); await t.page.waitForTimeout(4000); return await of() * cpus().length })
    }
    await t.close({ keep: i < 3 })
    reuse = t
  }
}

async function document(doc, round) {
  const name = fileOf(doc)
  await using(doc, { reuse: place(name), files: { '空.md': '# 空\n' }, open: '空.md' }, async (t, { page, timed, busy, quiet, letters, strokes, go, undo, memory, exported }) => {
    const ms = (id, f, arg) => step(`${doc}.${id}`, async () => (await timed(f, arg)).ms)
    await ms('open', async (app, _frame, p) => { await app.openPath(p) }, join(t.work, name))
    await step(doc + '.ready', async () => { const s = performance.now(); await page.waitForFunction(() => window.__app.editor.offscreen.exact !== false, null, { timeout: 60000, polling: 20 }); return performance.now() - s })
    await quiet()
    let pages
    await step(doc + '.scroll', async () => {
      const n = 60
      const from = await busy()
      pages = await page.evaluate(async (n) => {
        const c = document.getElementById('content'); const all = []
        for (let i = 0; i < n; i++) { const s = performance.now(); c.scrollTop += c.clientHeight * 0.9; await window.__perf.frame(); all.push(performance.now() - s) }
        return all
      }, n)
      return (await busy() - from) / n
    })
    await step(doc + '.worst', () => Math.max(...pages))
    await go(doc === 'odd' ? '在常温下是' : null, 2)
    await step(doc + '.type', () => letters(40)); await undo()
    await step(doc + '.enter', () => strokes(8, () => page.keyboard.press('Enter'))); await undo()
    if (doc === 'long') {
      await ms('outline', async (app) => { app.run('outline'); await window.__perf.until(() => document.querySelectorAll('.outline-item').length > 5) })
      await ms('proof', async (app) => { app.run('proofread'); await window.__perf.until(() => document.querySelector('.proof-head')?.textContent) })
      await page.evaluate(async () => { window.__app.run('proofread'); await window.__perf.frame(); if (window.__app.settings.sidebarVisible) window.__app.run('toggleSidebar') })
      await ms('find', async (app, frame) => { app.run('find'); await frame(); const i = document.activeElement; i.value = '重测'; i.dispatchEvent(new InputEvent('input', { bubbles: true })); await window.__perf.until(() => /\d{3}/.test(document.querySelector('.find-count')?.textContent)) })
      await page.keyboard.press('Escape')
      await ms('clear', async (app) => { app.run('selectAll'); app.run('selectAll'); const v = app.editor.view; v.dispatch(v.state.tr.deleteSelection()); if (app.editor.getText().length > 100) throw new Error('not all is gone') })
      await ms('restore', async (app) => { app.run('undo'); if (app.editor.getText().length < 100000) throw new Error('not all is back') })
      // All of it is still selected, and heights are not learned meanwhile.
      await page.evaluate(() => window.__app.run('jumpTop')); await undo()
    }
    if (doc === 'formulas') {
      await go('2000 条编号公式', 5)
      await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.keyboard.type('$$'); await page.keyboard.press('Enter'); await page.keyboard.type('x = 1 \\tag{1}')
      await ms('insert', async (app) => { const v = app.editor.view; v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.atEnd(v.state.doc))); if (!app.editor.getText().includes('\\tag{2001}')) throw new Error('the numbers did not follow') })
      await undo()
    }
    if (doc === 'pictures') {
      await ms('remove', async (app) => { const v = app.editor.view; let p = -1; v.state.doc.forEach((x, o) => { if (p < 0 && x.textContent.includes('第 1 次扫描](asset')) p = o }); v.dispatch(v.state.tr.delete(p, p + v.state.doc.nodeAt(p).nodeSize)); if (!app.editor.getText().includes('[图 499]')) throw new Error('the numbers did not follow') })
      await undo()
    }
    if (doc === 'tables') {
      await go('重测过'); await step('tables.cell', () => letters(12))
      await ms('row', async (app) => { app.run('tableRowBelow') }); await undo()
    }
    if (doc === 'code') {
      await page.evaluate(() => { const { view } = window.__app.editor; let pos = 0; view.state.doc.descendants((x, p) => { if (!pos && x.type.spec.code) pos = p + 1 + 400000; return !pos }); view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.create(view.state.doc, pos)).scrollIntoView()); view.focus() })
      await quiet()
      await step('code.line', () => letters(30)); await undo()
    }
    await ms('source', async (app) => { app.run('sourceMode'); await window.__perf.until(() => app.editor.source) })
    await ms('back', async (app) => { app.run('sourceMode'); await window.__perf.until(() => !app.editor.source) })
    await quiet()
    await step(doc + '.width', async () => { const all = []; for (const w of [80, 60, 70]) all.push((await timed(async (app, _f, w) => { const wide = () => document.getElementById('write').offsetWidth; const before = wide(); app.run('textWidth', w); await window.__perf.until(() => wide() !== before, 3000) }, w)).ms); return median(all) })
    await quiet()
    await ms('night', async (app) => { app.run('colorMode', 'dark'); await window.__perf.until(() => document.body.classList.contains('dark')) })
    await page.evaluate(() => window.__app.run('colorMode', 'light')); await quiet()
    await step(doc + '.memory', memory)
    await go(doc === 'odd' ? '在常温下是' : null, 2); await letters(1)
    await ms('save', async (app) => { await app.save(); if (app.dirty) throw new Error('not saved') })
    await step(doc + '.html', () => exported('html'))
    // Ten seconds and more, which no moment decides.
    if (!round) await step(doc + '.pdf', async () => await exported('pdf') / 1000)
  })
}

async function thousand() {
  const { dir } = place()
  cpSync(join(docs, '千篇文档'), join(dir, 'work'), { recursive: true })
  await using('folder', { reuse: { dir }, open: '总目录.md' }, async (t, { page, timed }) => {
    const ms = (id, f, arg) => step('folder.' + id, async () => (await timed(f, arg)).ms)
    await page.waitForTimeout(500)
    await ms('links', async (app) => { app.run('outline'); await window.__perf.until(() => { const x = document.querySelector('.sidebar-links'); return x && !x.hidden && /\d/.test(x.textContent) }) })
    await ms('tree', async (app) => { app.run('fileTree'); await window.__perf.until(() => document.querySelectorAll('.file-name').length > 3) })
    await ms('quick', async (app, frame) => { app.run('quickOpen'); await frame(); const i = document.querySelector('#quick-open input'); i.value = '0777'; i.dispatchEvent(new InputEvent('input', { bubbles: true })); await window.__perf.until(() => /0777/.test(document.getElementById('quick-open')?.textContent)) })
    await page.keyboard.press('Escape')
    await ms('search', async (app, frame) => { app.run('searchFiles'); await frame(); const i = document.querySelector('.search-input input'); i.value = '锁定'; i.dispatchEvent(new InputEvent('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await window.__perf.until(() => /\d/.test(document.querySelector('.search-results, .search-summary')?.textContent)) })
    await t.answer(0)
    await step('folder.rename', async () => {
      const s = performance.now()
      await page.evaluate(async ([p, q]) => { await window.__app.sidebar.op('rename', p, q); await window.__app.following }, [join(t.work, '总目录.md'), '全部目录.md'])
      const taken = (performance.now() - s) / 1000
      const old = readdirSync(t.work, { recursive: true }).filter((x) => x.endsWith('.md') && readFileSync(join(t.work, x), 'utf8').includes('总目录.md')).length
      if (old) throw new Error(`${old} documents still have the old name`)
      return taken
    })
  })
}

const all = () => using('all', { reuse: place(...files.filter((x) => /^\d/.test(x))), files: { '空.md': '# 空\n' }, open: '空.md' }, async (t, { page, quiet, memory }) => {
  for (const doc of Object.keys(DOCS)) { await page.evaluate((p) => window.__app.openPath(p), join(t.work, fileOf(doc))); await quiet() }
  await step('memory.all', memory)
})

const began = Date.now()
const wanted = (part) => !only || only.includes(part)
const busyBefore = [], steady = []
let refresh = 0
const say = (text) => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s  ${text}`)
try {
  for (let round = 0; round < rounds; round++) {
    let now = await load()
    for (let i = 0; now > 20 && i < 20 && !anyway; i++) { say(`the computer is busy (${now} %), waiting`); await pause(10000); now = await load() }
    if (now > 20 && !anyway) { console.log('other programs need the computer; what would be measured now says nothing'); process.exit(1) }
    busyBefore.push(now); steady.push(yardstick())
    say(`round ${round + 1} of ${rounds}: other programs take ${now} %, yardstick ${steady.at(-1).toFixed(0)} ms`)
    if (wanted('start')) { await starting('start.small'); await starting('start.long', fileOf('long')); say('started') }
    for (const doc of Object.keys(DOCS)) if (wanted(doc)) { await document(doc, round); say(doc) }
    if (wanted('folder')) { await thousand(); say('folder') }
    if (wanted('all')) { await all(); say('all of them open') }
  }
  const size = (path) => statSync(path).size / 1048576
  const setup = readdirSync(folder).find((x) => x.endsWith('.exe')), update = readdirSync(folder).find((x) => x.endsWith('.br'))
  if (wanted('size')) {
    if (setup) note('size.setup', size(join(folder, setup)))
    if (update) note('size.update', size(join(folder, update)))
    note('size.installed', readdirSync(join(folder, 'win-unpacked'), { recursive: true }).map((x) => join(folder, 'win-unpacked', x)).filter((x) => statSync(x).isFile()).reduce((n, x) => n + size(x), 0))
  }
} finally { rmSync(docs, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) }

const version = basename(folder)
const result = {
  version, date: new Date().toLocaleDateString('sv'), rounds, minutes: +((Date.now() - began) / 60000).toFixed(1),
  computer: { cpu: cpus()[0].model.trim(), threads: cpus().length, memory: Math.round(totalmem() / 2 ** 30), windows: release(), refresh, busy: Math.max(...busyBefore), yardstick: +median(steady).toFixed(1) },
  documents: createHash('sha256').update(readFileSync(zip)).digest('hex').slice(0, 16),
  values: Object.fromEntries(rows.filter((r) => found[r.id]).map((r) => [r.id, { value: +median(found[r.id]).toFixed(3), all: found[r.id].map((x) => +x.toFixed(3)) }])),
  failed, troubles
}
if (only || rounds < 3) console.log(JSON.stringify(result.values, null, 1).replace(/\n\s+("all"|\d|\])/g, ' $1'))
else {
  mkdirSync(join(into, '数据'), { recursive: true })
  writeFileSync(join(into, '数据', version + '.json'), JSON.stringify(result, null, 1) + '\n')
  for (const x of report(into)) console.log(x)
}
say('done')
const wrong = [...Object.entries(failed).map(([id, why]) => `${id}: ${why}`), ...troubles]
if (wrong.length) { console.log('not measured, or with errors:\n  ' + wrong.join('\n  ')); process.exit(1) }
