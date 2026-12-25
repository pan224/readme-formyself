/** Proofreading: what is found stands in a list and in the text, and is changed one by one, or all of a kind. */
import { join } from 'node:path'
import { assert, suite } from './harness.mjs'

const fill = '这一段没有什么可说的。\n\n'.repeat(60)
const MD = `# 滤波,说明\n\n**测量**的结果大约10ms，用 IMU 和 imu 测量。\n\n原样  保留的   一段\n\n${fill}他说"很好",然后的的确确走了（没有回来。\n\n这是的的结果，见 \`a,b\` 和 IMU。\n`

const rows = (t) => t.page.evaluate(() => [...document.querySelectorAll('.proof-row')].map((x) => [...x.querySelector('.proof-text').children].map((y) => ({ DEL: '-', INS: '+', MARK: '?' }[y.tagName] ?? '') + (y.tagName === 'SPAN' ? '' : y.textContent)).filter(Boolean).join(' ') + (x.classList.contains('active') ? '*' : '')))
const kinds = (t) => t.page.evaluate(() => [...document.querySelectorAll('.proof-kinds button')].map((x) => x.textContent + (x.classList.contains('active') ? '*' : '')))
const marks = (t) => t.page.evaluate(() => [...document.querySelectorAll('#write .md-proof')].map((x) => x.textContent + (x.classList.contains('md-proof-now') ? '*' : '')))
const until = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 5000 })
const count = (t, n) => until(t, (n) => document.querySelectorAll('.proof-row').length === n, n)
const seen = (t) => until(t, () => { const r = document.querySelector('.md-proof-now')?.getBoundingClientRect(), c = document.getElementById('content').getBoundingClientRect(); return r && r.top >= c.top && r.bottom <= c.bottom })

