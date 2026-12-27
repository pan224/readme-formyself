/** Timing diagrams, registers and logic: code blocks in the language `wavedrom`. */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { assert, output, suite } from './harness.mjs'

const fence = (code, lang = 'wavedrom') => '```' + lang + '\n' + code + '\n```\n'
const WAVE = `{ signal: [
  { name: "clk", wave: "P....." },
  ["地址通道", { name: "一个相当长的中文信号名", wave: "x3..4x", data: ["0xDEADBEEF_CAFE", "很长的中文数据名很长的中文数据名"], node: ".a..b" }, { name: "x", wave: "01....", node: ".C" }]
], edge: ["a~>b 说明", "a-|>C"], head: { text: "标题", tick: 0 } }`
const TIMED = `{ signal: [
  { name: "CLK", wave: "p...." }, { name: "DIN", wave: "x=x=x", times: [3, 6.2, 13, 16.2], data: ["D0", "D1"] },
  { name: "DOUT", wave: "==.=.", shift: ["0.8ns", "1.5ns", "2.6ns"], data: ["Q0", "Q1", "Q2"] }, { name: "nOE", wave: "10..1", shift: ["0.3ns", "1.2ns"] } ],
  timing: [ { name: "tSU", text: "建立时间", from: "DIN edge 1", to: "CLK rise 2", min: 1.5 }, { name: "tH", text: "保持时间", from: "CLK rise 2", to: "DIN edge 2", min: 2 },
    { name: "tCO", from: "CLK rise 2", to: "DOUT edge 1 max", min: 0.8, typ: 1.5, max: 2.6 }, { name: "tCYC", from: "CLK rise 3", to: "CLK rise 4", typ: 5 } ],
  highlight: [{ from: "DIN edge 1", to: "DIN edge 2", text: "有效窗口" }, { from: "CLK rise 4", text: "采样" }], config: { cycle: "5ns" }, head: { text: "同步接口", time: true } }`
const DDR = `{ signal: [ { name: "CK", wave: "p......." }, ["写操作", { name: "DQS", wave: "z.0pp.0z", shift: "90°" }, { name: "DQ[7:0]", wave: "zzzzx34567893x", ddr: true, data: ["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7"] }],
  { name: "clk_125", wave: "p", freq: "125MHz", node: "a" }, { name: "clk_pix", wave: "P", freq: "148.5MHz", shift: "-45°", duty: 30, node: ".b" } ], edge: ["a~>b 说明"], config: { cycle: "2.5ns" }, head: { tick: 0 } }`
const REG = '{ reg: [ { bits: 4, name: "EN", type: 4 }, { bits: 4 } ] }'
const LOGIC = '{ assign: [["out", ["&", "a", ["~", "b"]]]] }'

/** What a simulator would write: a clock, a bus and two signals of a module within. */
const simulated = () => {
  const body = ['#0', '0!', 'b0 "', '0#', '0$']
  for (let k = 1; k < 400; k++) body.push('#' + k * 5, (k % 2) + '!', ...(k % 40 === 1 ? ['b' + (k >> 1).toString(2) + ' "'] : []), ...(k === 201 ? ['1#'] : k === 205 ? ['0#'] : []))
  return '$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var wire 8 " data [7:0] $end\n$scope module uut $end\n$var wire 1 # valid $end\n$var wire 1 $ idle $end\n$upscope $end\n$upscope $end\n$enddefinitions $end\n' + body.join('\n') + '\n'
}
const wait = (t, fn, arg) => t.page.waitForFunction(fn, arg, { timeout: 5000 })
const drawn = (t, n) => wait(t, (n) => document.querySelectorAll('#write svg.md-wave').length === n, n)
const loaded = (t) => t.page.evaluate(() => performance.getEntriesByType('resource').map((x) => x.name.split('/').pop()).filter((x) => /^(wave-(?!source)|mermaid)/.test(x)))
const set = (t, patch) => t.page.evaluate((p) => window.cinnabar.setSettings(p), patch)
const menu = (t) => t.app.evaluate(({ Menu }) => {
  const all = (items) => items.flatMap((i) => [i.label, ...(i.submenu ? all(i.submenu.items) : [])])
  return all(Menu.getApplicationMenu().items)
})

