/** Makes a timing diagram of what a simulator has written: which signals, from when, how many cycles, with the drawing beside it. */
import { tr } from '../../shared/i18n'
import { spell } from '../../shared/time'
import type { VcdInfo, VcdView } from '../../shared/types'
import { vcdRemark } from '../../shared/vcd-name'
import { renderDiagram } from '../editor/render'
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

const SECONDS: Record<string, number> = { s: 1, ms: 1e-3, us: 1e-6, 'µs': 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 }
/** In seconds. A number alone is in `unit`. */
function readTime(text: string, unit: string): number | null {
  const m = /^\s*(\d+\.?\d*|\.\d+)\s*([munpfµ]?s)?\s*$/i.exec(text)
  return m && Number(m[1]) * SECONDS[(m[2] ?? unit).toLowerCase()]
}

/** The code for a diagram, or `null`. The file it is made from is kept where `docPath` has its pictures. */
export async function importVcd(docPath: string | null, copyTo: string | null): Promise<string | null> {
  const info = await window.cinnabar.openVcd()
  if (!info) return null
  if (typeof info === 'string') { toast(info, undefined, 7000); return null }
  try { return await choose(info, docPath, copyTo) } finally { window.cinnabar.closeVcd() }
}

function choose(info: VcdInfo, docPath: string | null, copyTo: string | null): Promise<string | null> {
  const { signals, second } = info
  const full = (id: number) => `${signals[id].scope}.${signals[id].name}`
  const kept = signals.flatMap((_s, id) => (before.names.has(full(id)) ? [id] : []))
  // In the order in which they were chosen, which is that of the drawing.
  const chosen = kept.length ? kept : signals.flatMap((s, id) => (s.scope === signals[0].scope ? [id] : [])).slice(0, 8)
  let clock: number | undefined
  let at = info.start
  /** Where the last jump went, marked in the drawing. */
  let mark: number | null = null
  let view: VcdView | null = null
  let turn = 0

  return new Promise((done) => {
    const finish = (v: string | null) => {
      turn++
      if (v) before = { names: new Set(chosen.map(full)), cells: cells(), radix: radix.value as Radix, keep: docPath ? keep.value !== '' : before.keep }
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
    const mega = info.size / 1e6
    const keep = h('select', { ariaLabel: tr('波形留底', 'Keep the file'), disabled: !docPath, title: docPath ? tr('存到这篇文档放图片的文件夹里，图的第一行会写上它的位置', 'It is put into the folder with the pictures of this document, and the first line of the diagram says where') : tr('文档保存以后，才有地方放波形文件', 'The file can be kept once the document has been saved') },
      ...(docPath ? [new Option(tr(`原始文件（${mega < 1 ? `${Math.ceil(info.size / 1e3)} KB` : `${Math.round(mega)} MB`}）`, `The whole file (${mega < 1 ? `${Math.ceil(info.size / 1e3)} KB` : `${Math.round(mega)} MB`})`), 'whole'), new Option(tr('只留这一段前后', 'Only around this part'), 'part')] : []), new Option(docPath ? tr('不留', 'No') : tr('不留（文档还没有保存）', 'No (document not saved yet)'), ''))
    keep.value = !docPath || !before.keep ? '' : info.size > SMALL ? 'part' : 'whole'
    const written = (path: string) => { const from = spell(view!.from * second, 12); return waveFrom(view!, radix.value as Radix, vcdRemark(path, `${from.value} ${from.unit}`)) }
    /** The file first: the diagram names the place where it has been put. */
    const insert = async () => {
      if (!view || ok.disabled) return
      ok.disabled = true
      turn++
      const { from, step } = view
      const wide = step * view.cells * AROUND
      const way = keep.value
      if (way) said.textContent = tr('正在保存波形文件…', 'Saving the file…')
      const r = way && docPath ? await window.cinnabar.keepVcd({ docPath, copyTo, part: way === 'part' ? { at: from, from: Math.max(info.start, Math.floor(from - wide)), to: Math.min(Math.max(info.end, Math.ceil(from)), Math.ceil(from + step * view.cells + wide)) } : null }) : null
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
        const busy = now.traces.find((t) => t.many)
        if (busy) throw new Error(tr(`${busy.name} 在这段时间里变化太多，画不清楚。请减少格数，或者不选它。`, `${busy.name} changes too often in this time to be drawn. Take fewer cells, or leave it out.`))
        const code = written(info.name)
        const shown = mark === null || mark < now.from ? code : code.replace(/ \}$/, `, highlight: [{ from: "${(mark - now.from) / now.step}tCK" }] }`)
        const svg = await renderDiagram('wavedrom', shown, false)
        if (own !== turn) return
        const { scrollTop } = drawing
        drawing.innerHTML = svg
        drawing.scrollTop = scrollTop
        if (document.activeElement !== start) start.value = Object.values(spell(now.from * second, 12)).join(' ')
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
      h('form', { onsubmit: (e: Event) => { e.preventDefault(); if (document.activeElement?.matches('.vcd-start')) (document.activeElement as HTMLElement).blur(); else void insert() } },
        h('h3', null, tr('从仿真波形导入', 'Import from a Simulation'), h('small', null, info.name)),
        h('div', { className: 'vcd-parts' }, h('div', { className: 'vcd-signals' }, search, names), drawing),
        h('div', { className: 'vcd-fields' }, field(tr('时钟', 'Clock'), clocks), field(tr('从', 'From'), start), field(tr('格数', 'Cells'), count), field(tr('数值', 'Values'), radix),
          h('div', { className: 'vcd-jump' }, h('span', null, tr('找变化', 'Find changes')), of, back, on)),
        h('div', { className: 'md-dialog-buttons' }, said, field(tr('波形留底', 'Keep the file'), keep), h('button', { type: 'button', onclick: () => finish(null) }, tr('取消', 'Cancel')), ok)))
    document.body.append(dialog)
    list(); options()
    dialog.showModal()
    search.focus()
    void draw()
  })
}
