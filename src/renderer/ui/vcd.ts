/** Makes a timing diagram of what a simulator has written: which signals, from when, how many cycles, with the drawing beside it. */
import { tr } from '../../shared/i18n'
import type { VcdInfo, VcdView } from '../../shared/types'
import { renderDiagram } from '../editor/render'
import { type Radix, spell, waveFrom } from '../editor/wave-vcd'
import { h, toast } from './dom'

/** So many names are put on the page. With more of them one looks for a name. */
const SHOWN = 400
/** What was chosen last, by name: a simulation is run again and again. */
let before: { names: Set<string>; cells: number; radix: Radix } = { names: new Set(), cells: 16, radix: 'hex' }

const SECONDS: Record<string, number> = { s: 1, ms: 1e-3, us: 1e-6, 'µs': 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 }
/** In seconds. A number alone is in `unit`. */
function readTime(text: string, unit: string): number | null {
  const m = /^\s*(\d+\.?\d*|\.\d+)\s*([munpfµ]?s)?\s*$/i.exec(text)
  return m && Number(m[1]) * SECONDS[(m[2] ?? unit).toLowerCase()]
}

/** The code for a diagram, or `null`. */
export async function importVcd(): Promise<string | null> {
  const info = await window.cinnabar.openVcd()
  if (!info) return null
  if (typeof info === 'string') { toast(info, undefined, 7000); return null }
  try { return await choose(info) } finally { window.cinnabar.closeVcd() }
}