await suite('proof', { open: 'a.md', files: { 'a.md': MD, 'b.md': '第二篇,只有一处。\n', 'c.md': '# 没有问题\n\n都好。\n' } }, {
  'lists what is found and marks it in the text': async (t) => {
    await t.load(MD)
    await t.press('F7')
    await count(t, 7)
    assert.deepEqual(await rows(t), ['-, +，', '-10ms +10 ms', '-imu +IMU', '-"很好" +“很好”', '-, +，', '?（', '-的的 +的'])
    assert.deepEqual(await kinds(t), ['全部7*', '标点2', '引号1', '空格1', '重复1', '括号1', '用词1'])
    assert.deepEqual(await marks(t), [',', '10ms', 'imu', '"很好"', ',', '（', '的的'])
    assert.equal(await t.page.evaluate(() => window.__app.editor.dirty), false)
  },
  'goes from one to the next with the keys, changes or leaves it': async (t) => {
    await t.press('ArrowDown', 'ArrowDown')
    assert.equal((await rows(t))[1], '-10ms +10 ms*')
    await t.shot('proof')
    await t.press('Enter')
    await count(t, 6)
    // The next one is at hand.
    assert.equal((await rows(t))[1], '-imu +IMU*')
    await t.press('Delete')
    await count(t, 5)
    assert.equal((await rows(t))[1], '-"很好" +“很好”*')
    await seen(t)
    await t.press('Enter', 'Enter')
    await count(t, 3)
    // Only the author knows where the other bracket goes.
    assert.equal((await rows(t))[1], '?（*')
    assert.equal(await t.page.locator('.proof-fix').count(), 0)
    await t.press('Enter')
    await count(t, 3)
    assert.equal(await t.text(), MD.replace('10ms', '10 ms').replace('"很好",', '“很好”，'))
  },
  'each change is one step back': async (t) => {
    await t.press('Escape', 'Control+z')
    await count(t, 4)
    assert.equal(await t.text(), MD.replace('10ms', '10 ms').replace('"很好"', '“很好”'))
    await t.press('Control+z', 'Control+z')
    await count(t, 6)
    assert.equal(await t.text(), MD)
    assert.equal(await t.page.evaluate(() => window.__app.editor.dirty), false)
  },
  'follows what is typed': async (t) => {
    await t.caret('没有回来。', 4)
    await t.type('）')
    await count(t, 5)
    assert.ok(!(await kinds(t)).join().includes('括号'))
  },
  'one kind can be looked at, or not at all': async (t) => {
    await t.page.locator('.proof-kinds button', { hasText: '标点' }).click()
    await count(t, 2)
    assert.deepEqual(await marks(t), [',', ','])
    await t.page.locator('.proof-foot button', { hasText: '不检查标点' }).click()
    await count(t, 3)
    assert.ok(!(await kinds(t)).join().includes('标点'))
    await t.page.locator('.proof-foot button', { hasText: '重新检查标点' }).click()
    await count(t, 5)
    await t.page.locator('.proof-foot button', { hasText: '忽略过的' }).click()
    await count(t, 6)
  },
  'another spelling can be preferred': async (t) => {
    await t.page.locator('.proof-row').filter({ has: t.page.locator('del', { hasText: 'imu' }) }).click()
    assert.match(await t.page.locator('.proof-why').textContent(), /IMU 2，imu 1/)
    await t.page.locator('.proof-do button', { hasText: '统一成 imu' }).click()
    await until(t, () => document.querySelectorAll('.proof-kinds button').length && [...document.querySelectorAll('.proof-kinds button')].at(-1).textContent === '用词2')
    assert.deepEqual((await rows(t)).filter((x) => /imu/i.test(x)).map((x) => x.replace('*', '')), ['-IMU +imu', '-IMU +imu'])
  },
  'all of a kind can be changed at once': async (t) => {
    const buttons = () => t.page.evaluate(() => [...document.querySelectorAll('.proof-all button')].map((x) => x.textContent.replace(/^改/, '') + x.dataset.count))
    const put = (name) => t.page.locator('.proof-all button', { hasText: name }).click()
    const md = '# 滤波,说明\n\n**测量**的结果大约10ms, 用 IMU 和 imu 测量,见 `a,b` 和 IMU。\n\n原样  保留的   一段\n\n甲,乙,丙\n\n' + '第一,第二。\n\n'.repeat(230) + '他说"很好"的的确确,走了（没有。'
    await t.load(md)
    await until(t, () => document.querySelector('.proof-all button')?.dataset.count === '236')
    // The other spelling was preferred before.
    assert.deepEqual(await buttons(), ['标点236', '引号1', '用词2', '空格1'])
    await t.shot('proof-all')
    // One is left alone.
    await t.page.locator('.proof-row').nth(6).click()
    assert.equal((await rows(t))[6], '-, +，*')
    await t.press('Delete')
    await until(t, () => document.querySelector('.proof-all button').dataset.count === '235')
    const top = () => t.page.evaluate(() => document.getElementById('content').scrollTop)
    const before = await top()
    await put('标点')
    await until(t, () => document.querySelector('.md-toast')?.textContent.startsWith('改正了 235 处标点'))
    // All of them, not only those that are listed, and nothing else.
    const fixed = md.replaceAll('第一,', '第一，').replace('波,说', '波，说').replace('ms, 用', 'ms，用').replace('量,见', '量，见').replace('确,走', '确，走').replace('乙,丙', '乙，丙')
    assert.equal((await t.text()).trimEnd(), fixed)
    assert.ok(Math.abs(await top() - before) < 2)
    assert.deepEqual(await buttons(), ['引号1', '用词2', '空格1'])
    // What was left alone goes on being so, though the words around it are others now.
    assert.ok(!(await kinds(t)).join().includes('标点'))
    await put('引号')
    await until(t, () => document.querySelector('.md-toast')?.textContent.startsWith('改正了 1 处引号'))
    assert.equal((await t.text()).trimEnd(), fixed.replace('"很好"', '“很好”'))
    await t.page.locator('.md-toast button', { hasText: '撤销' }).click()
    await until(t, () => [...document.querySelectorAll('.proof-all button')].some((x) => x.textContent === '改引号'))
    assert.equal((await t.text()).trimEnd(), fixed)
    // One step back each.
    await t.cmd('undo')
    assert.equal((await t.text()).trimEnd(), md)
    // In the view of a kind there is only its own button.
    await t.page.locator('.proof-kinds button', { hasText: '空格' }).click()
    assert.deepEqual(await buttons(), ['正这 1 处1'])
    await put('改正这 1 处')
    await until(t, () => document.querySelector('.md-toast')?.textContent.startsWith('改正了 1 处空格'))
    // Too late for the button in the message.
    await t.page.evaluate(() => { const { view } = window.__app.editor; view.dispatch(view.state.tr.insertText('新', 1)) })
    await t.page.locator('.md-toast button', { hasText: '撤销' }).click()
    await until(t, () => document.querySelector('.md-toast')?.textContent.startsWith('之后又改过'))
    assert.match(await t.text(), /^# 新滤波,说明\n\n.*大约10 ms, 用/)
  },
  'belongs to the document in view': async (t) => {
    const go = (name) => t.page.evaluate((p) => window.__app.openPath(p), join(t.work, name))
    await go('b.md')
    await until(t, () => document.querySelectorAll('.proof-row').length === 1 && document.querySelectorAll('#write .md-proof').length === 1)
    assert.deepEqual(await rows(t), ['-, +，'])
    // An earlier version is not for changing.
    await t.caret('第二篇', 0)
    await t.type('在')
    await t.cmd('save')
    await until(t, () => !window.__app.editor.dirty)
    await t.cmd('history')
    await t.page.locator('.history-list button').nth(1).click()
    await until(t, () => window.__app.version && document.querySelector('.proof-head').textContent.startsWith('回到页面'))
    assert.deepEqual(await marks(t), [])
    await t.press('Escape')
    await count(t, 1)
    await t.cmd('history')
    await go('c.md')
    await until(t, () => document.querySelector('.proof-head').textContent === '没有发现问题')
    await t.shot('proof-none')
    await t.cmd('close')
    await t.cmd('close')
    await until(t, () => window.__app.file.path.endsWith('a.md') && document.querySelectorAll('.proof-row').length > 3)
  },
  'waits in source mode, and goes with the list': async (t) => {
    await t.load(MD)
    // The other spelling is still the one preferred.
    await count(t, 8)
    await t.cmd('sourceMode')
    await until(t, () => document.querySelector('.proof-head').textContent.startsWith('回到页面'))
    await t.press('F7')
    await count(t, 8)
    assert.equal(await t.page.evaluate(() => !!window.__app.editor.source), false)
    await t.press('Escape')
    await t.cmd('outline')
    assert.deepEqual(await marks(t), [])
    assert.equal(await t.page.locator('.sidebar-tabs button', { hasText: '校对' }).isVisible(), false)
  }
})
