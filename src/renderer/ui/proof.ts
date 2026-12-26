/** Proofreading: a list in the side bar of what `editor/proof.ts` has found, to be put right or left alone one by one, or all of a kind at once. */
import { tr } from '../../shared/i18n'
import type { End } from '../editor/loose-ends'
import { AT_ONCE, atOnce, RULES, type Issue, type Rule } from '../editor/proof'
import { h, toast } from './dom'

export interface ProofHost {
  /** Which document is in view. */
  doc(): string
  /** What there is to say about the text, or null while it cannot be changed here. */
  issues(choice: ReadonlyMap<string, string>): Issue[] | null
  /** What is still open in it. With `anew` files are looked for again. */
  ends(anew: boolean): Issue[]
  /** Underlines them in the text. */
  mark(issues: Issue[], now: Issue | null): void
  /** Brings one into view. */
  show(issue: Issue): void
  apply(issue: Issue): void
  /** Puts right all of a kind but those that are ignored, and says by which names they are to be known now. */
  applyAll(rule: Rule, choice: ReadonlyMap<string, string>, ignored: (issue: Issue) => boolean): { count: number; ignored: string[]; undo: () => boolean }
  /** Back to the text. */
  leave(): void
}

const NAMES: Record<Rule, [string, string]> = { number: ['图号', 'Numbers'], punct: ['标点', 'Punctuation'], quote: ['引号', 'Quotes'], space: ['空格', 'Spaces'], repeat: ['重复', 'Repeats'], pair: ['括号', 'Brackets'], term: ['用词', 'Words'], end: ['收尾', 'Loose ends'] }
const name = (rule: Rule): string => tr(...NAMES[rule])
const END_NAMES: Record<End, [string, string]> = { formula: ['公式', 'Formula'], picture: ['缺图', 'Picture'], link: ['断链', 'Link'], number: ['图号', 'Number'], task: ['待办', 'Task'], remark: ['批注', 'Note'] }
/** Longer lists say nothing more, and take their time. */
const MOST = 200
const KEEP = 3000

/** A list that is kept from one start to the next. */
function kept<T>(key: string, fallback: T): { value: T; save(): void } {
  let value = fallback
  try { value = JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback } catch { /* as if there were none */ }
  return { value, save: () => localStorage.setItem(key, JSON.stringify(value)) }
}

export class ProofPanel {
  readonly el = h('div', { className: 'proof' })
  private head = h('div', { className: 'proof-head', role: 'status' })
  private kinds = h('div', { className: 'outline-kinds proof-kinds' })
  private atOnce = h('div', { className: 'proof-all', role: 'group', ariaLabel: tr('一键改正', 'Change all at once') })
  private list = h('div', { className: 'proof-list' })
  private foot = h('div', { className: 'proof-foot' })
  private all: Issue[] = []
  /** What is still open: no mistakes, so they are in a list of their own. */
  private ends: Issue[] = []
  private shown: Issue[] = []
  private now: Issue | null = null
  private rule: Rule | null = null
  private open = false
  private doc = ''
  private ignored = kept<string[]>('proof-ignored', [])
  private off = kept<Rule[]>('proof-off', [])
  private words = kept<[string, string][]>('proof-words', [])

