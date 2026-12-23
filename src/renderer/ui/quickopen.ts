/** Ctrl+P palette: fuzzy search over files in the current folder and recent files. */
import { basename, dirname, isInside } from '../editor/paths'
import { tr } from '../../shared/i18n'
import { h } from './dom'

/** Subsequence match. Higher is better; null when `query` does not occur in order. */
export function fuzzy(query: string, text: string): number | null {
  const q = query.toLowerCase()
  const t = text.toLowerCase()
  const at = t.indexOf(q)
  if (at >= 0) return 1000 - at - t.length / 100 + (at === 0 || /[\s\\/_.-]/.test(t[at - 1]) ? 200 : 0)
  let score = 0
  let pos = -1
  for (const ch of q) {
    if (ch === ' ') continue
    const next = t.indexOf(ch, pos + 1)
    if (next < 0) return null
    score += next === pos + 1 ? 10 : /[\s\\/_.-]/.test(t[next - 1] ?? ' ') ? 6 : 1
    pos = next
  }
  return score - t.length / 100
}

export async function quickOpen(folder: string | null, open: (path: string, newWindow: boolean) => void, focusBack: () => void): Promise<void> {
  if (document.getElementById('quick-open')) return
  let files: string[] = []
  let results: string[] = []
  let index = 0
  const list = h('div', { className: 'qo-list', role: 'listbox' })
  const input = h('input', { type: 'text', placeholder: tr('输入文件名以打开', 'Type a file name'), spellcheck: false })
  const close = () => { panel.remove(); focusBack() }
  const pick = (path: string | undefined, newWindow: boolean) => { if (path) { panel.remove(); open(path, newWindow) } }
  const draw = () => {
    const q = input.value.trim()
    results = (q
      ? files.map((p) => ({ p, s: fuzzy(q, basename(p)) ?? ((v) => (v === null ? null : v - 500))(fuzzy(q, p)) })).filter((x) => x.s !== null).sort((a, b) => b.s! - a.s!).map((x) => x.p)
      : files).slice(0, 50)
    index = Math.min(index, Math.max(0, results.length - 1))
    list.replaceChildren(...(results.length ? results.map((p, i) => h('div', {
      className: 'qo-item' + (i === index ? ' active' : ''), role: 'option',
      onmousedown: (e: MouseEvent) => { e.preventDefault(); pick(p, e.ctrlKey) }
    }, h('div', { className: 'qo-name' }, basename(p)), h('div', { className: 'qo-path' }, folder && isInside(p, folder) ? dirname(p).slice(folder.length + 1) || '.' : dirname(p)))) : [h('div', { className: 'qo-empty' }, tr('没有匹配的文件', 'No matching files'))]))
    list.children[index]?.scrollIntoView({ block: 'nearest' })
  }
  input.addEventListener('input', () => { index = 0; draw() })
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); index = (index + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % Math.max(1, results.length); draw() }
    else if (e.key === 'Enter') { e.preventDefault(); pick(results[index], e.ctrlKey) }
    else if (e.key === 'Escape') { e.preventDefault(); close() }
  })
  input.addEventListener('blur', () => setTimeout(() => { if (panel.isConnected) panel.remove() }, 100))
  const panel = h('div', { id: 'quick-open' }, input, list)
  document.body.append(panel)
  input.focus()

  const recent = (await window.cinnabar.recent()).files
  files = recent
  draw()
  if (folder) {
    const here = (await window.cinnabar.listFiles(folder)).map((f) => f.path)
    files = [...new Set([...recent, ...here])]
    if (panel.isConnected) draw()
  }
}