await suite('waves', {}, {
  'nothing of it is loaded before a document has one': async (t) => {
    await t.load('# 甲\n\n' + fence('let x', 'js'))
    await t.page.waitForTimeout(300)
    assert.deepEqual(await loaded(t), [])
    await t.load(fence(WAVE) + '\n' + fence(REG) + '\n' + fence(LOGIC))
    await drawn(t, 3)
    assert.equal((await loaded(t)).filter((x) => x.startsWith('mermaid')).length, 0)
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('#write svg.md-wave')].map((x) => x.classList[1])), ['w-signal', 'w-reg', 'w-logic'])
    await t.shot('waves')
  },
  'all words are inside the drawing, and those of a box inside the box': async (t) => {
    const out = await t.page.evaluate(() => [...document.querySelectorAll('#write svg.md-wave')].flatMap((svg) => {
      const s = svg.getBoundingClientRect()
      return [...svg.querySelectorAll('text')].filter((x) => { const r = x.getBoundingClientRect(); return r.left < s.left - 1 || r.right > s.right + 1 || r.top < s.top - 1 || r.bottom > s.bottom + 1 }).map((x) => x.textContent)
    }))
    assert.deepEqual(out, [])
    const widths = await t.page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#write svg.w-signal text')].map((x) => [x.textContent, x.getBBox().width])))
    // Three periods of 40 for the first; the other has one, in which it is not legible at any size.
    assert.ok(widths['0xDEADBEEF_CAFE'] < 128, String(widths['0xDEADBEEF_CAFE']))
    const [cut] = Object.keys(widths).filter((x) => x.includes('…'))
    assert.match(cut, /^很长的中文数据名很.*…$/)
    assert.ok(widths[cut] <= 48.5, String(widths[cut]))
    assert.ok(widths['一个相当长的中文信号名'] > 130)
  },
  'it takes the colours of the page, without being drawn again': async (t) => {
    const look = () => t.page.evaluate(() => { const svg = document.querySelector('#write svg.md-wave'); return { ink: getComputedStyle(svg.querySelector('.w-line:not(.w-arrow *)')).stroke, text: getComputedStyle(document.getElementById('write')).color, box: getComputedStyle(svg.querySelector('path[style*=box3]')).fill } })
    const day = await look()
    await t.page.evaluate(() => { document.querySelector('#write svg.md-wave').dataset.same = '1' })
    await set(t, { colorMode: 'dark' })
    await wait(t, (c) => getComputedStyle(document.querySelector('#write svg.md-wave .w-line:not(.w-arrow *)')).stroke !== c, day.ink)
    await t.page.waitForTimeout(400)
    const night = await look()
    for (const x of [day, night]) assert.equal(x.ink, x.text)
    assert.notEqual(day.box, night.box)
    await set(t, { colorMode: 'light' })
  },
  'in real time every edge is at its moment, and no words lie on others': async (t) => {
    await t.load(fence(TIMED) + '\n' + fence(DDR))
    // Those of the last document may still be there.
    await wait(t, () => document.querySelectorAll('#write svg.w-timed').length === 2)
    await drawn(t, 2)
    await t.shot('waves-time')
    // Red is only the limit that is not kept.
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll('#write .w-table .w-bad')].map((x) => x.textContent)), ['2'])
    const svgs = await t.page.evaluate(() => [...document.querySelectorAll('#write svg.md-wave')].map((svg) => {
      const s = svg.getBoundingClientRect()
      const words = [...svg.querySelectorAll('text')].map((x) => { const r = x.getBoundingClientRect(); return { is: x.textContent, l: r.left - s.left, r: r.right - s.left, t: r.top - s.top + 3, b: r.bottom - s.top - 3 } })
      return {
        kind: svg.getAttribute('class'), width: s.width, height: s.height, words,
        out: words.filter((x) => x.l < -1 || x.r > s.width + 1 || x.t < -3 || x.b > s.height + 3).map((x) => x.is),
        over: words.flatMap((a, i) => words.slice(i + 1).filter((b) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1).map((b) => a.is + ' / ' + b.is))
      }
    }))
    for (const s of svgs) assert.deepEqual([s.kind, s.out, s.over], ['md-wave w-timed', [], []])
    const said = svgs[0].words.map((x) => x.is)
    for (const x of ['tSU', '建立时间', '最小', '最大', 'ns', '采样', 'tH = 1.2 ns']) assert.ok(said.some((y) => y === x), x + ' in ' + said.join('|'))
    // 5 ns a cell: from the numbers of the scale one can read where an edge has to be.
    const places = await t.page.evaluate(() => {
      const svg = document.querySelector('#write svg.md-wave')
      const at = (words) => { const x = [...svg.querySelectorAll('.muted text')].find((y) => y.textContent === words); return Number(x.getAttribute('x')) }
      const [a, b] = [at('0'), at('10')]
      const band = svg.querySelector('.w-band')
      return [Number(band.getAttribute('x')), Number(band.getAttribute('x')) + Number(band.getAttribute('width'))].map((x) => Math.round((x - a) / (b - a) * 1000) / 100)
    })
    assert.deepEqual(places, [3, 6.2])
    assert.equal(await t.page.evaluate(() => getComputedStyle(document.querySelector('#write .w-bad')).fill), 'rgb(224, 82, 76)')
    assert.match(await t.page.evaluate(() => document.querySelector('#write .w-wrong title').textContent), /1\.2 ns.*2 ns/)
    // What is wrong is said, by the name of what it is about.
    await t.load(fence('{ signal: [{ name: "C", wave: "p" }], timing: [{ name: "tSU", from: "C rise 1", to: "C rise 7" }] }'))
    await wait(t, () => document.querySelector('.md-diagram-error')?.textContent === 'timing tSU：“C”只有 1 个上升沿，没有第 7 个')
  },
  'nothing in it leads out of the page': async (t) => {
    await t.load(fence(`{ signal: [ { name: ["a", { "xlink:href": "javascript:alert(1)" }, "甲"], wave: "=", data: [["image", { href: "//server/share/x.png" }], ["tspan", { onclick: "alert(1)", style: "fill:url(//server/a);font-weight:bold" }, "乙"]] }, { name: ["style", "body{display:none}"], wave: "p" } ], config: { skin: "__proto__" } }`))
    await drawn(t, 1)
    const html = await t.page.evaluate(() => document.querySelector('#write svg.md-wave').outerHTML)
    assert.doesNotMatch(html, /javascript|server|onclick|<style|<image|<a[ >]|display:none/)
    assert.doesNotMatch(html, / id=/)
  },
  'while one writes, the last drawing stays above what is wrong': async (t) => {
    await t.load(fence('{ signal: [ { name: "clk", wave: "p.." } ] }') + '\n后\n')
    await drawn(t, 1)
    await t.page.locator('#write svg.md-wave').click()
    await wait(t, () => document.querySelector('.md-fences.md-editing'))
    await t.press('End'); await t.press('Backspace')
    await wait(t, () => document.querySelector('.md-diagram-old svg.md-wave') && /少了/.test(document.querySelector('.md-diagram-old .md-diagram-error').textContent))
    await t.type('}')
    await wait(t, () => !document.querySelector('.md-diagram-old, .md-diagram-error') && document.querySelector('#write svg.md-wave'))
    // Opened as it is, there is nothing but the words.
    await t.load(fence('{ signal: [ }'))
    await wait(t, () => /第 1 行第 13 列/.test(document.querySelector('.md-diagram-error')?.textContent ?? ''))
  },
  'the menu writes one to begin with': async (t) => {
    await t.load('前\n')
    await t.press('Control+End')
    await t.cmd('diagram', 'wave')
    await drawn(t, 1)
    assert.match(await t.text(), /^前\n\n```wavedrom\n\{ signal: \[\n[^]*\] ?[^]*\n```\n$/)
    await t.press('Control+z')
    assert.equal(await t.text(), '前\n')
    const labels = await menu(t)
    for (const x of ['图表', '时序图', '带时间参数的时序图', '导入波形（VCD、ILA）…', '寄存器图', '流程图']) assert.ok(labels.includes(x), x)
    await t.cmd('diagram', 'timing')
    await drawn(t, 1)
    assert.equal(await t.page.locator('#write svg.w-timed').count(), 1)
    await t.press('Control+z')
  },
  'the signals of a simulation become a diagram': async (t) => {
    const choose = (name) => t.app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: p ? [p] : [] }) }, name && join(t.work, name))
    writeFileSync(join(t.work, 'tb.vcd'), simulated())
    writeFileSync(join(t.work, 'no.vcd'), 'nothing')
    await t.load('前\n')
    await t.press('Control+End')
    const text = await t.text()
    await choose(null); await t.cmd('importVcd')
    await choose('no.vcd'); await t.cmd('importVcd')
    await wait(t, () => /这不是波形文件/.test(document.querySelector('.md-toast')?.textContent ?? ''))
    assert.equal(await t.page.locator('.vcd').count(), 0)
    await choose('tb.vcd'); void t.cmd('importVcd')
    // Those of the first module are chosen, and the clock is found.
    const drawing = t.page.locator('.vcd-drawing svg')
    await drawing.waitFor()
    assert.deepEqual(await t.page.locator('.vcd-names label').evaluateAll((l) => l.map((x) => x.textContent + (x.querySelector('input').checked ? ' *' : ''))), ['clk *', 'data[7:0] *', 'valid', 'idle'])
    assert.match(await t.page.locator('.vcd-fields select').first().evaluate((x) => x.selectedOptions[0].textContent), /自动（clk）/)
    await t.page.locator('.vcd-signals input[type=search]').fill('uut val')
    await t.page.locator('.vcd-names label').click()
    await wait(t, () => /valid/.test(document.querySelector('.vcd-drawing svg').textContent))
    await t.page.locator('.vcd-jump select').selectOption({ label: 'valid' })
    await t.page.locator('.vcd-jump button').last().click()
    // Two cycles before it, so that one sees it change.
    await wait(t, () => document.querySelector('.vcd-start').value === '985 ns' && document.querySelector('.vcd-drawing .w-moment'))
    await t.shot('waves-vcd')
    await t.page.locator('.vcd-fields [type=number]').fill('8')
    await wait(t, () => document.querySelectorAll('.vcd-drawing .muted text').length === 9)
    // The document has no place yet where the file could go.
    assert.deepEqual(await t.page.getByLabel('波形留底').evaluate((x) => [x.value, x.disabled]), ['', true])
    await t.press('Enter')
    await drawn(t, 1)
    assert.equal(await t.text(), text.trimEnd() + `

\`\`\`wavedrom
// tb.vcd，从 985 ns 起
{ signal: [
  { name: "clk",       wave: "p......." },
  { name: "data[7:0]", wave: "=.=.....", data: ["50", "64"] },
  { name: "valid",     wave: "0.1.0..." }
], config: { cycle: "10ns" }, head: { time: true } }
\`\`\`
`)
    assert.equal(await t.page.locator('.md-diagram-error').count(), 0)
    await t.press('Control+z')
    assert.equal(await t.text(), text)
    // The same signals next time, and nothing is written if one thinks better of it.
    void t.cmd('importVcd')
    await drawing.waitFor()
    assert.equal(await t.page.locator('.vcd-names :checked').count(), 3)
    await t.press('Escape')
    await wait(t, () => !document.querySelector('.vcd'))
    assert.equal(await t.text(), text)
  },
  'the states of a simulation get their names': async (t) => {
    const body = ['#0', '0!', 'b0 "', 'b0 #', '0$']
    for (let k = 1; k < 24; k++) body.push('#' + k * 5, (k % 2) + '!', ...(k === 5 ? ['b1 "', '1$'] : k === 11 ? ['b10 "', 'b101 #'] : k === 17 ? ['b0 "', '0$'] : []))
    writeFileSync(join(t.work, 'fsm.vcd'), '$timescale 1ns $end\n$scope module tb $end\n$var wire 1 ! clk $end\n$var reg 2 " state [1:0] $end\n$var wire 3 # count [2:0] $end\n$var wire 1 $ busy $end\n$upscope $end\n$enddefinitions $end\n' + body.join('\n') + '\n#120\n')
    await t.app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, join(t.work, 'fsm.vcd'))
    await t.load('前\n')
    await t.press('Control+End')
    void t.cmd('importVcd')
    await t.page.locator('.vcd-drawing svg').waitFor()
    const shown = (words) => wait(t, (words) => { const all = [...document.querySelectorAll('.vcd-drawing text')].map((x) => x.textContent); return words.every((w) => all.includes(w)) }, words)
    // Those that were chosen last time may be remembered.
    for (const name of ['state', 'count']) { await t.page.locator('.vcd-names label', { hasText: name }).locator('input').check() }
    const field = t.page.locator('.vcd-states')
    const chosen = t.page.getByLabel('状态名用在')
    assert.equal(await chosen.isVisible(), false)
    await field.fill('随便写的')
    await wait(t, () => /没有认出状态名/.test(document.querySelector('.vcd').textContent))
    await field.fill("localparam IDLE = 2'd0, READ = 2'd1,\n  DONE = 2'd2;")
    await t.page.locator('.vcd-start').fill('0'); await t.page.locator('.vcd-fields [type=number]').fill('12')
    await shown(['IDLE', 'READ', 'DONE'])
    assert.match(await chosen.evaluate((x) => x.selectedOptions[0].textContent), /自动（state/)
    await t.shot('waves-states')
    // Somebody may mean another signal.
    await chosen.selectOption({ label: 'count[2:0]' })
    await wait(t, () => { const all = [...document.querySelectorAll('.vcd-drawing text')].map((x) => x.textContent); return !all.includes('READ') && all.includes('IDLE') })
    await chosen.selectOption({ index: 0 })
    await shown(['IDLE', 'READ', 'DONE'])
    await t.page.locator('.vcd .primary').click()
    await drawn(t, 1)
    assert.match(await t.text(), /name: "state\[1:0\]", +wave: "[=.]+", data: \["IDLE", "READ", "DONE", "IDLE"\]/)
    assert.match(await t.text(), /name: "count\[2:0\]", +wave: "[=.]+", data: \["0", "5"\]/)
  },
  'the file of a simulation stays with the document': async (t) => {
    const kept = (...at) => join(t.work, ...at)
    const insert = async (name, way) => {
      await t.app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, join(t.work, name))
      await t.press('Control+End')
      void t.cmd('importVcd')
      await t.page.locator('.vcd-drawing svg').waitFor()
      if (way !== undefined) await t.page.getByLabel('波形留底').selectOption(way)
      await t.page.locator('.vcd .primary').click()
      await wait(t, () => !document.querySelector('.vcd'))
    }
    const named = async () => [...(await t.text()).matchAll(/^\/\/ (.*)$/gm)].map((m) => m[1])
    mkdirSync(kept('sub'), { recursive: true })
    writeFileSync(kept('tb.vcd'), simulated())
    writeFileSync(kept('留底.md'), '# 留底\n')
    await t.page.evaluate((p) => window.__app.openPath(p), kept('留底.md'))
    await wait(t, () => /留底\.md$/.test(window.__app.file.path ?? ''))
    await t.press('Control+End')
    // Twice the same file is one file, another one of the same name is another one, and none is wanted.
    await insert('tb.vcd'); await insert('tb.vcd')
    writeFileSync(kept('sub', 'tb.vcd'), readFileSync(kept('tb.vcd'), 'utf8').replace('#1995', '#1996'))
    await insert('sub/tb.vcd'); await insert('sub/tb.vcd')
    await insert('tb.vcd', 'part'); await insert('tb.vcd', '')
    assert.deepEqual(await named(), ['asset/留底/other/tb.vcd，从 5 ns 起', 'asset/留底/other/tb.vcd，从 5 ns 起', 'asset/留底/other/tb-1.vcd，从 5 ns 起', 'asset/留底/other/tb-1.vcd，从 5 ns 起', 'asset/留底/other/tb-5ns.vcd，从 5 ns 起', 'tb.vcd，从 5 ns 起'])
    assert.deepEqual(readdirSync(kept('asset/留底/other')).filter((x) => /vcd/.test(x)).sort(), ['tb-1.vcd', 'tb-5ns.vcd', 'tb.vcd'])
    // One that was kept can be read again, and lies there already.
    await insert('asset/留底/other/tb-5ns.vcd', 'whole')
    assert.equal((await named()).at(-1), 'asset/留底/other/tb-5ns.vcd，从 5 ns 起')
    assert.equal(readdirSync(kept('asset/留底/other')).filter((x) => /vcd/.test(x)).length, 3)
    // Saved elsewhere the document takes them along.
    await t.saveTo(kept('sub', 'copy.md'))
    await t.cmd('saveAs')
    for (let i = 0; i < 60 && !existsSync(kept('sub', 'asset/copy/other', 'tb.vcd')); i++) await t.page.waitForTimeout(50)
    assert.deepEqual(readdirSync(kept('sub', 'asset/copy/other')).sort(), ['tb-1.vcd', 'tb-5ns.vcd', 'tb.vcd'])
    // As when it is moved in the side bar.
    mkdirSync(kept('sub', 'deep'))
    // One that was not kept stays where it is, and is named from there. The main process writes that into the file, which the page then reads again.
    await t.answer(0)
    await t.page.evaluate(([from, to]) => window.__app.sidebar.op('move', from, to), [kept('sub', 'copy.md'), kept('sub', 'deep')])
    await wait(t, () => /deep/.test(window.__app.file.path) && /^\/\/ \.\.\/\.\.\/tb\.vcd，从 5 ns 起$/m.test(window.__app.editor.getText()))
    assert.equal((await named()).filter((x) => x.startsWith('asset/copy/other/')).length, 6)
    assert.deepEqual(readdirSync(kept('sub', 'deep', 'asset/copy/other')).sort(), ['tb-1.vcd', 'tb-5ns.vcd', 'tb.vcd'])
    // What no diagram names any more can be cleaned up, not even one in a document nearby.
    writeFileSync(kept('留底.md'), '# 留底\n')
    await t.caret('留底'); await t.press('Control+a', 'Delete')
    assert.equal((await t.text()).trim(), '')
    await t.cmd('save')
    await insert('tb.vcd'); await t.cmd('save')
    await t.app.evaluate(({ dialog, shell }) => {
      globalThis.trashed = []
      shell.trashItem = async (p) => { globalThis.trashed.push(p) }
      dialog.showMessageBox = async () => ({ response: 0 })
    })
    await t.cmd('imagesClean')
    let gone = []
    for (let i = 0; i < 60 && gone.length < 2; i++) { await t.page.waitForTimeout(50); gone = await t.app.evaluate(() => globalThis.trashed.map((p) => p.split(/[\\/]/).pop()).sort()) }
    assert.deepEqual(gone, ['tb-1.vcd', 'tb-5ns.vcd'])
  },
  'what an ILA has captured gets its time from its clock': async (t) => {
    const { writeZip } = await import('../../src/main/docx.ts')
    const entry = (name, text) => { const data = Buffer.from(text); const packed = deflateRawSync(data); return { name: Buffer.from(name), flags: 0, method: 8, time: 0, crc: crc32(data), size: data.length, packed } }
    const vcd = '$timescale\n\t1ps\n$end\n$scope module dut $end\n$var reg 1 ! valid $end\n$var reg 8 " data [7:0] $end\n$var reg 1 $ _TRIGGER $end\n$var reg 1 % _WINDOW $end\n$var reg 1 & _GAP $end\n$upscope $end\n$enddefinitions $end\n#0\n$dumpvars\n0!\nb0 "\n0$\n1%\n0&\n$end\n#512\n1!\nb10100101 "\n1$\n#515\n0!\n#900\n1!\n'
    writeFileSync(join(t.work, 'cap.ila'), writeZip([entry('probes.ltx', 'x'), entry('waveform.vcd', vcd)]))
    writeFileSync(join(t.work, 'none.ila'), writeZip([entry('probes.ltx', 'x')]))
    writeFileSync(join(t.work, 'board.md'), '# 板子\n')
    const choose = (name) => t.app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }) }, join(t.work, name))
    const said = (what) => wait(t, (w) => document.querySelector('.vcd [role=status]')?.textContent.includes(w), what)
    await t.page.evaluate((p) => window.__app.openPath(p), join(t.work, 'board.md'))
    await wait(t, () => /board/.test(window.__app.file.path ?? ''))
    await t.press('Control+End')
    await choose('none.ila'); await t.cmd('importVcd')
    await wait(t, () => /没有波形/.test(document.querySelector('.md-toast')?.textContent ?? ''))
    // It begins at the trigger, and does not claim to know a time. What Vivado has added is no signal.
    await choose('cap.ila'); void t.cmd('importVcd')
    await said('一格 1 个采样点。填上采样时钟')
    assert.deepEqual(await t.page.locator('.vcd-names label').allTextContents(), ['valid', 'data[7:0]'])
    assert.deepEqual([await t.page.locator('.vcd-start').inputValue(), await t.page.evaluate(() => document.activeElement.className)], ['508', 'vcd-rate'])
    assert.match(await t.page.locator('.vcd-drawing svg').textContent(), /触发/)
    assert.ok(!/ns|ps/.test(await t.page.locator('.vcd-drawing svg').textContent()))
    await t.type('很快')
    await said('100MHz 或 10ns')
    assert.ok(await t.page.locator('.vcd .primary').isDisabled())
    await t.page.locator('.vcd-rate').fill('100MHz')
    await said('一格 10 ns（1 个采样点），最后的变化在 9 μs')
    await t.shot('waves-ila')
    await t.page.locator('.vcd-fields [type=number]').fill('8')
    await wait(t, () => /80 ns/.test(document.querySelector('.vcd-drawing svg').textContent))
    await t.press('Enter')
    await wait(t, () => !document.querySelector('.vcd'))
    assert.equal(await t.text(), `# 板子

\`\`\`wavedrom
// asset/board/other/cap.ila，从 5.08 us 起，采样时钟 100MHz
{ signal: [
  { name: "valid",     wave: "0...1..0" },
  { name: "data[7:0]", wave: "=...=...", data: ["00", "A5"] }
], highlight: [{ from: "40ns", text: "触发" }], config: { cycle: "10ns" }, head: { time: true } }
\`\`\`
`)
    assert.deepEqual(readFileSync(join(t.work, 'asset/board/other', 'cap.ila')), readFileSync(join(t.work, 'cap.ila')))
    // The same probes again: the clock is known. What is cut out is a capture as well.
    await t.press('Control+End'); void t.cmd('importVcd')
    await said('一格 10 ns')
    await t.page.getByLabel('波形留底').selectOption('part')
    await t.page.locator('.vcd .primary').click()
    await wait(t, () => !document.querySelector('.vcd'))
    assert.match(await t.text(), /\/\/ asset\/board\/other\/cap-5\.08us\.vcd，从 5\.08 us 起，采样时钟 100MHz/)
    await choose('asset/board/other/cap-5.08us.vcd'); void t.cmd('importVcd')
    await said('一格 10 ns')
    assert.equal(await t.page.locator('.vcd-start').inputValue(), '5.08 μs')
    await t.press('Escape')
    // Nothing that was unpacked is left behind.
    const temp = await t.app.evaluate(({ app }) => app.getPath('temp'))
    for (let i = 0; i < 40 && readdirSync(temp).some((x) => /^cinnabar-[-\da-f]{36}\.vcd$/.test(x)); i++) await t.page.waitForTimeout(50)
    assert.deepEqual(readdirSync(temp).filter((x) => /^cinnabar-[-\da-f]{36}\.vcd$/.test(x)), [])
  },
  'a line at the mouse says what holds at a moment, and measures from where it was left': async (t) => {
    await t.load('甲\n\n' + fence(TIMED) + '\n乙\n\n' + fence(WAVE))
    await drawn(t, 2)
    const text = await t.text()
    /** Where a time is on the screen, in the row of a signal. */
    const spot = (i, name, share) => t.page.evaluate(([i, name, share]) => {
      const svg = document.querySelectorAll('#write svg.md-wave')[i]
      svg.scrollIntoView({ block: 'center' })
      const row = [...svg.querySelectorAll('text')].find((x) => x.textContent === name).getBoundingClientRect()
      const grid = [...svg.querySelectorAll('.w-grid, g[style], path')].find((x) => x.matches('.w-grid'))?.getBoundingClientRect()
      return { x: grid ? grid.left + grid.width * share : row.right + 60, y: (row.top + row.bottom) / 2, left: row.left + 2 }
    }, [i, name, share])
    const said = (i) => t.page.evaluate((i) => [...document.querySelectorAll('#write svg.md-wave')[i].querySelectorAll('.w-cursor text')].map((x) => x.textContent), i)
    const go = async (x, y) => { await t.page.mouse.move(x + 9, y); await t.page.mouse.move(x, y); await t.page.waitForTimeout(40); await t.page.mouse.move(x, y + 1) }
    // 25 ns in all. The edge of DIN is at 16.2 ns and the line goes there from nearby.
    let s = await spot(0, 'DIN', 16.05 / 25)
    await go(s.x, s.y)
    await wait(t, () => document.querySelector('.w-cursor text'))
    // What can be read in the drawing is only pointed at: levels and edges by dots, boxes by frames.
    const signs = () => t.page.evaluate(() => ['circle', 'rect[rx="3"][height="20"]'].map((x) => document.querySelectorAll(`#write .w-cursor ${x}`).length))
    assert.deepEqual([await said(0), await signs()], [['16.2 ns'], [4, 0]])
    // A click leaves it there and does not open the source.
    await t.page.mouse.down(); await t.page.mouse.up()
    assert.equal(await t.page.locator('.md-fences.md-editing').count(), 0)
    s = await spot(0, 'CLK', 20.1 / 25)
    await go(s.x, s.y)
    const now = await said(0)
    assert.ok(now.includes('16.2 ns') && now.includes('20 ns\u2002Δ 3.8 ns'), JSON.stringify(now))
    // It stays when the mouse is somewhere else, until Esc.
    await t.page.mouse.move(5, 300)
    assert.equal((await said(0)).at(-1), '16.2 ns')
    await t.press('Escape')
    assert.equal(await t.page.locator('.w-cursor').count(), 0)
    assert.equal(await t.text(), text)
    assert.ok(!(await t.page.evaluate(() => window.__app.exportHtml('html'))).includes('w-cursor'))
    // A click on a name opens the source, and two among the signals do.
    await t.page.mouse.click(s.left, s.y)
    await t.page.locator('.md-fences.md-editing').waitFor()
    await t.caret('甲')
    await t.page.locator('.md-fences.md-editing').waitFor({ state: 'detached' })
    s = await spot(1, 'clk', 0)
    await t.page.mouse.move(s.x, s.y); await t.page.waitForTimeout(40)
    await t.page.mouse.dblclick(s.x, s.y)
    await t.page.locator('.md-fences.md-editing').waitFor()
    await t.page.mouse.move(5, 300)
    assert.equal(await t.page.locator('.w-cursor').count(), 0)
    assert.equal(await t.text(), text)
  },
  'what is measured can be taken along, written into the diagram, or enlarged': async (t) => {
    const source = fence(TIMED).replace('{ signal', '// 我的注释\n{ signal')
    // Not in the block of the step before, whose drawing would stay for a moment.
    await t.load('甲'); await t.load('甲\n\n' + source + '\n乙')
    await drawn(t, 1)
    const text = await t.text()
    const spot = (name, share) => t.page.evaluate(([name, share]) => {
      const svg = document.querySelector('#write svg.md-wave')
      svg.scrollIntoView({ block: 'center' })
      const row = [...svg.querySelectorAll('text')].find((x) => x.textContent === name).getBoundingClientRect()
      const grid = svg.querySelector('.w-grid').getBoundingClientRect()
      return { x: grid.left + grid.width * share, y: (row.top + row.bottom) / 2 }
    }, [name, share])
    const click = async (name, share) => {
      const { x, y } = await spot(name, share)
      await t.page.mouse.move(x + 9, y); await t.page.mouse.move(x, y); await t.page.waitForTimeout(40); await t.page.mouse.move(x, y + 1)
      // What reads the diagram is loaded at the first touch.
      await t.page.locator('#write .w-cursor').waitFor({ state: 'attached' })
      await t.page.mouse.down(); await t.page.mouse.up()
      await t.page.waitForTimeout(450)
    }
    const measure = async () => { await click('DIN', 3 / 25); await click('CLK', 5 / 25) }
    const press = async (id) => { const b = await t.page.locator(`#write [data-do=${id}]`).boundingBox(); await t.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2) }
    const clipboard = () => t.app.evaluate(async ({ clipboard }) => { const [x] = await clipboard.read(); return (await x.getType('text/plain')).text() })
    await measure()
    assert.deepEqual(await t.page.locator('#write [data-do] text').allTextContents(), ['放大这一段', '标成尺寸线', '复制'])
    await t.press('Control+c')
    assert.equal(await clipboard(), 'DIN D0 → CLK ↑：2 ns')
    // What is selected in the text goes first.
    await t.page.evaluate(() => window.__app.editor.view.dispatch(window.__app.editor.view.state.tr.setSelection(window.__app.editor.view.state.selection.constructor.create(window.__app.editor.view.state.doc, 1, 2))))
    await t.press('Control+c')
    assert.equal((await clipboard()).trim(), '甲')
    await t.caret('甲')
    await press('span')
    await wait(t, () => !document.querySelector('.w-cursor'))
    assert.equal(await t.text(), text.replace('typ: 5 } ]', 'typ: 5 }, { from: "DIN edge 1", to: "CLK rise 2" } ]'))
    const marked = (is) => wait(t, (is) => [...document.querySelectorAll('#write svg.md-wave text')].some((x) => x.textContent === '2 ns') === is, is)
    await marked(true)
    await t.press('Control+z')
    assert.equal(await t.text(), text)
    await marked(false)
    await measure()
    await press('zoom')
    await wait(t, () => document.querySelector('#write .w-frame'))
    assert.equal(await t.text(), text.replace('time: true } }', 'time: true },\n  zoom: ["2.9ns", "5.1ns"] }'))
    // The enlarged part is measured as well, more finely.
    const below = await t.page.evaluate(() => { const rows = [...document.querySelectorAll('#write svg.md-wave text')].filter((x) => x.textContent === 'CLK').map((x) => x.getBoundingClientRect()); const g = document.querySelectorAll('#write .w-grid')[1].getBoundingClientRect(); return { x: g.left + g.width * .314, y: rows[1].top + rows[1].height / 2 } })
    await t.page.mouse.move(below.x + 5, below.y); await t.page.mouse.move(below.x, below.y)
    await wait(t, () => /^\d\.\d\d+ ns$/.test(document.querySelector('.w-cursor text')?.textContent ?? ''))
    await t.shot('waves-zoom')
    await t.press('Control+z')
    assert.equal(await t.text(), text)
    // In the reading mode it can only be copied, and there from the figure by itself.
    await t.cmd('readingMode')
    await t.page.locator('#write svg.md-wave').click()
    await wait(t, () => !document.getElementById('figure').hidden && document.querySelector('.figure-place').shadowRoot.querySelector('svg'))
    const large = (name, share) => t.page.evaluate(([name, share]) => { const svg = document.querySelector('.figure-place').shadowRoot.querySelector('svg'); const row = [...svg.querySelectorAll('text')].find((x) => x.textContent === name).getBoundingClientRect(); const grid = svg.querySelector('.w-grid').getBoundingClientRect(); return { x: grid.left + grid.width * share, y: (row.top + row.bottom) / 2 } }, [name, share])
    for (const [name, share] of [['DIN', 3 / 25], ['CLK', 5 / 25]]) { const { x, y } = await large(name, share); await t.page.mouse.move(x + 9, y); await t.page.mouse.move(x, y); await t.page.waitForTimeout(40); await t.page.mouse.move(x, y + 1); await t.page.mouse.down(); await t.page.mouse.up(); await t.page.waitForTimeout(100) }
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelector('.figure-place').shadowRoot.querySelectorAll('[data-do] text')].map((x) => x.textContent)), ['复制'])
    await t.app.evaluate(({ clipboard, ClipboardItem }) => clipboard.write([new ClipboardItem({ 'text/plain': '-' })]))
    await t.press('Control+c')
    assert.equal(await clipboard(), 'DIN D0 → CLK ↑：2 ns')
    assert.equal(await t.text(), text)
    await t.press('Escape'); await t.press('Escape'); await t.press('Escape')
  },
  'it can be switched off, and is code then': async (t) => {
    await t.load(fence(WAVE) + '\n' + fence('graph LR\n  A --> B', 'mermaid'))
    await drawn(t, 1)
    await set(t, { wavedrom: false })
    await wait(t, () => !document.querySelector('#write svg.md-wave') && /signal/.test(document.querySelector('#write .md-fences .cm-content')?.textContent ?? ''))
    await wait(t, () => document.querySelector('#write svg[id^=mermaid]'))
    // The menu follows a moment later.
    for (let i = 0; i < 40 && (await menu(t)).includes('时序图'); i++) await t.page.waitForTimeout(50)
    const labels = await menu(t)
    assert.ok(!labels.includes('时序图') && !labels.some((x) => /VCD/.test(x)) && labels.includes('流程图'))
    await t.page.getByText('段落', { exact: true }).first().click()
    await t.page.getByText('图表', { exact: true }).hover()
    await t.page.getByText('流程图', { exact: true }).waitFor()
    assert.equal(await t.page.getByText('时序图', { exact: true }).filter({ visible: true }).count(), 0)
    assert.equal(await t.page.getByText('导入波形', { exact: true }).filter({ visible: true }).count(), 0)
    await t.press('Escape'); await t.press('Escape'); await t.press('Escape')
    assert.doesNotMatch(await t.page.evaluate(() => window.__app.exportHtml('html')), /class="md-wave/)
    await set(t, { wavedrom: true })
    await drawn(t, 1)
  },
  'it is in exported pages, and a picture for Word': async (t) => {
    await t.load(fence(WAVE))
    await drawn(t, 1)
    await t.saveTo(join(t.work, 'out.html'))
    assert.ok(await t.page.evaluate(() => window.__app.export('html')))
    const html = readFileSync(join(t.work, 'out.html'), 'utf8')
    assert.match(html, /<svg[^>]*class="md-wave w-signal"/)
    assert.match(html, /一个相当长的中文信号名/)
    if (spawnSync('pandoc', ['-v']).status !== 0) return
    const { readZip, unpack } = await import('../../src/main/docx.ts')
    await t.saveTo(join(t.work, 'out.docx'))
    assert.ok(await t.page.evaluate(() => window.__app.export('docx')))
    const [picture, ...more] = readZip(readFileSync(join(t.work, 'out.docx'))).filter((e) => e.name.toString().startsWith('word/media/')).map(unpack)
    assert.ok(picture && !more.length)
    writeFileSync(join(output, 'waves-word.png'), picture)
    const seen = await t.page.evaluate(async (src) => {
      const i = new Image(); i.src = src; await i.decode()
      const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d'); c.drawImage(i, 0, 0)
      const { data } = c.getImageData(0, 0, i.width, i.height); let dark = 0, yellow = 0
      for (let k = 0; k < data.length; k += 4) { const [r, g, b] = data.subarray(k, k + 3); if (r + g + b < 300) dark++; if (r > 230 && g > 210 && b < 200) yellow++ }
      return { dark: dark / data.length * 4, yellow: yellow / data.length * 4, corner: [...data.subarray(0, 4)].join() }
    }, 'data:image/png;base64,' + picture.toString('base64'))
    assert.ok(seen.dark > .005 && seen.yellow > .005 && seen.corner === '255,255,255,255', JSON.stringify(seen))
  },
  'a part of a diagram ends at its edges, arrows, lines and numbers as well': async (t) => {
    const part = (config) => fence(JSON.stringify({ signal: [
      { name: 'CLK', wave: 'p........', node: '.a...b..c' }, { name: 'REQ', wave: '0.1...0..', node: '..d...e..', over: '..2...0' }, { name: 'DATA', wave: 'x.3..4..x', data: ['ADDR', 'D0'], node: '..f..g..h' }
    ], edge: ['d->g 进来', 'e-~>h 出去', 'a~>d 外面', 'c~>h 后面'], head: { tick: 0 }, config }))
    const list = [{ hbounds: [3, 7] }, { hbounds: [3, 7], hscale: 2 }, { hbounds: [3, 7], cycle: '5ns' }, { hbounds: [2.5, 7], cycle: '5ns' }]
    await t.load(list.map(part).join('\n'))
    await wait(t, () => [...document.querySelectorAll('#write svg.md-wave')].filter((x) => x.textContent.includes('进来')).length === 4)
    const seen = await t.page.evaluate(() => [...document.querySelectorAll('#write svg.md-wave')].map((svg) => {
      const texts = [...svg.querySelectorAll('text')].map((x) => ({ text: x.textContent, at: x.getBoundingClientRect() }))
      const middle = (text) => { const x = texts.find((y) => y.text === text); return x && x.at.left + x.at.width / 2 }
      const [from, to] = [middle('3'), middle('7')]
      const cell = (to - from) / 4
      // Its box on the page would be that of all that is in it, seen or not.
      const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width
      const cut = [...svg.querySelectorAll('svg')].every((x) => x.width.baseVal.value * scale < 4.5 * cell && getComputedStyle(x).overflow !== 'visible')
      return { ticks: texts.map((x) => x.text).filter((x) => /^\d$/.test(x)).join(''), words: ['进来', '出去', '外面', '后面'].filter((x) => texts.some((y) => y.text === x)).join(), inside: ['进来', '出去'].every((x) => middle(x) > from - cell / 2 && middle(x) < to), clips: svg.querySelectorAll('svg').length > 0, cut }
    }))
    for (const [i, x] of seen.entries()) assert.deepEqual(x, { ticks: '34567', words: '进来,出去', inside: true, clips: true, cut: true }, JSON.stringify(list[i]))
    await t.shot('waves-part')
  }
})
