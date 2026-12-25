/** Ctrl+P: finds documents by name and title, after `#` headings and after `>` commands of the menu. */
import type { Heading } from '../editor/headings'
import { basename, dirname, isInside, stem } from '../editor/paths'
import type { DocOutline, MenuNode } from '../../shared/types'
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

/** A row of the list. */
interface Item { name: string; title?: string; detail: string; key?: string; run(newWindow: boolean): void }

export interface QuickHost {
  folder: string | null
  open(path: string, o: { newWindow?: boolean; heading?: string; line?: number }): void
  /** The document in view, and its headings as they are now. */
  headings(): { path: string | null; list: Heading[] }
  jump(heading: number): void
  /** Gives the focus back to the text. */
  leave(): void
}

const MOST = 50
/** Also as an input method for Chinese writes them. */
const SIGNS: Record<string, 'headings' | 'commands'> = { '#': 'headings', '＃': 'headings', '>': 'commands', '＞': 'commands', '》': 'commands' }

const best = <T>(list: T[], score: (x: T) => number | null): T[] =>
  list.map((x) => ({ x, s: score(x) })).filter((r) => r.s !== null).sort((a, b) => b.s! - a.s!).map((r) => r.x)
/** The better of two scores, the second of which counts less. */
const either = (a: number | null, b: number | null, less: number): number | null => (b === null ? a : Math.max(a ?? -Infinity, b - less))

/** Documents by name, title or path. */
export function findFiles(files: string[], titles: ReadonlyMap<string, string>, query: string): string[] {
  if (!query) return files
  return best(files, (p) => either(either(fuzzy(query, basename(p)), fuzzy(query, titles.get(p.toLowerCase()) ?? ''), 60), fuzzy(query, p), 500))
}
/** Headings that have every word asked for in them. Those that begin with it come first, then those of a higher level. */
export function findHeadings<T extends { level: number; text: string }>(list: T[], query: string): T[] {
  const all = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!all.length) return list
  return best(list, ({ level, text }) => {
    const t = text.toLowerCase()
    if (!all.every((w) => t.includes(w))) return null
    const at = t.indexOf(all.join(' '))
    // The number of a chapter is not what one looks for.
    return (at < 0 ? 0 : /^[\s\d.、:：()（）一二三四五六七八九十第章节]*$/.test(t.slice(0, at)) ? 200 : 100) - level - t.length / 20
  })
}

interface Command { label: string; menu: string; key: string; checked: boolean; path: number[] }
const commandsIn = (nodes: MenuNode[], menu: string[] = [], path: number[] = []): Command[] => nodes.flatMap((x, i) =>
  !x.enabled || x.type === 'separator' ? [] : x.type === 'submenu' ? commandsIn(x.items, [...menu, x.label], [...path, i])
    : [{ label: x.label.replace(/…$/, ''), menu: menu.join(' › '), key: x.key, checked: x.checked, path: [...path, i] }])
export const findCommands = (list: Command[], query: string): Command[] =>
  query ? best(list, (c) => either(fuzzy(query, c.label), fuzzy(query, `${c.menu} ${c.label}`), 300)) : list

