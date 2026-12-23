/** Screenshots of the showcase document in every built-in theme (or those named on the command line). */
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { output, root, start } from './harness.mjs'

const dir = join(output, 'themes')
mkdirSync(dir, { recursive: true })
const all = readdirSync(join(root, 'resources/themes')).map((f) => f.replace('.css', ''))
const picked = process.argv.slice(2).length ? process.argv.slice(2) : all
const doc = readFileSync(join(import.meta.dirname, 'fixtures/showcase.md'))
const t = await start({ open: '山中来信.md', files: { '山中来信.md': doc, '读书笔记.md': '# 读书笔记', '草稿/第三章.md': '# 第三章', '采购清单.md': 'x' }, settings: { sidebarVisible: true, sidebarMode: 'files', fileView: 'tree' } })
await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1180, 1240))
for (const id of picked) {
  await t.cmd('theme', id)
  await t.page.waitForFunction((x) => document.getElementById('theme').dataset.id === x && document.querySelectorAll('#theme').length === 1, id)
  await t.caret('案头清单', 2)
  await t.page.waitForTimeout(400)
  await t.page.evaluate(() => { document.getElementById('content').scrollTop = 0 })
  await t.page.screenshot({ path: join(dir, id + '.png') })
}
if (t.errors.length) console.log(t.errors)
await t.close()