  constructor(private host: ProofHost) {
    this.el.append(this.head, this.kinds, this.atOnce, this.list, this.foot)
    this.list.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
      if (step) this.go(this.shown[Math.max(0, Math.min(this.shown.length - 1, this.shown.indexOf(this.now!) + step))])
      else if (e.key === 'Escape') this.host.leave()
      else if (e.target !== this.list.querySelector('.active')) return
      else if (e.key === 'Enter') this.fix()
      else if (e.key === 'Delete') this.ignore()
      else return
      e.preventDefault()
      e.stopPropagation()
    })
  }

  /** The list has come into view, or gone. */
  setOpen(open: boolean): void {
    if (open === this.open) return
    this.open = open
    if (open) { this.now = null; this.refresh(true); return }
    this.host.mark([], null)
  }
  get isOpen(): boolean { return this.open }
  focus(): void { (this.list.querySelector<HTMLElement>('.active') ?? this.list.querySelector<HTMLElement>('.proof-row'))?.focus() }

  /** Without those that nobody wants to hear of. */
  private wanted(list: Issue[], ignored = new Set(this.ignored.value)): Issue[] { return list.filter((x) => !this.off.value.includes(x.rule) && !ignored.has(x.id)) }
  /** Of what is still open, all that is worth a word. */
  worth(ends: Issue[]): Issue[] { return this.off.value.includes('end') ? [] : this.wanted(ends) }
  /** Lists only one kind. */
  choose(rule: Rule): void { this.doc = this.host.doc(); this.rule = rule; this.now = null; this.refresh() }

  /** Reads the text again. */
  refresh(anew = false): void {
    if (!this.open) { this.host.mark([], null); return }
    const held = this.list.contains(document.activeElement)
    if (this.doc !== this.host.doc()) { this.doc = this.host.doc(); this.now = this.rule = null; anew = true }
    const found = this.host.issues(new Map(this.words.value))
    if (!found) {
      this.all = this.shown = this.ends = []
      this.head.textContent = tr('回到页面后接着校对', 'Goes on when you are back on the page')
      for (const x of [this.kinds, this.atOnce, this.list, this.foot]) x.replaceChildren()
      return
    }
    const ends = this.host.ends(anew)
    this.all = this.wanted(found)
    this.ends = this.worth(ends)
    if (this.rule && !this.of(this.rule).length) this.rule = null
    this.shown = this.of(this.rule).slice(0, MOST)
    // The same one as before, or what comes next in the text.
    const before = this.now
    if (before) this.now = this.shown.filter((x) => x.id === before.id).sort((a, b) => Math.abs(a.from - before.from) - Math.abs(b.from - before.from))[0] ?? this.shown.find((x) => x.from >= before.from) ?? this.shown.at(-1) ?? null
    this.draw(found.length - this.all.length + ends.length - this.ends.length)
    this.mark()
    if (held) this.focus()
  }

  private of(rule: Rule | null): Issue[] { return rule === 'end' ? this.ends : rule ? this.all.filter((x) => x.rule === rule) : this.all }
  /** Tasks and notes are no mistakes, so only the one that is meant is marked. */
  private mark(): void { this.host.mark(this.shown.filter((x) => x === this.now || x.end !== 'task' && x.end !== 'remark'), this.now) }

  private go(x: Issue | undefined): void {
    if (!x) return
    this.now = x
    this.draw()
    this.mark()
    this.host.show(x)
    this.focus()
  }

  private fix(): void {
    const x = this.current()
    if (!x?.edits.length) return
    this.host.apply(x)
    this.next(x)
  }
  private fixAll(rule: Rule): void {
    const known = new Set(this.ignored.value)
    const { count, ignored, undo } = this.host.applyAll(rule, new Map(this.words.value), (x) => known.has(x.id))
    if (ignored.length) { this.ignored.value = [...new Set([...this.ignored.value, ...ignored])].slice(-KEEP); this.ignored.save() }
    this.now = null
    this.refresh()
    this.focus()
    const left = this.all.filter((x) => x.rule === rule).length
    if (count) toast(tr(`改正了 ${count} 处${name(rule)}`, `${count} changed: ${name(rule).toLowerCase()}`) + (left ? tr(`，还有 ${left} 处要你来定`, `; ${left} left for you to decide`) : ''), { label: tr('撤销', 'Undo'), run: () => { if (undo()) this.refresh(); else toast(tr('之后又改过文档了，请回到那篇文档按 Ctrl+Z 逐步撤销', 'The text has changed since. Go back to it and press Ctrl+Z step by step')) } }, 9000)
  }
  private ignore(): void {
    const x = this.current()
    if (!x) return
    this.ignored.value = [...new Set([...this.ignored.value, x.id])].slice(-KEEP)
    this.ignored.save()
    this.next(x)
  }
  /** The text may have changed since it was read, and with it the places. */
  private current(): Issue | null { this.refresh(); return this.now }
  private next(from: Issue): void {
    // A space more or less behind it is not worth a step back.
    this.now = { ...from, id: '' }
    this.refresh()
    if (this.now && this.now.id) this.host.show(this.now)
    this.focus()
  }

  private hidden = 0
  private draw(hidden = this.hidden): void {
    this.hidden = hidden
    const { all, shown, now } = this
    const count = (rule: Rule | null) => this.of(rule).length
    this.head.textContent = this.rule === 'end' ? tr(`还有 ${this.ends.length} 处没有收尾`, `${this.ends.length} loose ${this.ends.length > 1 ? 'ends' : 'end'}`) : all.length ? tr(`有 ${all.length} 处可以看看`, `${all.length} ${all.length > 1 ? 'places' : 'place'} to look at`) : tr('没有发现问题', 'Nothing found')
    const kind = (rule: Rule | null, label: string) => h('button', { type: 'button', className: rule === this.rule ? 'active' : '', ariaPressed: String(rule === this.rule), onclick: () => { this.rule = rule; this.now = null; this.refresh() } }, label, h('small', null, String(count(rule))))
    const rules = RULES.filter(count)
    this.kinds.replaceChildren(...(rules.length > 1 || this.ends.length ? [kind(null, tr('全部', 'All')), ...rules.map((r) => kind(r, name(r)))] : []))
    const many = AT_ONCE.map((rule) => ({ rule, count: all.filter((x) => x.rule === rule && atOnce(x)).length })).filter((x) => x.count && (!this.rule || x.rule === this.rule))
    // The row above chooses what is listed, so these say what they do and leave the numbers to it.
    this.atOnce.replaceChildren(...(many.length ? [!this.rule && h('span', null, tr('一键改正', 'Change all')), ...many.map(({ rule, count }) => h('button', {
      type: 'button', data: { rule, count: String(count) }, title: tr(`把这 ${count} 处${name(rule)}一起改正，可以撤销`, `Changes all ${count} at once; can be undone`), onclick: () => this.fixAll(rule)
    }, this.rule ? tr(`改正这 ${count} 处`, `Change all ${count}`) : tr(`改${name(rule)}`, name(rule))))].filter((x) => x !== false) : []))
    this.list.replaceChildren(...shown.map((x) => this.row(x, x === now)))
    if (count(this.rule) > shown.length) this.list.append(h('p', null, tr(`还有 ${count(this.rule) - shown.length} 处，看完上面的再列出来。`, `${count(this.rule) - shown.length} more will be listed when these are done.`)))
    if (!shown.length) this.list.append(h('p', null, tr('检查了图号、标点、引号、数字和单位之间的空格、重复的字、成对的括号，以及同一个词的不同写法。全部在本机完成。', 'Punctuation, quotes, spaces between numbers and units, repeated words, brackets, and words in several spellings were checked, all on this computer.')))
    const link = (label: string, run: () => void) => h('button', { type: 'button', onclick: () => { run(); this.refresh() } }, label)
    const only = this.rule ?? (rules.length === 1 ? rules[0] : null)
    const { off, ignored, words } = this
    this.foot.replaceChildren(...[
      only && link(tr(`不检查${name(only)}`, `Do not check ${name(only).toLowerCase()}`), () => { off.value = [...off.value, only]; off.save(); this.rule = null }),
      off.value.length > 0 && link(tr(`重新检查${off.value.map(name).join('、')}`, `Check ${off.value.map(name).join(', ').toLowerCase()} again`), () => { off.value = []; off.save() }),
      hidden > 0 && ignored.value.length > 0 && link(tr('重新列出忽略过的', 'List what was ignored'), () => { ignored.value = []; ignored.save(); words.value = []; words.save() })
    ].filter((x) => x !== false && x !== null))
  }

  private row(x: Issue, now: boolean): HTMLElement {
    const text = h('div', { className: x.end ? 'proof-text proof-end' : 'proof-text' }, x.rule === 'end' || this.rule === 'end' ? h('small', null, tr(...END_NAMES[x.end!])) : '', x.before && h('span', null, x.before), x.edits.length ? h('del', null, x.text) : h('mark', null, x.text), x.edits.length > 0 && h('ins', null, x.now), h('span', null, x.after))
    if (!now) return h('div', { className: 'proof-row', tabIndex: -1, onclick: () => this.go(x) }, text)
    // The other spellings of a word, for whoever wants another one throughout.
    const others = x.term?.forms.filter(([form]) => form !== x.now) ?? []
    return h('div', { className: 'proof-row active', tabIndex: 0, onclick: () => this.host.show(x) }, text,
      h('div', { className: 'proof-why' }, x.why),
      h('div', { className: 'proof-do' },
        x.edits.length > 0 && h('button', { type: 'button', className: 'proof-fix', title: 'Enter', onclick: (e: Event) => { e.stopPropagation(); this.fix() } }, tr('改正', 'Change')),
        h('button', { type: 'button', title: 'Delete', onclick: (e: Event) => { e.stopPropagation(); this.ignore() } }, tr('忽略', 'Ignore')),
        ...others.map(([form]) => h('button', { type: 'button', onclick: (e: Event) => {
          e.stopPropagation()
          this.words.value = [...this.words.value.filter(([k]) => k !== x.term!.key), [x.term!.key, form] as [string, string]].slice(-KEEP)
          this.words.save()
          this.refresh()
        } }, tr(`统一成 ${form}`, `Prefer ${form}`)))))
  }
}