function choose(info: VcdInfo): Promise<string | null> {
  const { signals, second } = info
  const full = (id: number) => `${signals[id].scope}.${signals[id].name}`
  const kept = signals.flatMap((_s, id) => (before.names.has(full(id)) ? [id] : []))
  // In the order in which they were chosen, which is that of the drawing.
  const chosen = kept.length ? kept : signals.flatMap((s, id) => (s.scope === signals[0].scope ? [id] : [])).slice(0, 8)
  let clock: number | undefined
  let at = 0
  /** Where the last jump went, marked in the drawing. */
  let mark: number | null = null
  let view: VcdView | null = null
  let code = ''
  let turn = 0

  return new Promise((done) => {
    const finish = (v: string | null) => {
      turn++
      if (v) before = { names: new Set(chosen.map(full)), cells: cells(), radix: radix.value as Radix }
      dialog.close(); dialog.remove(); done(v)
    }
    const search = h('input', { type: 'search', placeholder: tr('筛选信号', 'Find signals'), ariaLabel: tr('筛选信号', 'Find signals'), oninput: () => list() })
    const names = h('div', { className: 'vcd-names' })
    const drawing = h('div', { className: 'vcd-drawing' })
    const clocks = h('select', { ariaLabel: tr('时钟', 'Clock'), onchange: () => { clock = clocks.value === '' ? undefined : Number(clocks.value); void draw() } })
    const start = h('input', { className: 'vcd-start', ariaLabel: tr('从', 'From'), onchange: () => { const t = readTime(start.value, view ? spell(view.step * view.second).unit : 'ns'); if (t !== null) { at = Math.round(t / second); mark = null } void draw() } })
    const count = h('input', { type: 'number', min: '1', max: '200', value: String(before.cells), ariaLabel: tr('画多少格', 'Cells'), oninput: () => void draw() })
    const cells = () => Math.max(1, Math.min(200, Math.round(Number(count.value)) || 16))
    const radix = h('select', { ariaLabel: tr('数值', 'Values'), onchange: () => void draw() }, ...([['hex', tr('十六进制', 'Hexadecimal')], ['dec', tr('十进制', 'Decimal')], ['signed', tr('有符号', 'Signed')], ['bin', tr('二进制', 'Binary')]] as const).map(([v, name]) => new Option(name, v, false, v === before.radix)))
    const of = h('select', { ariaLabel: tr('找哪个信号的变化', 'Changes of') })
    const jump = async (way: 1 | -1) => {
      const next = of.value && await window.cinnabar.vcdNext(Number(of.value), mark ?? (way > 0 ? at : at + 1), way)
      if (typeof next !== 'number') { said.textContent = way > 0 ? view && view.until !== null ? tr('这个文件的变化太多，后面的没有读进来', 'There is too much in this file; what comes later has not been read') : tr('后面没有变化了', 'No more changes after this') : tr('前面没有变化了', 'No changes before this'); return }
      mark = next
      // With something before it, or one would not see it change.
      at = Math.max(0, next - Math.round((view?.step ?? 0) * 2))
      await draw()
    }
    const back = h('button', { type: 'button', title: tr('上一次变化', 'Previous change'), ariaLabel: tr('上一次变化', 'Previous change'), onclick: () => void jump(-1) }, '‹')
    const on = h('button', { type: 'button', title: tr('下一次变化', 'Next change'), ariaLabel: tr('下一次变化', 'Next change'), onclick: () => void jump(1) }, '›')
    const said = h('span', { role: 'status' })
    const ok = h('button', { type: 'submit', className: 'primary', disabled: true }, tr('插入', 'Insert'))

    const list = () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
      const found = signals.flatMap((_s, id) => (words.every((w) => full(id).toLowerCase().includes(w)) ? [id] : []))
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
      clocks.replaceChildren(new Option(tr('自动', 'Automatic'), ''), ...single.map((id) => new Option(signals[id].name, String(id))), new Option(tr('不按时钟', 'None'), '-1'))
      clocks.value = clock === undefined ? '' : String(clock)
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
        const from = spell(now.from * second, 12)
        const busy = now.traces.find((t) => t.many)
        if (busy) throw new Error(tr(`${busy.name} 在这段时间里变化太多，画不清楚。请减少格数，或者不选它。`, `${busy.name} changes too often in this time to be drawn. Take fewer cells, or leave it out.`))
        code = waveFrom(now, radix.value as Radix, tr(`${info.name}，从 ${from.value} ${from.unit} 起`, `${info.name}, from ${from.value} ${from.unit}`))
        const shown = mark === null || mark < now.from ? code : code.replace(/ \}$/, `, highlight: [{ from: "${(mark - now.from) / now.step}tCK" }] }`)
        const svg = await renderDiagram('wavedrom', shown, false)
        if (own !== turn) return
        const { scrollTop } = drawing
        drawing.innerHTML = svg
        drawing.scrollTop = scrollTop
        if (document.activeElement !== start) start.value = `${from.value} ${from.unit}`
        if (clock === undefined) clocks.options[0].text = now.clock < 0 ? tr('自动（没有找到）', 'Automatic (none found)') : tr(`自动（${signals[now.clock].name}）`, `Automatic (${signals[now.clock].name})`)
        const end = spell(info.end * second, 12)
        said.textContent = now.until !== null && now.from + now.step * now.cells > now.until ? tr('这个文件的变化太多，只能看到前面一部分', 'There is too much in this file; only the first part can be shown')
          : tr(`一格 ${spell(now.step * second).value} ${spell(now.step * second).unit}，仿真到 ${end.value} ${end.unit}`, `A cell is ${spell(now.step * second).value} ${spell(now.step * second).unit}; the simulation ends at ${end.value} ${end.unit}`)
        ok.disabled = false
      } catch (e) {
        if (own === turn) { drawing.replaceChildren(h('p', null, (e as Error).message.replace(/^Error invoking.*?Error: /, ''))); said.textContent = '' }
      } finally { clearTimeout(slow) }
    }

    const field = (name: string, ...inner: Node[]) => h('label', null, h('span', null, name), ...inner)
    const dialog = h('dialog', { className: 'md-dialog vcd', ariaLabel: tr('从仿真波形导入', 'Import from a simulation'), oncancel: (e: Event) => { e.preventDefault(); finish(null) } },
      h('form', { onsubmit: (e: Event) => { e.preventDefault(); if (document.activeElement?.matches('.vcd-start')) (document.activeElement as HTMLElement).blur(); else if (!ok.disabled) finish(code) } },
        h('h3', null, tr('从仿真波形导入', 'Import from a Simulation'), h('small', null, info.name)),
        h('div', { className: 'vcd-parts' }, h('div', { className: 'vcd-signals' }, search, names), drawing),
        h('div', { className: 'vcd-fields' }, field(tr('时钟', 'Clock'), clocks), field(tr('从', 'From'), start), field(tr('格数', 'Cells'), count), field(tr('数值', 'Values'), radix),
          h('div', { className: 'vcd-jump' }, h('span', null, tr('找变化', 'Find changes')), of, back, on)),
        h('div', { className: 'md-dialog-buttons' }, said, h('button', { type: 'button', onclick: () => finish(null) }, tr('取消', 'Cancel')), ok)))
    document.body.append(dialog)
    list(); options()
    dialog.showModal()
    search.focus()
    void draw()
  })
}
