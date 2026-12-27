/** Makes a timing diagram of what a simulator has written or an ILA has captured on the board: which signals, from when, how many cycles, with the drawing beside it. */
import { tr } from '../../shared/i18n'
import { readClock, readTime, spell } from '../../shared/time'
import type { VcdInfo, VcdView } from '../../shared/types'
import { vcdRemark } from '../../shared/vcd-name'
import { renderDiagram } from '../editor/render'
import { calledState, readStates, statesOf } from '../editor/state-names'
import { type Radix, waveFrom } from '../editor/wave-vcd'
import { h, toast } from './dom'

/** So many names are put on the page. With more of them one looks for a name. */
const SHOWN = 400
/** A file up to this size is kept beside the document as it is. Of a longer one a part is enough, or the folder of a few pages would have hundreds of megabytes. */
const SMALL = 20e6
/** That many times what is drawn is kept before it and after it. */
const AROUND = 5
/** What was chosen last, by name: a simulation is run again and again. */
let before: { names: Set<string>; cells: number; radix: Radix; keep: boolean } = { names: new Set(), cells: 16, radix: 'hex', keep: true }
/** How often there is a sample, as somebody has written it for these signals. For others it would be a guess, and a wrong time cannot be seen in a drawing. */
const sampled = new Map<string, string>()
/** The piece of code with the names of the states, and the signal they were for, if somebody has chosen one. */
let stated: { text: string; on: string; used: string[] } = { text: '', on: '', used: [] }

/** The code for a diagram, or `null`. The file it is made from is kept where `docPath` has its pictures. */
export async function importVcd(docPath: string | null, copyTo: string | null): Promise<string | null> {
  const info = await window.cinnabar.openVcd()
  if (!info) return null
  if (typeof info === 'string') { toast(info, undefined, 7000); return null }
  try { return await choose(info, docPath, copyTo) } finally { window.cinnabar.closeVcd() }
}

