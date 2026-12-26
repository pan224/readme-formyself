/** What a place in the text leads to, as long as the mouse rests on it: the beginning of another document, or a figure that a link leads to or that is spoken of by its number. */
import { tr } from '../../shared/i18n'
import type { LinkPreview } from '../../shared/types'
import { leadsToDoc } from '../editor/doc-links'
import { basename } from '../editor/paths'
import { h } from './dom'
import { Paper } from './paper'

/** It is a piece of paper from the other place, so the margins of its page are left out. */
const PIECE = `#write { max-width: none !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; font-size: 13.5px; } #write > :first-child { margin-top: 0; }
  .one > * { margin-block: 0 !important; } .one :is(img, svg:not(.katex *)) { max-height: 300px; max-width: 100% !important; }`
/** So long the mouse has to rest. */
const REST = 400

type Part = Node | string
class Peek {
  private title = h('div', { className: 'peek-title' })
  private page = h('div', { className: 'peek-page' })
  private hint = h('div', { className: 'peek-hint' })
  private tip = h('div', { className: 'link-peek', hidden: true }, this.title, this.page, this.hint)
  private piece = new Paper(this.page, PIECE)
  private turn = 0
  private timer = 0

  constructor(private theme: () => string) { document.body.append(this.tip) }

  hide(): void { this.turn++; clearTimeout(this.timer); this.tip.hidden = true }
  /** In a moment, unless something else is to be shown until then. `make` may find that there is nothing. */
  soon(make: () => Promise<{ title: Part[]; html: string; hint: string; at: () => DOMRect | undefined; one?: boolean } | null>): void {
    this.hide()
    const id = this.turn
    this.timer = window.setTimeout(async () => {
      const x = await make()
      if (!x || id !== this.turn) return
      if (x.html) await this.piece.dress(this.theme())
      const at = x.at()
      if (id !== this.turn || !at) return
      const { tip, page, title, hint, piece: { write } } = this
      title.replaceChildren(...x.title)
      const made = h('template')
      made.innerHTML = x.html
      // Nothing plays, and nothing else is asked for, because a mouse has come by.
      made.content.querySelectorAll('iframe, video, audio, embed, object').forEach((el) => el.remove())
      const pictures = x.one ? [...made.content.querySelectorAll('img')] : []
      write.classList.toggle('one', !!x.one)
      write.replaceChildren(made.content)
      page.hidden = !x.html
      hint.textContent = x.hint
      tip.classList.toggle('peek-one', !!x.one)
      // Its size decides on which side of the words there is room.
      await Promise.race([Promise.all(pictures.map((p) => p.decode().catch(() => {}))), new Promise((done) => setTimeout(done, 400))])
      if (id !== this.turn) return
      tip.hidden = false
      page.classList.toggle('more', write.offsetHeight > page.offsetHeight + 1)
      const below = at.bottom + 8 + tip.offsetHeight < innerHeight
      tip.style.left = `${Math.max(8, Math.min(at.left, innerWidth - tip.offsetWidth - 12))}px`
      tip.style.top = `${below ? at.bottom + 8 : Math.max(8, at.top - tip.offsetHeight - 8)}px`
    }, REST)
  }
}
const reading = () => document.body.classList.contains('reader')
const GO = () => (reading() ? tr('单击跳到那里', 'Click to go there') : tr('Ctrl + 单击跳到那里', 'Ctrl+Click to go there'))
const titleOf = ({ name, note }: { name: string; note: string }, text: string): Part[] => [name && h('b', null, name), text && (name ? '\u2002' : '') + text, note && h('div', { className: 'link-lost' }, note)].filter((p) => p !== '')

interface Shown { name: string; note: string; html(): Promise<{ text: string; html: string }> }
export interface PeekHost {
  current(): string | null
  theme(): string
  /** What stands there, as a page. */
  render(preview: LinkPreview): Promise<string>
  /** The figure that is spoken of at a point of the window. */
  figureAt(x: number, y: number): Shown & { range: Range; go(): void } | null
  /** What a link within this document leads to; a heading has only its name. */
  within(address: string, words: string): Shown
}

