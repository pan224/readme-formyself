/** Starting the app without a file: it opens the folder the user opened last. */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, root, start } from './harness.mjs'

const files = { '项目/笔记/一.md': '# 一\n', '项目/二.md': '二', '别处/三.md': '三' }
const sees = (p) => p.evaluate(() => { const { sidebar, editor, dirty, name } = window.__app; return { folder: sidebar.folder, tab: document.querySelector('.sidebar-tab.active')?.textContent, shown: !document.getElementById('sidebar').hidden, text: editor.getText(), dirty, name, rows: document.querySelectorAll('#sidebar-content .file-row, #sidebar-content [data-path]').length } })
let dirs
let failed = 0
/** One start of the app with the profile of the earlier ones. */
async function step(label, options, fn) {
  const t = await start({ ...options, reuse: dirs, settings: { version: 3, onLaunch: 'lastFolder', sidebarVisible: true, sidebarMode: 'outline', ...options.settings } })
  dirs = { dir: t.dir }
  try {
    await fn(t, join(t.work, '项目'))
    assert.deepEqual(t.errors, [], 'renderer errors')
    console.log(`  ok    launch › ${label}`)
  } catch (e) {
    failed++
    console.log(`  FAIL  launch › ${label}\n        ${String(e.message).split('\n').slice(0, 30).join('\n        ')}`)
  }
  return t
}
const folderIs = (t, path) => t.page.waitForFunction((p) => window.__app.sidebar.folder === p, path, { timeout: 5000 })

let t = await step('the first start has no folder', { files }, async (t, project) => {
  assert.equal((await sees(t.page)).folder, null)
  await t.app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, project)
  await t.cmd('openFolder')
  await folderIs(t, project)
})
await t.close({ keep: true })

t = await step('a file opened elsewhere does not take the place of the folder', { open: '别处/三.md' }, async (t) => {
  await folderIs(t, join(t.work, '别处'))
})
await t.close({ keep: true })

t = await step('the folder comes back, with its files in view', {}, async (t, project) => {
  await t.page.waitForFunction(() => document.querySelector('#sidebar-content')?.textContent.includes('二'))
  const is = await sees(t.page)
  assert.deepEqual([is.folder, is.tab, is.shown, is.text.trim(), is.dirty], [project, '文件', true, '', false])
  // Starting the app once more opens a second window on the same folder.
  const opened = t.app.waitForEvent('window', { timeout: 10000 })
  const again = spawn(...(process.env.CINNABAR_EXE ? [process.env.CINNABAR_EXE, []] : [join(root, 'node_modules/electron/dist/electron.exe'), [root]]), { env: { ...process.env, CINNABAR_USER_DATA: t.profile, CINNABAR_E2E: '1' }, stdio: 'ignore' })
  const win = await opened
  await win.waitForFunction((p) => window.__app?.sidebar.folder === p, project)
  if (again.exitCode === null) await new Promise((r) => { again.once('exit', r); setTimeout(() => { again.kill(); r() }, 5000) })
})
await t.close({ keep: true })

t = await step('a hidden side bar stays hidden', { settings: { sidebarVisible: false } }, async (t, project) => {
  await folderIs(t, project)
  assert.equal((await sees(t.page)).shown, false)
  // A folder asked for by name is shown all the same.
  const opened = t.app.waitForEvent('window', { timeout: 10000 })
  await t.page.evaluate((p) => window.cinnabar.openPath(p, true), join(project, '笔记'))
  const win = await opened
  await win.waitForFunction(() => window.__app && !document.getElementById('sidebar').hidden && document.querySelector('#sidebar-content')?.textContent.includes('一'))
  await t.page.evaluate((p) => window.cinnabar.openPath(p, false), project)
  await folderIs(t, project)
})
await t.close({ keep: true })

t = await step('an unsaved, unnamed text comes back beside the folder', { drafts: { 'd.json': { id: 'd', path: null, content: '草稿\n', time: 1 } } }, async (t, project) => {
  await folderIs(t, project)
  assert.equal((await sees(t.page)).text, '草稿\n')
  await t.page.evaluate(() => window.cinnabar.removeDraft('d'))
  await t.page.waitForTimeout(100)
})
await t.close({ keep: true })

t = await step('whoever wants an empty window gets one', { settings: { onLaunch: 'new' } }, async (t) => {
  assert.equal((await sees(t.page)).folder, null)
})
await t.close({ keep: true })

renameSync(join(dirs.dir, 'work/项目'), join(dirs.dir, 'work/改名'))
t = await step('a folder that is gone gives way to the one shown last', {}, async (t) => {
  assert.notEqual((await sees(t.page)).folder, join(t.work, '项目'))
})
await t.close()

// The app had another name before: its settings, drafts and themes come along.
{
  const dir = mkdtempSync(join(tmpdir(), 'cinnabar-e2e-'))
  const old = join(dir, 'Mojian')
  for (const d of ['drafts', 'themes', '../work/旧']) mkdirSync(join(old, d), { recursive: true })
  const settings = JSON.stringify({ version: 2, language: 'zh', colorMode: 'light', theme: 'mine', onLaunch: 'new', sidebarVisible: true, fontSize: 19 })
  writeFileSync(join(old, 'settings.json'), settings)
  writeFileSync(join(old, 'state.json'), JSON.stringify({ lastFolder: join(dir, 'work/旧'), recentFiles: [] }))
  writeFileSync(join(old, 'themes/mine.css'), ':root { --bg-color: #abcdef; }')
  writeFileSync(join(old, 'drafts/d.json'), JSON.stringify({ id: 'd', path: null, content: '没保存的\n', time: 1 }))
  dirs = { dir }
  const t = await start({ reuse: dirs, settings: null })
  try {
    await folderIs(t, join(dir, 'work/旧'))
    const is = await t.page.evaluate(() => ({ text: window.__app.editor.getText(), size: window.__app.settings.fontSize, bg: getComputedStyle(document.documentElement).getPropertyValue('--bg-color').trim() }))
    assert.deepEqual(is, { text: '没保存的\n', size: 19, bg: '#abcdef' })
    assert.equal(readFileSync(join(old, 'settings.json'), 'utf8'), settings)
    console.log('  ok    launch › what the app left under its old name comes along')
  } catch (e) { failed++; console.log(`  FAIL  launch › what the app left under its old name comes along\n        ${String(e.message).split('\n').slice(0, 20).join('\n        ')}`) }
  await t.close()
}
process.exitCode = failed ? 1 : 0