export async function quickOpen(host: QuickHost): Promise<void> {
  if (document.getElementById('quick-open')) return
  const { folder } = host
  let files: string[] = []
  let docs: DocOutline[] | null = null
  let commands: Command[] | null = null
  let titles = new Map<string, string>()
  let results: Item[] = []
  let index = 0
  const asked = new Set<string>()
  /** Asks for something once, and draws again when it is there. */
  const need = (what: string, get: () => Promise<void>) => { if (!asked.has(what)) { asked.add(what); void get().then(() => { if (panel.isConnected) draw() }) } }

  const list = h('div', { className: 'qo-list', role: 'listbox' })
  const input = h('input', { type: 'text', placeholder: tr('文件名或标题，# 找章节，> 找命令', 'File name or title, # for headings, > for commands'), spellcheck: false })
  const remove = () => { if (asked.has('docs') || asked.has('titles')) void window.cinnabar.outlines(null); panel.remove() }
  const pick = (item: Item | undefined, newWindow: boolean) => { if (item) { remove(); item.run(newWindow) } }
  const place = (dir: string) => (folder && dir.toLowerCase() === folder.toLowerCase() ? '' : folder && isInside(dir, folder) ? dir.slice(folder.length + 1) : dir)

  const called = (list: DocOutline[]) => { titles = new Map(list.map((d) => [d.path.toLowerCase(), d.title])) }
  const needDocs = () => { if (folder) need('docs', async () => { docs = await window.cinnabar.outlines(folder); called(docs) }) }
  // Asked for the headings meanwhile, the main process gives up the titles.
  const needTitles = () => { if (folder && !asked.has('docs')) need('titles', async () => { const list = await window.cinnabar.outlines(folder, true); if (!asked.has('docs')) called(list) }) }
  const find = (): { items: Item[]; none: string } => {
    const kind = SIGNS[input.value.trimStart()[0]]
    const q = input.value.trim().slice(kind ? 1 : 0).trim()
    if (kind === 'commands') {
      need('commands', async () => { commands = commandsIn(await window.cinnabar.menu()) })
      return {
        items: findCommands(commands ?? [], q).slice(0, MOST).map((c) => ({ name: (c.checked ? '✓ ' : '') + c.label, detail: c.menu, key: c.key, run: () => { host.leave(); window.cinnabar.menuClick(c.path) } })),
        none: commands ? tr('没有匹配的命令', 'No matching commands') : ''
      }
    }
    if (kind === 'headings') {
      needDocs()
      const here = host.headings()
      const own = here.path?.toLowerCase()
      const mine = findHeadings(here.list.map((x, i) => ({ ...x, i })), q).filter((x) => x.text).slice(0, MOST)
        .map((x): Item => ({ name: x.text, detail: tr('本文', 'This document'), key: `H${x.level}`, run: () => host.jump(x.i) }))
      // Without a word to look for, only those of the document in view are of use.
      const others = !q ? [] : findHeadings((docs ?? []).filter((d) => d.path.toLowerCase() !== own).flatMap((d) => d.headings.map((x) => ({ ...x, d }))), q).slice(0, MOST - mine.length)
        .map(({ d, ...x }): Item => ({ name: x.text, detail: [basename(d.path), place(dirname(d.path))].filter(Boolean).join('  —  '), key: `H${x.level}`, run: () => host.open(d.path, { heading: x.id, line: x.line }) }))
      return { items: [...mine, ...others], none: q && folder && !docs ? '' : tr('没有匹配的章节', 'No matching headings') }
    }
    if (q) needTitles()
    return {
      items: findFiles(files, titles, q).slice(0, MOST).map((p) => {
        const title = titles.get(p.toLowerCase())
        return { name: basename(p), title: title && title.toLowerCase() !== stem(p).toLowerCase() ? title : undefined, detail: place(dirname(p)) || '.', run: (newWindow) => host.open(p, { newWindow }) }
      }),
      none: tr('没有匹配的文件', 'No matching files')
    }
  }
  const draw = () => {
    const { items, none } = find()
    results = items
    index = Math.min(index, Math.max(0, results.length - 1))
    list.replaceChildren(...(results.length ? results.map((x, i) => h('div', {
      className: 'qo-item' + (i === index ? ' active' : ''), role: 'option',
      onmousedown: (e: MouseEvent) => { e.preventDefault(); pick(x, e.ctrlKey) }
    }, h('div', { className: 'qo-line' }, h('span', { className: 'qo-name' }, x.name), x.title && h('span', { className: 'qo-title' }, x.title), x.key && h('span', { className: 'qo-key' }, x.key)), h('div', { className: 'qo-path' }, x.detail))) : none ? [h('div', { className: 'qo-empty' }, none)] : []))
    list.children[index]?.scrollIntoView({ block: 'nearest' })
  }
  input.addEventListener('input', () => { index = 0; draw() })
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); index = (index + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % Math.max(1, results.length); draw() }
    else if (e.key === 'Enter') { e.preventDefault(); pick(results[index], e.ctrlKey) }
    else if (e.key === 'Escape') { e.preventDefault(); remove(); host.leave() }
  })
  input.addEventListener('blur', () => setTimeout(() => { if (panel.isConnected) remove() }, 100))
  const panel = h('div', { id: 'quick-open' }, input, list)
  document.body.append(panel)
  input.focus()

  const recent = (await window.cinnabar.recent()).files
  files = recent
  if (panel.isConnected) draw()
  if (folder) {
    const here = await window.cinnabar.fileNames(folder)
    files = [...new Set([...recent, ...here])]
    if (panel.isConnected) draw()
  }
}
