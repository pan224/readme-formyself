/** The folder that is called after a document, for its images and other files: it goes where the document goes. */
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, start } from './harness.mjs'

const svg = (width) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="10"><rect width="100%" height="100%" fill="teal"/></svg>`
const vcd = '$timescale 1ns $end\n$var reg 1 ! a $end\n$enddefinitions $end\n#0\n0!\n#5\n1!\n'
const wave = (path) => `\`\`\`wavedrom\n// ${path}，从 5 ns 起\n{ signal: [{ name: "a", wave: "01" }] }\n\`\`\`\n`
let t
const at = (...p) => join(t.work, ...p)
const read = (p) => readFileSync(at(p), 'utf8').replace(/\r\n/g, '\n')
/** All files below a folder of the documents, which may not be there. */
const tree = (dir = '.') => (existsSync(at(dir)) ? readdirSync(at(dir), { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => join(x.parentPath, x.name).slice(at(dir).length + 1).replaceAll('\\', '/')).sort() : null)
const until = (f, x) => t.page.waitForFunction(f, x, { timeout: 5000 })
const show = async (name) => { await t.page.evaluate((p) => window.__app.openPath(p), at(name)); await until((n) => window.__app.name === n && !window.__app.tab.left, name) }
const rename = (from, to) => t.page.evaluate(([p, n]) => window.__app.sidebar.op('rename', p, n), [at(from), to])
const add = (...names) => t.page.evaluate((paths) => window.__app.images.insertPaths(paths), names.map((n) => at(n)))
const settled = () => t.page.evaluate(() => window.__app.inTurn(async () => {}))
const dirty = () => t.page.evaluate(() => window.__app.dirty)
const widths = () => t.page.evaluate(async () => {
  const all = [...document.querySelectorAll('#write .md-image img')]
  await Promise.all(all.map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r }))))
  return all.map((i) => i.naturalWidth)
})
const step = async (label, options, work) => {
  t = await start({ ...options, settings: { sidebarVisible: true, ...options.settings } })
  try {
    await work()
    if (t.errors.length) throw new Error(t.errors.splice(0).join('\n'))
    console.log(`  ok    folders › ${label}`)
  } catch (e) { console.log(`  FAIL  folders › ${label}\n        ${String(e.stack ?? e).split('\n').slice(0, 24).join('\n        ')}`); process.exitCode = 1 } finally { await t.close() }
}
const pics = { 'p/猫.svg': svg(11), 'p/狗.svg': svg(12), 'p/鸟.svg': svg(13) }

