/** Takes the two pictures in docs/ that the README shows, after the look of something has changed. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { root, start } from './harness.mjs'

const doc = readFileSync(join(import.meta.dirname, 'fixtures/showcase.md'), 'utf8')
const said = doc.replaceAll('[^1]', '[^2]').replace('墨还没有干', '墨还没有干<!-- 第三章里写的是“墨已半干”，改成一致 -->').replace('落笔之前，先想好第一句。', '落笔之前，先想好第一句。[^1]') + '\n[^1]: 见《读书笔记》第二则。\n'
if (said.split('<!--').length !== 2 || said.split('[^1]').length !== 3) throw new Error('showcase.md has other words by now')
const files = { '山中来信.md': said, '读书笔记.md': '# 读书笔记', '草稿/第三章.md': '# 第三章', '采购清单.md': 'x' }
const settled = (t) => t.page.evaluate(() => new Promise((r) => setTimeout(r, 700)))
const wear = async (t, id) => {
  await t.cmd('theme', id)
  await t.page.waitForFunction((x) => document.querySelectorAll('#theme').length === 1 && document.getElementById('theme').dataset.id === x, id)
}

const one = async () => {
  const t = await start({ open: '山中来信.md', files, settings: { sidebarVisible: true, sidebarMode: 'files', fileView: 'tree', toolboxShown: true, toolboxOpen: false } })
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 820))
  await t.page.evaluate((p) => window.__app.openPath(p, { beside: true }), join(t.work, '读书笔记.md'))
  await t.page.locator('.tab').first().click()
  await t.caret('誊写第三章', 5)
  await t.type('。')
  // The version would soon be an old one.
  await t.page.addStyleTag({ content: '.status-update { visibility: hidden }' })
  await t.page.mouse.move(700, 790)
  await t.page.evaluate(() => { document.getElementById('content').scrollTop = 0 })
  await settled(t)
  await t.page.screenshot({ path: join(root, 'docs/sujian.png') })
  await t.close()
}

const [ACROSS, W, H, GAP] = [3, 560, 390, 16]
const others = ['minimal', 'zhuqing', 'github', 'tuzhi', 'serif', 'newspaper', 'xinjian', 'xuetao', 'night', 'dengxia', 'ciqing', 'beita']
const all = async () => {
  const t = await start({ open: '山中来信.md', files: { ...files, '山中来信.md': doc }, settings: { sidebarVisible: true, sidebarMode: 'files', fileView: 'tree', showStatusBar: false } })
  await t.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(...s), [2 * W, 2 * H])
  const shots = []
  for (const id of others) {
    await wear(t, id)
    await t.page.evaluate(() => { document.getElementById('content').scrollTop = 0 })
    await settled(t)
    shots.push((await t.page.screenshot()).toString('base64'))
  }
  const jpg = await t.page.evaluate(async ([shots, across, w, h, gap]) => {
    const c = document.createElement('canvas')
    c.width = across * w + (across - 1) * gap
    c.height = Math.ceil(shots.length / across) * (h + gap) - gap
    const p = c.getContext('2d')
    p.fillStyle = '#fff'
    p.fillRect(0, 0, c.width, c.height)
    p.imageSmoothingQuality = 'high'
    for (const [i, s] of shots.entries()) p.drawImage(await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()), (i % across) * (w + gap), Math.floor(i / across) * (h + gap), w, h)
    return c.toDataURL('image/jpeg', 0.86).split(',')[1]
  }, [shots, ACROSS, W, H, GAP])
  writeFileSync(join(root, 'docs/themes.jpg'), Buffer.from(jpg, 'base64'))
  await t.close()
}
await Promise.all([one(), all()])
