/** What is still open in a text when it is exported: said in one line below the message, never in the way, and listed in the side bar when somebody wants to know. */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const fill = '这一段没有什么可说的。\n\n'.repeat(50)
const MD = `# 报告

开头<!-- 这里换成新的测量 -->。见[另一篇](b.md#结论)、[没有的](c.md)、[少一章](b.md#附录)和[数据](d.csv)。

${fill}- [ ] 补一张**照片**
- [x] 做完了
- [ ] 核对数字

![在的](a.png)

![不在的](x.png)

<!-- 记得
删掉 -->
`
const files = { 'a.md': MD, 'a.png': PNG, 'b.md': '# 二\n\n## 结论\n\n好。\n', 'd.csv': '1\n', '好的.md': '# 没有问题\n\n都写完了。\n' }

const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 8000 })
const toast = (t) => t.page.evaluate(() => document.querySelector('.md-toast')?.textContent ?? '')
const rows = (t) => t.page.evaluate(() => [...document.querySelectorAll('.proof-row')].map((x) => [x.querySelector('small')?.textContent, x.querySelector('mark').textContent].join(' ')))
const kinds = (t) => t.page.evaluate(() => [...document.querySelectorAll('.proof-kinds button')].map((x) => x.textContent + (x.classList.contains('active') ? '*' : '')))
const LINE = '还有 1 张找不到的图、2 个断链、2 个待办、2 条批注'
const ALL = ['批注 这里换成新的测量', '断链 没有的', '断链 少一章', '待办 补一张照片', '待办 核对数字', '缺图 不在的', '批注 记得 删掉']

await suite('ends', { files, open: 'a.md' }, {
  'an export is done as ever, and says what is still open': async (t) => {
    const to = join(t.work, 'out.html')
    await t.saveTo(to)
    await t.cmd('export', 'html')
    await wait(t, (line) => document.querySelector('.md-toast')?.textContent.includes(line), LINE)
    assert.match(await toast(t), /^已导出到 out\.html/)
    await t.shot('ends-toast')
    const html = readFileSync(to, 'utf8')
    assert.ok(html.includes('补一张') && !html.includes('换成新的测量'))
    assert.ok(!await t.page.evaluate(() => window.__app.dirty || document.querySelector('.proof')?.checkVisibility()))
  },
  'one click lists them, a click on one goes there': async (t) => {
    await t.page.click('.md-toast > div button')
    await wait(t, () => document.querySelectorAll('.proof-row').length === 7)
    assert.deepEqual(await rows(t), ALL)
    assert.deepEqual(await kinds(t), ['全部0', '收尾7*'])
    await t.page.evaluate(() => [...document.querySelectorAll('.proof-row')][5].click())
    await wait(t, () => { const r = document.querySelector('#write .md-image img[src*="x.png"], #write .md-image-error, #write .md-image')?.getBoundingClientRect(); return r && r.top > 0 && r.bottom < innerHeight })
    assert.equal(await t.page.evaluate(() => document.querySelector('.proof-why').textContent), '找不到 x.png')
    await t.shot('ends-list')
  },
  'what is done or left alone goes from the list': async (t) => {
    const left = (n) => wait(t, (n) => document.querySelectorAll('.proof-row').length === n, n)
    // Leaving one alone is remembered, for the next export as well.
    await t.page.evaluate(() => [...document.querySelectorAll('.proof-row')][6].click())
    await t.page.evaluate(() => [...document.querySelectorAll('.proof-do button')].find((x) => x.textContent === '忽略').click())
    await left(6)
    await t.page.locator('#write .md-task-list-item > input').last().click()
    await left(5)
    // A file that has come meanwhile is found when somebody asks again.
    writeFileSync(join(t.work, 'x.png'), PNG)
    writeFileSync(join(t.work, 'c.md'), '# 三\n')
    await t.page.evaluate(() => window.__app.sidebar.show('outline'))
    await t.press('F7')
    await wait(t, () => [...document.querySelectorAll('.proof-kinds button')].some((x) => x.textContent === '收尾3'))
    rmSync(join(t.work, 'c.md'))
    const to = join(t.work, 'out2.html')
    await t.saveTo(to)
    await t.cmd('export', 'html')
    await wait(t, () => document.querySelector('.md-toast')?.textContent.includes('还有 2 个断链、1 个待办、1 条批注'))
    assert.ok(existsSync(to))
  },
  'whoever does not want to hear of it, does not, and a finished text has none': async (t) => {
    const exported = async (name) => {
      await t.saveTo(join(t.work, name))
      await t.page.evaluate(() => document.querySelector('.md-toast')?.remove())
      await t.cmd('export', 'html')
      await wait(t, (name) => document.querySelector('.md-toast')?.textContent.includes(name), name)
      await t.page.waitForTimeout(500)
      return toast(t)
    }
    await t.page.evaluate(() => [...document.querySelectorAll('.proof-kinds button')].find((x) => x.textContent.startsWith('收尾')).click())
    await t.page.evaluate(() => [...document.querySelectorAll('.proof-foot button')].find((x) => x.textContent === '不检查收尾').click())
    assert.ok(!(await exported('out3.html')).includes('还有'))
    await t.page.evaluate(() => [...document.querySelectorAll('.proof-foot button')].find((x) => x.textContent === '重新检查收尾').click())
    assert.ok((await exported('out4.html')).includes('还有'))
    await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, '好的.md'))
    await wait(t, () => window.__app.name === '好的.md')
    assert.ok(!(await exported('out5.html')).includes('还有'))
  }
})