export function linkPeek(content: HTMLElement, host: PeekHost): void {
  const peek = new Peek(() => host.theme())
  let href: string | null = null
  let figure: ReturnType<PeekHost['figureAt']> = null
  let rest = 0
  const light = (range: Range | null) => { if (range) CSS.highlights.set('spoken', new Highlight(range)); else CSS.highlights.delete('spoken') }
  const leave = () => {
    clearTimeout(rest)
    if (!figure) return
    figure = null
    light(null)
    content.style.cursor = ''
    peek.hide()
  }
  const hide = () => { leave(); href = null; peek.hide() }

  content.addEventListener('mouseover', (e) => {
    const link = (e.target as Element).closest<HTMLElement>('[data-href]')
    const address = link?.dataset.href
    // One with bold words in it consists of several elements.
    if (address && address === href) return
    if (href !== null) { href = null; peek.hide() }
    // The number of a formula shows it by itself, see `footnoteTips`.
    const here = address?.[0] === '#' && address.length > 1 && !link!.matches('.md-ref')
    if (!address || e.buttons || !here && !leadsToDoc(address)) return
    href = address
    if (here) {
      const to = host.within(address.slice(1), link!.textContent)
      peek.soon(async () => {
        const { text, html } = await to.html()
        return { title: titleOf(to, text), html, one: true, hint: to.name && GO(), at: () => (link!.isConnected ? link!.getClientRects()[0] : undefined) }
      })
      return
    }
    peek.soon(async () => {
      const path = host.current()
      const preview = path && await window.cinnabar.linkPreview(path, address)
      if (!preview) return null
      const { there, part, partLost } = preview
      const lost = there === false ? tr('找不到这个文件', 'This file is missing') : partLost ? tr(`那篇里没有“${part}”，这是它的开头`, `It has no “${part}”; this is its beginning`) : ''
      return {
        title: [h('b', null, basename(preview.path).replace(/\.[^.]+$/, '')), ...part && !partLost ? [' › ' + part] : [], ...lost ? [h('div', { className: 'link-lost' }, lost)] : []],
        html: preview.text && await host.render(preview), hint: reading() ? tr('单击打开', 'Click to open') : tr('Ctrl + 单击打开', 'Ctrl+Click to open'),
        at: () => (link!.isConnected ? link!.getClientRects()[0] : undefined)
      }
    })
  })

  // Numbers written by hand are no elements, so they are looked for where the mouse comes to rest.
  const pointer = (ctrl: boolean) => { if (figure) content.style.cursor = ctrl || reading() ? 'pointer' : '' }
  const within = ({ range }: { range: Range }, x: number, y: number) => [...range.getClientRects()].some((r) => x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 2 && y <= r.bottom + 2)
  const look = (x: number, y: number, ctrl: boolean) => {
    if (figure && within(figure, x, y)) { pointer(ctrl); return }
    leave()
    const found = host.figureAt(x, y)
    if (!found) return
    figure = found
    light(found.range)
    pointer(ctrl)
    peek.soon(async () => {
      const { text, html } = await found.html()
      return {
        title: titleOf(found, text), html, one: true, hint: GO(), at: () => found.range.getClientRects()[0]
      }
    })
  }
  content.addEventListener('pointermove', (e) => {
    clearTimeout(rest)
    if (figure && !within(figure, e.clientX, e.clientY)) leave()
    if (figure || e.buttons || !(e.target as Element).closest('#write') || (e.target as Element).closest('[data-href], .md-preview, .cm-editor, input')) return
    const { clientX: x, clientY: y, ctrlKey } = e
    rest = window.setTimeout(() => look(x, y, ctrlKey), 60)
  }, { passive: true })
  /** Whether a click there goes to the figure. */
  const goes = (e: MouseEvent) => {
    if (e.button || e.shiftKey || e.altKey || !(e.ctrlKey || e.metaKey) && !(reading() && getSelection()!.isCollapsed) || !(e.target as Element).closest('#write') || (e.target as Element).closest('[data-href], .md-preview, .cm-editor, input')) return null
    return host.figureAt(e.clientX, e.clientY)
  }
  content.addEventListener('mousedown', (e) => { if (!reading() && goes(e)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)
  content.addEventListener('click', (e) => {
    const to = goes(e)
    if (!to) return
    e.preventDefault()
    e.stopImmediatePropagation()
    hide()
    to.go()
  }, true)

  content.addEventListener('mouseleave', hide)
  content.addEventListener('scroll', hide)
  window.addEventListener('mousedown', hide, true)
  window.addEventListener('blur', hide)
  // Ctrl is what one presses to open it.
  window.addEventListener('keydown', (e) => { if (e.key === 'Control') pointer(true); else if (href !== null || figure) hide() }, true)
  window.addEventListener('keyup', (e) => { if (e.key === 'Control') pointer(false) }, true)
}