const steps = [
  () => step('an image goes there, and so does the folder when the document gets another name', {
    files: { ...pics, '甲.md': '# 甲\n\n一\n', '乙.md': '# 乙\n\n![](asset/%E7%94%B2/image/甲-1-猫.svg)\n' }, open: '甲.md'
  }, async () => {
    await t.caret('一', 1)
    await add('p/猫.svg', 'p/狗.svg')
    assert.ok(await t.page.evaluate(() => window.__app.save()))
    assert.deepEqual(tree('asset'), ['甲/image/甲-1-猫.svg', '甲/image/甲-2-狗.svg'])
    // Text that is not saved, and a picture that is not in the file yet.
    await add('p/鸟.svg')
    const before = read('甲.md')
    assert.ok(await dirty())
    await rename('甲.md', '新 (1).md'); await settled()
    assert.deepEqual(tree('asset'), ['新 (1)/image/甲-1-猫.svg', '新 (1)/image/甲-2-狗.svg', '新 (1)/image/甲-3-鸟.svg', '甲/image/甲-1-猫.svg'].sort())
    // Somebody who throws the unsaved text away finds a document that shows its pictures.
    assert.equal(read('新 (1).md'), before.replaceAll('asset/甲/', 'asset/新%20%281%29/'))
    assert.equal(read('乙.md'), '# 乙\n\n![](asset/%E7%94%B2/image/甲-1-猫.svg)\n')
    assert.ok(await dirty())
    assert.deepEqual(await widths(), [11, 12, 13])
    // Undoing leads to where the pictures are now.
    await t.press('Control+z')
    assert.deepEqual(await widths(), [11, 12])
    await t.press('Control+z')
    assert.deepEqual(await widths(), [])
    await t.press('Control+y', 'Control+y')
    assert.deepEqual(await widths(), [11, 12, 13])
    assert.doesNotMatch(await t.text(), /甲\/image/)
    // Names go on following the chapter. One that another document shows is a copy here, so it does too.
    await t.caret('甲', 1); await t.type('子'); await t.cmd('save')
    await until(() => !window.__app.dirty)
    assert.deepEqual(tree('asset/新 (1)'), ['image/甲子-1-猫.svg', 'image/甲子-2-狗.svg', 'image/甲子-3-鸟.svg'])
    assert.deepEqual(tree('asset/甲'), ['image/甲-1-猫.svg'])
    assert.deepEqual(await widths(), [11, 12, 13])
  }),
  () => step('it does so for documents in other tabs and for those not open, with waveforms and every way to write an address', {
    files: {
      '看.md': '# 看\n',
      '关.md': `![a](asset/关/image/1.svg) [b](<asset/关/image/1.svg>) ![r][r]\n\n<img src='./asset/关/image/2.svg' width="50%">\n\n${wave('asset/关/other/t b.vcd')}\n\`asset/关/image/1.svg\`\n\n[r]: asset/%E5%85%B3/image/3.svg "t"\n`,
      '净.md': '# 净\n\n![](asset/净/image/净-1.svg)\n', '脏.md': '# 脏\n\n![](asset/脏/image/脏-1.svg)\n\n尾\n',
      ...Object.fromEntries([1, 2, 3].map((n) => [`asset/关/image/${n}.svg`, svg(20 + n)])), 'asset/关/other/t b.vcd': vcd, 'asset/净/image/净-1.svg': svg(31), 'asset/脏/image/脏-1.svg': svg(32)
    },
    open: '净.md'
  }, async () => {
    await show('脏.md'); await t.caret('尾', 1); await t.type('巴')
    await show('看.md')
    for (const [a, b] of [['关.md', '开.md'], ['净.md', '净净.md'], ['脏.md', '脏脏.md']]) await rename(a, b)
    await settled()
    assert.equal(read('开.md'), `![a](asset/开/image/1.svg) [b](<asset/开/image/1.svg>) ![r][r]\n\n<img src='./asset/开/image/2.svg' width="50%">\n\n${wave('asset/开/other/t b.vcd')}\n\`asset/关/image/1.svg\`\n\n[r]: asset/%E5%BC%80/image/3.svg "t"\n`)
    assert.deepEqual(tree('asset'), ['净净/image/净-1.svg', '开/image/1.svg', '开/image/2.svg', '开/image/3.svg', '开/other/t b.vcd', '脏脏/image/脏-1.svg'].sort())
    // A dialog would be reported: nobody else has changed these files.
    await show('净净.md')
    assert.deepEqual([await widths(), await dirty(), await t.text()], [[31], false, '# 净\n\n![](asset/净净/image/净-1.svg)\n'])
    await t.press('Control+End'); await t.type('了'); await t.cmd('save'); await until(() => !window.__app.dirty)
    await show('脏脏.md')
    assert.deepEqual([await widths(), await dirty(), await t.text()], [[32], true, '# 脏\n\n![](asset/脏脏/image/脏-1.svg)\n\n尾巴\n'])
    await t.cmd('save'); await until(() => !window.__app.dirty)
    assert.equal(read('脏脏.md'), '# 脏\n\n![](asset/脏脏/image/脏-1.svg)\n\n尾巴\n')
  }),
  () => step('nothing is lost where the name is taken, or another document has the same one', {
    files: {
      '甲.md': '![](asset/甲/image/1.svg)\n', 'asset/甲/image/1.svg': svg(11), 'asset/乙/image/1.svg': svg(12),
      '丙.md': '![](asset/丙/image/1.svg)\n', '丙.txt': '![](asset/丙/image/2.svg)\n', 'asset/丙/image/1.svg': svg(13), 'asset/丙/image/2.svg': svg(14), 'asset/丙/image/3.svg': svg(15)
    }, open: '甲.md'
  }, async () => {
    await rename('甲.md', '乙.md'); await settled()
    assert.deepEqual([read('乙.md'), await widths(), tree('asset/甲'), tree('asset/乙')], ['![](asset/甲/image/1.svg)\n', [11], ['image/1.svg'], ['image/1.svg']])
    await rename('丙.txt', '丁.txt'); await settled()
    assert.deepEqual([read('丁.txt'), tree('asset/丁'), tree('asset/丙')], ['![](asset/丁/image/2.svg)\n', ['image/2.svg'], ['image/1.svg', 'image/3.svg']])
  }),
  () => step('it is copied by a save under another name, and moved with all that is in it to another folder', {
    files: {
      '甲.md': `# 甲\n\n![](asset/甲/image/甲-1.svg)\n\n![](image_md/旧.svg)\n\n${wave('asset/甲/other/t.vcd')}`,
      'asset/甲/image/甲-1.svg': svg(11), 'asset/甲/image/多余.svg': svg(19), 'asset/甲/other/t.vcd': vcd, 'image_md/旧.svg': svg(12), 'sub/x.md': 'x\n'
    }, open: '甲.md'
  }, async () => {
    await t.saveTo(at('乙.md')); await t.cmd('saveAs')
    await until(() => window.__app.name === '乙.md' && !window.__app.dirty && !window.__app.saving)
    assert.equal(read('乙.md'), read('甲.md').replaceAll('asset/甲', 'asset/乙'))
    assert.deepEqual([tree('asset/甲'), tree('asset/乙'), await widths()], [['image/多余.svg', 'image/甲-1.svg', 'other/t.vcd'].sort(), ['image/甲-1.svg', 'other/t.vcd'], [11, 12]])
    await t.saveTo(at('sub/丙.md')); await t.cmd('saveAs')
    await until(() => window.__app.name === '丙.md' && !window.__app.dirty && !window.__app.saving)
    assert.deepEqual([tree('sub/asset/丙'), tree('sub/image_md'), await widths()], [['image/旧.svg', 'image/甲-1.svg', 'other/t.vcd'].sort(), null, [11, 12]])
    await show('甲.md')
    await t.page.evaluate(([a, b]) => window.__app.sidebar.op('move', a, b), [at('甲.md'), at('sub')])
    await until(() => /sub/.test(window.__app.file.path))
    assert.deepEqual([tree('sub/asset/甲'), tree('asset'), tree('sub/image_md'), tree('image_md')], [['image/多余.svg', 'image/甲-1.svg', 'other/t.vcd'].sort(), ['乙/image/甲-1.svg', '乙/other/t.vcd'], ['旧.svg'], ['旧.svg']])
    assert.equal(existsSync(at('asset/甲')), false)
    assert.deepEqual(await widths(), [11, 12])
  }),
  () => step('no other empty folder goes with a document that moves, and no link to a folder', {
    files: { '甲.md': '# 甲\n\n![](猫.svg)\n', '猫.svg': svg(11), '乙/乙.md': '# 乙\n\n![](asset/乙/image/狗.svg)\n', '图库/乙/image/狗.svg': svg(12), '图库/别的.svg': svg(13), 'sub/丙.md': '丙\n' }, open: '甲.md',
    settings: { imageFolder: './' }
  }, async () => {
    // As in a repository whose references are packed: git does not know it any more without these.
    const empty = ['.git/refs/heads', '.git/refs/tags', '.git/objects/info', '第5章（待写）/草图', 'sub/待写']
    for (const d of empty) mkdirSync(at(d), { recursive: true })
    symlinkSync(at('图库'), at('乙/asset'), 'junction')
    await t.page.evaluate(([p, d]) => window.__app.sidebar.op('move', p, d), [at('甲.md'), at('sub')]); await settled()
    assert.deepEqual(tree('sub'), ['丙.md', '猫.svg', '甲.md'].sort())
    assert.ok(!existsSync(at('猫.svg')))
    for (const d of empty) assert.ok(existsSync(at(d)), d)
    // The folder of a document that is reached through a link: the document takes its own along, the link stays for the others.
    await t.page.evaluate(() => window.cinnabar.setSettings({ imageFolder: './asset/${filename}/image' }))
    await t.page.evaluate(([p, d]) => window.__app.sidebar.op('move', p, d), [at('乙/乙.md'), at('sub')]); await settled()
    assert.ok(lstatSync(at('乙/asset')).isSymbolicLink())
    assert.ok(existsSync(at('乙/asset/别的.svg')))
  }),
  () => step('a tab out of view keeps its images when its document gets another name and then another place', {
    files: { '章/甲.md': '# 甲\n\n![](asset/甲/image/甲-1.svg) ![](<asset/甲/image/my pic (1).svg>)\n', '章/乙.md': '# 乙\n\n![](asset/乙/image/乙-1.svg)\n\n尾\n', '章/asset/甲/image/甲-1.svg': svg(11), '章/asset/甲/image/my pic (1).svg': svg(12), '章/asset/乙/image/乙-1.svg': svg(13), '别的.md': '别的\n', '新/丁.md': '丁\n' }, open: '别的.md'
  }, async () => {
    await t.page.evaluate((p) => window.__app.sidebar.setFolder(p), t.work)
    const open = async (path) => { await t.page.evaluate((p) => window.__app.openPath(p), at(path)); await until((n) => window.__app.name === n && !window.__app.tab.left, path.split('/').at(-1)) }
    await open('章/甲.md')
    await open('章/乙.md')
    await t.caret('尾', 1)
    await t.type('加')
    await open('别的.md')
    await rename('章/甲.md', '丙.md'); await rename('章/乙.md', '戊.md')
    await t.page.evaluate(([p, d]) => window.__app.sidebar.op('move', p, d), [at('章/丙.md'), at('新')])
    await rename('章', '第一章'); await settled()
    const right = ['# 甲\n\n![](asset/丙/image/甲-1.svg) ![](<asset/丙/image/my pic (1).svg>)\n', '# 乙\n\n![](asset/戊/image/乙-1.svg)\n\n尾\n']
    assert.deepEqual([read('新/丙.md'), read('第一章/戊.md')], right)
    await open('新/丙.md'); await settled()
    assert.deepEqual([await t.text(), await dirty(), await widths()], [right[0], false, [11, 12]])
    await open('第一章/戊.md'); await settled()
    assert.deepEqual([await t.text(), await dirty(), await widths()], [right[1].replace('尾', '尾加'), true, [13]])
    assert.deepEqual([read('新/丙.md'), read('第一章/戊.md')], right)
  }),
  () => step('the folder keeps its name if the document cannot be written, and whole paths follow a move', {
    files: { '甲.md': '# 甲\n\n![](asset/甲/image/甲-1.svg)\n', '乙.md': '乙\n', 'asset/甲/image/甲-1.svg': svg(11), 'asset/乙/image/乙-1.svg': svg(12), '新/丁.md': '丁\n' }, open: '乙.md'
  }, async () => {
    writeFileSync(at('乙.md'), `# 乙\n\n![](${at('asset/乙/image/乙-1.svg').replaceAll('\\', '/')})\n`)
    chmodSync(at('甲.md'), 0o444)
    await rename('甲.md', '丙.md'); await settled()
    assert.match(await t.page.locator('.md-toast').innerText(), /“丙\.md”现在写不进去（.*[^。]），它的图片文件夹保留原来的名字。/)
    assert.deepEqual([read('丙.md'), tree('asset/甲')], ['# 甲\n\n![](asset/甲/image/甲-1.svg)\n', ['image/甲-1.svg']])
    chmodSync(at('丙.md'), 0o666)
    await t.page.evaluate(([p, d]) => window.__app.sidebar.op('move', p, d), [at('乙.md'), at('新')]); await settled()
    await until(() => window.__app.editor.getText().includes('/新/asset/'))
    assert.equal(read('新/乙.md'), await t.text())
    assert.deepEqual([await dirty(), await widths()], [false, [12]])
  }),
  () => step('a copy in another folder leads to the same places as the document it was made from', {
    files: { '甲.md': '# 甲\n\n[乙](乙.md#二) [附件](图/x.pdf) ![][p] ![](asset/甲/image/甲-1.svg) [没有](没有.md)\n\n[p]: 图/猫.svg\n', '乙.md': '# 二\n', '图/x.pdf': 'x', '图/猫.svg': svg(11), 'asset/甲/image/甲-1.svg': svg(12), '新/丁.md': '丁\n' }, open: '甲.md'
  }, async () => {
    await t.saveTo(at('新/丙.md'))
    assert.ok(await t.page.evaluate(() => window.__app.save({ as: true })))
    assert.equal(read('新/丙.md'), '# 甲\n\n[乙](../乙.md#二) [附件](../图/x.pdf) ![][p] ![](asset/丙/image/甲-1.svg) [没有](没有.md)\n\n[p]: ../图/猫.svg\n')
    assert.deepEqual(await widths(), [11, 12])
  }),
  () => step('images of the same name in the folders of other documents do not hold a name', {
    files: { '甲.md': '# 概述\n\n![](asset/甲/image/概述-1.svg)\n', '乙.md': '# 概述\n\n![](asset/乙/image/概述-1.svg)\n', 'asset/甲/image/概述-1.svg': svg(11), 'asset/乙/image/概述-1.svg': svg(12) }, open: '甲.md'
  }, async () => {
    await t.caret('概述', 2); await t.type('表'); await t.cmd('save'); await until(() => !window.__app.dirty)
    assert.deepEqual([read('甲.md'), tree('asset')], ['# 概述表\n\n![](asset/甲/image/概述表-1.svg)\n', ['乙/image/概述-1.svg', '甲/image/概述表-1.svg'].sort()])
    // Up to now they were in a folder for all; there names follow as well.
    writeFileSync(at('丙.md'), '# 早\n\n![](image_md/早-1.svg)\n'); mkdirSync(at('image_md')); writeFileSync(at('image_md/早-1.svg'), svg(13))
    await show('丙.md'); await t.caret('早', 1); await t.type('晨'); await t.cmd('save'); await until(() => !window.__app.dirty)
    assert.deepEqual([read('丙.md'), tree('image_md')], ['# 早晨\n\n![](image_md/早晨-1.svg)\n', ['早晨-1.svg']])
  }),
  () => step('those of an older version are brought there when somebody asks for it, and back if the save fails', {
    files: {
      '甲.md': `# 甲\n\n![](image_md/甲-1-x.svg)\n\n![](image_md/共.svg)\n\n![](image_md/码.svg)\n\n![](p/猫.svg)\n\n![](asset/旧名/image/旧.svg)\n\n![r][r]\n\n${wave('image_md/t.vcd')}\n\`image_md/码.svg\`\n\n[r]: image_md/%E7%94%B2-1-x.svg\n`,
      '乙.md': '![](image_md/共.svg)\n', ...pics, 'image_md/甲-1-x.svg': svg(21), 'image_md/共.svg': svg(22), 'image_md/码.svg': svg(23), 'image_md/t.vcd': vcd, 'asset/旧名/image/旧.svg': svg(24), 'asset/甲/image/共.svg': svg(29)
    }, open: '甲.md', settings: { sidebarMode: 'files' }
  }, async () => {
    const [text, files] = [read('甲.md'), tree()]
    assert.deepEqual(await t.asks(2, () => t.cmd('imagesGather')), { message: '把 6 个图片和波形文件移到 asset/甲？', detail: '文中的地址会一起改好，文档随后保存。\n其中 3 个别处也在用，会复制一份，原来的留着。\n有 1 个来自别的文件夹（p）。如果是程序往那里画的图，以后新画的不会再出现在文中。' })
    assert.deepEqual([read('甲.md'), tree(), await dirty()], [text, files, false])
    // Somebody else changes the file just then, and the user keeps out.
    await t.page.evaluate(() => { window.__app.file.mtime -= 5000 })
    await t.app.evaluate(({ dialog }) => { const say = [0, 2]; dialog.showMessageBox = async () => ({ response: say.shift(), checkboxChecked: false }) })
    assert.equal(await t.page.evaluate(() => window.__app.save({ gather: true })), false)
    assert.deepEqual([read('甲.md'), tree(), await t.text(), await widths()], [text, files, text, [21, 22, 23, 11, 24, 21]])
    await t.page.evaluate(() => { window.__app.file.mtime += 5000 })
    await t.answer(0)
    assert.equal(await t.page.evaluate(() => window.__app.save({ gather: true })), true)
    const now = `# 甲\n\n![](asset/甲/image/甲-1-x.svg)\n\n![](asset/甲/image/共-1.svg)\n\n![](asset/甲/image/码.svg)\n\n![](asset/甲/image/猫.svg)\n\n![](asset/甲/image/旧.svg)\n\n![r][r]\n\n${wave('asset/甲/other/t.vcd')}\n\`image_md/码.svg\`\n\n[r]: asset/%E7%94%B2/image/%E7%94%B2-1-x.svg\n`
    assert.equal(read('甲.md'), now)
    assert.deepEqual([tree('asset'), tree('image_md')], [['甲/image/共-1.svg', '甲/image/共.svg', '甲/image/旧.svg', '甲/image/甲-1-x.svg', '甲/image/码.svg', '甲/image/猫.svg', '甲/other/t.vcd'].sort(), ['共.svg', '甲-1-x.svg', '码.svg'].sort()])
    assert.deepEqual([await widths(), await dirty()], [[21, 22, 23, 11, 24, 21], false])
    assert.ok(!existsSync(at('p/猫.svg')))
    // Asked again, there is nothing to do. The toolbox has it too, also in source mode.
    await t.cmd('sourceMode'); await t.cmd('toggleToolbox')
    await t.page.locator('#toolbox [data-id=imagesGather]').click()
    await until(() => /都已经在自己的文件夹里/.test(document.querySelector('.md-toast')?.textContent ?? ''))
  }),
  () => step('those in a folder of the author come along too, moved or only copied', {
    files: {
      '甲.md': '# 甲\n\n![](image/一.svg)\n\n![](image/二.svg)\n\n![](三.svg)\n', '甲.html': '<img src="image/一.svg">', '乙.md': '![](image/四.svg)\n', '乙.html': '<img src="image/四.svg">',
      'image/一.svg': svg(31), 'image/二.svg': svg(32), '三.svg': svg(33), 'image/四.svg': svg(34)
    }, open: '甲.md'
  }, async () => {
    const said = await t.asks(1, () => t.cmd('imagesGather'))
    assert.deepEqual(said, { message: '把 3 个图片和波形文件移到 asset/甲？', detail: '文中的地址会一起改好，文档随后保存。\n其中 1 个别处也在用，会复制一份，原来的留着。\n有 3 个来自别的文件夹（image、文档旁边）。如果是程序往那里画的图，以后新画的不会再出现在文中。' })
    await until(() => /asset/.test(window.__app.editor.getText()) && !window.__app.dirty && !window.__app.saving)
    assert.deepEqual([read('甲.md'), tree('asset'), tree('image'), existsSync(at('三.svg')), await widths()],
      ['# 甲\n\n![](asset/甲/image/一.svg)\n\n![](asset/甲/image/二.svg)\n\n![](asset/甲/image/三.svg)\n', ['甲/image/一.svg', '甲/image/二.svg', '甲/image/三.svg'].sort(), ['一.svg', '二.svg', '四.svg'].sort(), true, [31, 32, 33]])
    // Where a page that was exported shows all of them, there is only copying.
    await show('乙.md')
    const only = await t.asks(0, () => t.cmd('imagesGather'))
    assert.deepEqual([only.message, only.detail.split('\n')[1]], ['把 1 个图片和波形文件复制到 asset/乙？', '别处也在用它们，所以原来的留着。'])
    await until(() => /asset/.test(window.__app.editor.getText()) && !window.__app.dirty && !window.__app.saving)
    assert.deepEqual([read('乙.md'), tree('image').length, await widths()], ['![](asset/乙/image/四.svg)\n', 3, [34]])
    // A program may go on writing into a folder that is not ours, so it stays with nothing in it.
    writeFileSync(at('丙.md'), '![](画/五.svg)\n'); mkdirSync(at('画')); writeFileSync(at('画/五.svg'), svg(35))
    await show('丙.md')
    assert.equal((await t.asks(0, () => t.cmd('imagesGather'))).message, '把 1 个图片和波形文件移到 asset/丙？')
    await until(() => /asset/.test(window.__app.editor.getText()) && !window.__app.dirty && !window.__app.saving)
    assert.deepEqual([read('丙.md'), tree('asset/丙'), existsSync(at('画/五.svg')), existsSync(at('画')), await widths()], ['![](asset/丙/image/五.svg)\n', ['image/五.svg'], false, true, [35]])
  }),
  () => step('whenever the app ends, the document leads to files that are there, and what was cut short can be done again', {
    files: { '甲.md': '# 甲\n\n![](asset/甲/image/一.svg)\n\n![](asset/甲/image/二.svg)\n', '乙.md': '# 乙\n\n![](image/三.svg)\n\n![](image/四.svg)\n', 'asset/甲/image/一.svg': svg(11), 'asset/甲/image/二.svg': svg(12), 'image/三.svg': svg(13), 'image/四.svg': svg(14), '新/丁.md': '丁\n' }, open: '甲.md'
  }, async () => {
    // What is there at the moment when a document gets its new place or its new text.
    await t.app.evaluate(() => {
      const need = process.mainModule.require
      const [fs, all] = [need('node:fs'), need('node:fs/promises')]
      globalThis.seen = []
      const look = (path) => { if (/[甲乙]\.md$/.test(path)) globalThis.seen.push(globalThis.watched.map((p) => fs.existsSync(p))) }
      for (const name of ['rename', 'writeFile', 'open']) { const real = all[name]; all[name] = (path, ...more) => { if (name !== 'open' || /[wr]\+|w/.test(String(more[0]))) look(String(path)); return real(path, ...more) } }
      need('node:module').syncBuiltinESMExports()
    })
    const watch = (...paths) => t.app.evaluate((_e, list) => { globalThis.seen = []; globalThis.watched = list }, paths.map((p) => at(p)))
    const seen = () => t.app.evaluate(() => globalThis.seen)
    // Half of them have been given their new names already.
    mkdirSync(at('新/asset/甲/image'), { recursive: true }); linkSync(at('asset/甲/image/一.svg'), at('新/asset/甲/image/一.svg'))
    await watch('asset/甲/image/一.svg', 'asset/甲/image/二.svg', '新/asset/甲/image/一.svg', '新/asset/甲/image/二.svg')
    await t.page.evaluate(([p, d]) => window.__app.sidebar.op('move', p, d), [at('甲.md'), at('新')]); await settled()
    assert.deepEqual((await seen())[0], [true, true, true, true])
    assert.deepEqual([tree('新'), existsSync(at('asset')), await widths()], [['asset/甲/image/一.svg', 'asset/甲/image/二.svg', '丁.md', '甲.md'].sort(), false, [11, 12]])
    await show('乙.md')
    mkdirSync(at('asset/乙/image'), { recursive: true }); linkSync(at('image/三.svg'), at('asset/乙/image/三.svg'))
    await watch('image/三.svg', 'image/四.svg', 'asset/乙/image/三.svg', 'asset/乙/image/四.svg')
    await t.answer(0)
    assert.ok(await t.page.evaluate(() => window.__app.save({ gather: true })))
    assert.ok((await seen()).length)
    assert.ok((await seen()).every((x) => x.every(Boolean)))
    assert.deepEqual([read('乙.md'), tree('asset'), tree('image'), await widths()], ['# 乙\n\n![](asset/乙/image/三.svg)\n\n![](asset/乙/image/四.svg)\n', ['乙/image/三.svg', '乙/image/四.svg'], [], [13, 14]])
    // A document of that name is there already: nothing has moved.
    writeFileSync(at('新/乙.md'), '别的\n')
    await t.answer(0)
    await t.page.evaluate(([p, d]) => window.__app.sidebar.op('move', p, d), [at('乙.md'), at('新')]); await settled()
    assert.deepEqual([tree('asset'), existsSync(at('新/asset/乙')), await widths()], [['乙/image/三.svg', '乙/image/四.svg'], false, [13, 14]])
  }),
  () => step('what is only linked to stays where it is', {
    files: {
      '甲.md': '# 甲\n\n![](image/一.svg)，[看大图](image/一.svg)，[另一张](image/二.svg)\n\n[下一篇](乙.md)、[第二节](乙.md#第二节)、[旧的](归档/丙.md)、[脚本](画图.py)、[幻灯](讲解.pptx)、[附件](image_md/表.pdf)\n\n![](乙.md)\n\n[r][r]\n\n[r]: 乙.md\n',
      '乙.md': '# 乙\n\n## 第二节\n', '归档/丙.md': '# 丙\n', '画图.py': 'print(1)\n', '讲解.pptx': 'x', 'image_md/表.pdf': 'x', 'image/一.svg': svg(41), 'image/二.svg': svg(42)
    }, open: '甲.md'
  }, async () => {
    const [text, files] = [read('甲.md'), tree()]
    const said = await t.asks(0, () => t.cmd('imagesGather'))
    assert.equal(said.message, '把 1 个图片和波形文件移到 asset/甲？')
    await until(() => /asset/.test(window.__app.editor.getText()) && !window.__app.dirty && !window.__app.saving)
    assert.equal(read('甲.md'), text.replaceAll('image/一.svg', 'asset/甲/image/一.svg'))
    assert.deepEqual(tree().sort(), files.map((x) => (x === 'image/一.svg' ? 'asset/甲/image/一.svg' : x)).sort())
    // A document that shows nothing has nothing to bring along, whatever it leads to.
    writeFileSync(at('首页.md'), '# 首页\n\n[甲](甲.md)、[乙](乙.md)、[脚本](画图.py)\n')
    await show('首页.md'); await t.cmd('imagesGather')
    await until(() => /都已经在自己的文件夹里/.test(document.querySelector('.md-toast')?.textContent ?? ''))
    assert.deepEqual([read('首页.md'), existsSync(at('asset/首页'))], ['# 首页\n\n[甲](甲.md)、[乙](乙.md)、[脚本](画图.py)\n', false])
  }),
  () => step('earlier versions show the images where they are today', {
    files: { '甲.md': '# 甲\n\n![](image_md/甲-1.svg)\n', 'image_md/甲-1.svg': svg(21) }, open: '甲.md'
  }, async () => {
    const first = (name) => t.page.evaluate(async (p) => { const all = await window.cinnabar.versions(p); return window.cinnabar.versionText(p, (all.versions ?? all).at(-1).id) }, at(name))
    await t.press('Control+End'); await t.type('一大段后来写的文字'); await t.cmd('save'); await until(() => !window.__app.dirty)
    await t.answer(0); await t.cmd('imagesGather'); await until(() => /asset/.test(window.__app.editor.getText()) && !window.__app.dirty && !window.__app.saving)
    assert.equal(await first('甲.md'), '# 甲\n\n![](asset/甲/image/甲-1.svg)\n')
    await rename('甲.md', '乙.md'); await settled()
    await t.page.evaluate(([a, b]) => window.__app.sidebar.op('move', a, b), [at('乙.md'), (mkdirSync(at('sub')), at('sub'))])
    await until(() => /sub/.test(window.__app.file.path))
    assert.equal(await first('sub/乙.md'), '# 甲\n\n![](asset/乙/image/甲-1.svg)\n')
    assert.deepEqual([tree('sub/asset'), tree('asset'), existsSync(at('asset')), await widths()], [['乙/image/甲-1.svg'], null, false, [21]])
  }),
  () => step('cleaning up looks into all of them', {
    files: { '甲.md': `![](asset/甲/image/1.svg)\n\n${wave('asset/甲/other/a.vcd')}`, ...Object.fromEntries(['asset/甲/image/1.svg', 'asset/甲/image/2.svg', 'asset/甲/other/我的.svg', 'image_md/3.svg', 'asset/别/image/4.svg'].map((x) => [x, svg(9)])), 'asset/甲/other/a.vcd': vcd, 'asset/甲/other/b.vcd': vcd }, open: '甲.md'
  }, async () => {
    const { message, detail } = await t.asks(1, () => t.cmd('imagesClean'))
    assert.match(message, /3 张/)
    assert.deepEqual(detail.split('\n').slice(3), ['asset/甲/image/2.svg', 'asset/甲/other/b.vcd', 'image_md/3.svg'])
  })
]
const [part, of] = (process.argv[2] ?? '1/1').split('/').map(Number)
for (const [i, run] of steps.entries()) if (i % of === part - 1) await run()