function choose(info: VcdInfo, docPath: string | null, copyTo: string | null): Promise<string | null> {
  const { signals, ila } = info
  /** Of a unit of time in the file. 0: nobody has said how long a sample is. */
  let second = ila ? 0 : info.second
  const probes = signals.map((s) => s.name + s.width).join()
  const full = (id: number) => `${signals[id].scope}.${signals[id].name}`
  const kept = signals.flatMap((_s, id) => (before.names.has(full(id)) ? [id] : []))
  // In the order in which they were chosen, which is that of the drawing.
  const chosen = kept.length ? kept : signals.flatMap((s, id) => (s.scope === signals[0].scope && !s.hidden ? [id] : [])).slice(0, 8)
  let clock: number | undefined
  let at = info.trigger ?? info.start
  /** Where the last jump went, marked in the drawing. */
  let mark: number | null = null
  let view: VcdView | null = null
  let turn = 0

  return new Promise((done) => {
    const finish = (v: string | null) => {
      turn++
      if (v && ila) sampled.set(probes, rate.value)
      if (v) stated = { text: states.value, on: signals[Number(whose.value || -1)] ? full(Number(whose.value)) : '', used: [...naming().names?.keys() ?? []].map(full) }
      if (v) before = { names: new Set(chosen.map(full)), cells: cells(), radix: radix.value as Radix, keep: docPath ? keep.value !== '' : before.keep }
      dialog.close(); dialog.remove(); done(v)
    }
    const search = h('input', { type: 'search', placeholder: tr('筛选信号', 'Find signals'), ariaLabel: tr('筛选信号', 'Find signals'), oninput: () => list() })
    const names = h('div', { className: 'vcd-names' })
    const drawing = h('div', { className: 'vcd-drawing' })
    const clocks = h('select', { ariaLabel: tr('时钟', 'Clock'), onchange: () => { clock = clocks.value === '' ? undefined : Number(clocks.value); void draw() } })
    const start = h('input', { className: 'vcd-start', ariaLabel: tr('从', 'From'), onchange: () => { const t = second ? readTime(start.value, view ? spell(view.step * second).unit : 'ns') : /^\s*\d+\s*$/.test(start.value) ? Number(start.value) : null; if (t !== null) { at = Math.round(second ? t / second : t); mark = null } void draw() } })
    const setRate = () => { const s = readClock(rate.value); second = s ?? 0; rate.ariaInvalid = String(!!rate.value.trim() && s === null) }
    const rate = h('input', { className: 'vcd-rate', value: sampled.get(probes) ?? '', placeholder: tr('如 100MHz', 'e.g. 100MHz'), ariaLabel: tr('采样时钟', 'Sampling clock'), title: tr('ILA 只记第几个采样点。填上它的 clk 接的时钟，图上才有时间', 'An ILA counts samples. With the clock it is connected to, the diagram has times'), oninput: () => { setRate(); void draw() } })
    if (ila) setRate()
    /** A moment for people: a time, or the number of a sample. */
    const momentText = (ticks: number) => { if (!second) return String(ticks); const { value, unit } = spell(ticks * second, 12); return `${value} ${unit}` }
    /** On the screen. In files the letter that every keyboard has is better. */
    const shown = (ticks: number) => momentText(ticks).replace(/ us$/, ' μs')
    const count = h('input', { type: 'number', min: '1', max: '200', value: String(before.cells), ariaLabel: tr('画多少格', 'Cells'), oninput: () => void draw() })
    const cells = () => Math.max(1, Math.min(200, Math.round(Number(count.value)) || 16))
    const radix = h('select', { ariaLabel: tr('数值', 'Values'), onchange: () => void draw() }, ...([['hex', tr('十六进制', 'Hexadecimal')], ['dec', tr('十进制', 'Decimal')], ['signed', tr('有符号', 'Signed')], ['bin', tr('二进制', 'Binary')]] as const).map(([v, name]) => new Option(name, v, false, v === before.radix)))
    const states = h('textarea', { className: 'vcd-states', rows: 1, spellcheck: false, value: stated.text, placeholder: 'localparam IDLE = 0…', ariaLabel: tr('状态名', 'Names of states'), title: tr('把代码里的 localparam、enum、`define 或 VHDL 的 type 粘到这里，图上就写 IDLE、READ，不写 0、1', 'Paste the localparam, enum, `define or VHDL type from the code here, and the diagram says IDLE and READ instead of 0 and 1'), oninput: () => { options(); void draw() } })
    const whose = h('select', { ariaLabel: tr('状态名用在', 'Names are for'), onchange: () => { options(); void draw() } })
    const only = signals.findIndex((_s, id) => full(id) === stated.on)
    /** Which signals get names, and what is to be said about that. */
    const naming = (): { names?: Map<number, Map<string, string>>; note: string } => {
      const read = readStates(states.value)
      if (!read) return { note: states.value.trim() ? tr('没有认出状态名，要写成 localparam IDLE = 0, READ = 1; 这样', 'No names of states found. Write them like this: localparam IDLE = 0, READ = 1;') : '' }
      const own = whose.value ? [Number(whose.value)] : statesOf(chosen.map((id) => ({ id, ...signals[id] })), read).map((s) => s.id)
      // Names from last time are for the same signal, or for one that is called a state. Another file may have only one bus, which is none.
      if (!whose.value && states.value === stated.text) {
        const same = own.filter((id) => stated.used.includes(full(id)) || calledState(signals[id].name))
        if (!same.length) return { note: '' }
        own.splice(0, own.length, ...same)
      }
      if (!chosen.some((id) => signals[id].width > 1)) return { note: tr(`认出 ${read.names.size} 个状态名，在左边勾上状态信号就能用上`, `${read.names.size} names of states found; choose the signal of the state on the left`) }
      if (!own.length) return { note: tr(`认出 ${read.names.size} 个状态名，选一下用在哪个信号`, `${read.names.size} names of states found; choose the signal they are for`) }
      const twice = read.double[0]
      return { names: new Map(own.map((id) => [id, read.names])), note: twice ? tr(`${twice[1]} 和 ${twice[0]} 是同一个值，用了前一个`, `${twice[1]} and ${twice[0]} have the same value; the first is used`) : '' }
    }
    const mega = info.size / 1e6
    const keep = h('select', { ariaLabel: tr('波形留底', 'Keep the file'), disabled: !docPath, title: docPath ? tr('存到这篇文档放图片的文件夹里，图的第一行会写上它的位置', 'It is put into the folder with the pictures of this document, and the first line of the diagram says where') : tr('文档保存以后，才有地方放波形文件', 'The file can be kept once the document has been saved') },
      ...(docPath ? [new Option(tr(`原始文件（${mega < 1 ? `${Math.ceil(info.size / 1e3)} KB` : `${Math.round(mega)} MB`}）`, `The whole file (${mega < 1 ? `${Math.ceil(info.size / 1e3)} KB` : `${Math.round(mega)} MB`})`), 'whole'), new Option(tr('只留这一段前后', 'Only around this part'), 'part')] : []), new Option(docPath ? tr('不留', 'No') : tr('不留（文档还没有保存）', 'No (document not saved yet)'), ''))
    keep.value = !docPath || !before.keep ? '' : info.size > SMALL ? 'part' : 'whole'
    const written = (path: string, line: number | null = null) =>
      waveFrom({ ...view!, second }, radix.value as Radix, vcdRemark(path, second ? momentText(view!.from) : view!.from, ila && second ? rate.value.trim().replace(/^[\d.]+$/, '$&MHz') : ''), line, naming().names)
    /** The file first: the diagram names the place where it has been put. */
    const insert = async () => {
      if (!view || ok.disabled) return
      ok.disabled = true
      turn++
      const { from, step } = view
      const wide = step * view.cells * AROUND
      const way = keep.value
      if (way) said.textContent = tr('正在保存波形文件…', 'Saving the file…')
      const r = way && docPath ? await window.cinnabar.keepVcd({ docPath, copyTo, part: way === 'part' ? { called: momentText(from).replace(' ', ''), from: Math.max(info.start, Math.floor(from - wide)), to: Math.min(Math.max(info.end, Math.ceil(from)), Math.ceil(from + step * view.cells + wide)) } : null }) : null
      if (r && !r.ok) toast(tr('图已插入，但波形文件没有留底：', 'The diagram has been inserted, but the file could not be kept: ') + (r.message ?? ''), undefined, 7000)
      if (dialog.isConnected) finish(written(r?.path ?? info.name))
    }
    const of = h('select', { ariaLabel: tr('找哪个信号的变化', 'Changes of') })
    const jump = async (way: 1 | -1) => {
      const next = of.value && await window.cinnabar.vcdNext(Number(of.value), mark ?? (way > 0 ? at : at + 1), way)
      if (typeof next !== 'number') { said.textContent = way > 0 ? view && view.until !== null ? tr('这个文件的变化太多，后面的没有读进来', 'There is too much in this file; what comes later has not been read') : tr('后面没有变化了', 'No more changes after this') : tr('前面没有变化了', 'No changes before this'); return }
      mark = next
      // With something before it, or one would not see it change.
      at = Math.max(info.start, next - Math.round((view?.step ?? 0) * 2))
      await draw()
    }
    const back = h('button', { type: 'button', title: tr('上一次变化', 'Previous change'), ariaLabel: tr('上一次变化', 'Previous change'), onclick: () => void jump(-1) }, '‹')
    const on = h('button', { type: 'button', title: tr('下一次变化', 'Next change'), ariaLabel: tr('下一次变化', 'Next change'), onclick: () => void jump(1) }, '›')
    const said = h('span', { role: 'status' })
    const ok = h('button', { type: 'submit', className: 'primary', disabled: true }, tr('插入', 'Insert'))

    const list = () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
      const found = signals.flatMap((_s, id) => (!signals[id].hidden && words.every((w) => full(id).toLowerCase().includes(w)) ? [id] : []))
      let scope: string | null = null
      names.replaceChildren(...found.slice(0, SHOWN).flatMap((id) => {
        const s = signals[id]
        const row = h('label', null, h('input', { type: 'checkbox', checked: chosen.includes(id), onchange: (e: Event) => {
          if ((e.target as HTMLInputElement).checked) chosen.push(id)
          else chosen.splice(chosen.indexOf(id), 1)
          options(); void draw()
        } }), h('span', null, s.name))
        if (s.scope === scope) return [row]
        scope = s.scope
        return [h('div', { className: 'vcd-scope' }, s.scope), row]
      }), ...(found.length > SHOWN ? [h('p', null, tr(`还有 ${found.length - SHOWN} 个，输入名称来筛选`, `${found.length - SHOWN} more; type a name to find them`))] : found.length ? [] : [h('p', null, tr('没有这样的信号', 'No such signal'))]))
    }
    const options = () => {
      const single = chosen.filter((id) => signals[id].width === 1)
      if (clock !== undefined && clock >= 0 && !chosen.includes(clock)) clock = undefined
      clocks.replaceChildren(new Option(tr('自动', 'Automatic'), ''), ...single.map((id) => new Option(signals[id].name, String(id))), ...(ila ? [new Option(tr('一个采样点一格', 'A cell for each sample'), '-2')] : []), new Option(tr('不按时钟', 'None'), '-1'))
      clocks.value = clock === undefined ? '' : String(clock)
      const wide = chosen.filter((id) => signals[id].width > 1)
      const meant = whose.value || (only >= 0 && !whose.options.length ? String(only) : '')
      whose.replaceChildren(new Option('', ''), ...wide.map((id) => new Option(signals[id].name, String(id))))
      whose.value = wide.includes(Number(meant)) && meant ? meant : ''
      const by = whose.value ? [] : [...naming().names?.keys() ?? []]
      whose.options[0].text = by.length ? tr(`自动（${by.map((id) => signals[id].name).join('、')}）`, `Automatic (${by.map((id) => signals[id].name).join(', ')})`) : tr('选一个信号', 'Choose a signal')
      whose.hidden = !readStates(states.value)
      const was = of.value
      of.replaceChildren(...chosen.map((id) => new Option(signals[id].name, String(id))))
      of.value = chosen.includes(Number(was)) && was ? was : String(chosen.find((id) => !/cl(?:oc)?k/i.test(signals[id].name)) ?? chosen[0] ?? '')
      back.disabled = on.disabled = !chosen.length
    }
    const draw = async () => {
      const own = ++turn
      ok.disabled = true
      if (!chosen.length) { view = null; said.textContent = ''; drawing.replaceChildren(h('p', null, tr('在左边勾选要画的信号', 'Choose signals on the left'))); return }
      const slow = setTimeout(() => { said.textContent = tr('正在读取…', 'Reading…') }, 200)
      try {
        const now = await window.cinnabar.vcdView([...chosen], at, cells(), clock)
        if (own !== turn) return
        view = now
        const busy = now.traces.find((t) => t.many)
        if (busy) throw new Error(tr(`${busy.name} 在这段时间里变化太多，画不清楚。请减少格数，或者不选它。`, `${busy.name} changes too often in this time to be drawn. Take fewer cells, or leave it out.`))
        const svg = await renderDiagram('wavedrom', written(info.name, mark !== null && mark >= now.from ? mark : null), false)
        if (own !== turn) return
        const { scrollTop } = drawing
        drawing.innerHTML = svg
        drawing.scrollTop = scrollTop
        if (document.activeElement !== start) start.value = shown(now.from)
        if (clock === undefined) clocks.options[0].text = now.clock < 0 ? now.clock === -2 ? tr('自动（一个采样点一格）', 'Automatic (a cell for each sample)') : tr('自动（没有找到）', 'Automatic (none found)') : tr(`自动（${signals[now.clock].name}）`, `Automatic (${signals[now.clock].name})`)
        said.textContent = now.until !== null && now.from + now.step * now.cells > now.until ? tr('这个文件的变化太多，只能看到前面一部分', 'There is too much in this file; only the first part can be shown')
          : rate.ariaInvalid === 'true' ? tr('采样时钟要写成 100MHz 或 10ns 这样', 'Write the sampling clock like this: 100MHz or 10ns')
          : ila && naming().note ? naming().note
          : ila && !second ? tr(`一格 ${now.step} 个采样点。填上采样时钟，图上才有时间`, `A cell is ${now.step} samples. With the sampling clock the diagram has times`)
          : ila ? tr(`一格 ${shown(now.step)}（${now.step} 个采样点），最后的变化在 ${shown(info.end)}`, `A cell is ${shown(now.step)} (${now.step} samples); the last change is at ${shown(info.end)}`)
          : naming().note ? naming().note
          : tr(`一格 ${shown(now.step)}，仿真到 ${shown(info.end)}`, `A cell is ${shown(now.step)}; the simulation ends at ${shown(info.end)}`)
        ok.disabled = rate.ariaInvalid === 'true'
      } catch (e) {
        if (own === turn) { drawing.replaceChildren(h('p', null, (e as Error).message.replace(/^Error invoking.*?Error: /, ''))); said.textContent = '' }
      } finally { clearTimeout(slow) }
    }

    /** A capture is made for its trigger: that is where to begin, with something before it. */
    const begin = async () => {
      if (info.trigger !== null && chosen.length) {
        const first = await window.cinnabar.vcdView([...chosen], info.trigger, 1).catch(() => null)
        if (first) at = Math.max(info.start, info.trigger - first.step * Math.min(4, cells() >> 1))
      }
      await draw()
    }

    const field = (name: string, ...inner: Node[]) => h('label', null, h('span', null, name), ...inner)
    const dialog = h('dialog', { className: 'md-dialog vcd', ariaLabel: tr('导入波形', 'Import waveforms'), oncancel: (e: Event) => { e.preventDefault(); finish(null) } },
      h('form', { onsubmit: (e: Event) => { e.preventDefault(); if (document.activeElement?.matches('.vcd-start')) (document.activeElement as HTMLElement).blur(); else void insert() } },
        h('h3', null, tr('导入波形', 'Import Waveforms'), h('small', null, info.name)),
        h('div', { className: 'vcd-parts' }, h('div', { className: 'vcd-signals' }, search, names), drawing),
        h('div', { className: 'vcd-fields' }, ...(ila ? [field(tr('采样时钟', 'Sampling clock'), rate)] : []), field(tr('时钟', 'Clock'), clocks), field(tr('从', 'From'), start), field(tr('格数', 'Cells'), count), field(tr('数值', 'Values'), radix),
          h('label', null, h('span', null, tr('状态名', 'States')), h('span', { className: 'vcd-code' }, states), whose),
          h('div', { className: 'vcd-jump' }, h('span', null, tr('找变化', 'Find changes')), of, back, on)),
        h('div', { className: 'md-dialog-buttons' }, said, field(tr('波形留底', 'Keep the file'), keep), h('button', { type: 'button', onclick: () => finish(null) }, tr('取消', 'Cancel')), ok)))
    document.body.append(dialog)
    list(); options()
    dialog.showModal()
    ;(ila ? rate : search).focus()
    void begin()
  })
}
