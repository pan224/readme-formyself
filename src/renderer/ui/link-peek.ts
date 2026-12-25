/** The beginning of what a link in the text leads to, as long as the mouse rests on it. */
import katexCss from 'katex/dist/katex.min.css?raw'
import { tr } from '../../shared/i18n'
import type { LinkPreview } from '../../shared/types'
import { leadsToDoc } from '../editor/doc-links'
import { basename } from '../editor/paths'
import contentCss from '../styles/content.css?raw'
import { h } from './dom'

interface PeekHost {
  current(): string | null
  theme(): string
  /** What stands there, as a page. */
  render(preview: LinkPreview): Promise<string>
}
/** It is a piece of paper from the other document, so the margins of its page are left out. */
const PIECE = '#write { max-width: none !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; font-size: 13.5px; } #write > :first-child { margin-top: 0; }'

export function linkPeek(content: HTMLElement, host: PeekHost): void {
  const title = h('div', { className: 'peek-title' })
  const page = h('div', { className: 'peek-page' })
  const tip = h('div', { className: 'link-peek', hidden: true }, title, page, h('div', { className: 'peek-hint' }, tr('Ctrl + 单击打开', 'Ctrl+Click to open')))
  document.body.append(tip)
  // The theme is written for the element with this name, and there is one already in the page.
  const paper = h('div', { id: 'write' })
  let theme: HTMLLinkElement | null = null
  const dress = async () => {
    const root = page.shadowRoot ?? page.attachShadow({ mode: 'open' })
    if (!root.contains(paper)) {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(contentCss + katexCss.replace(/@font-face\{[^}]*\}/g, ''))
      root.adoptedStyleSheets = [sheet]
      root.append(h('style', null, PIECE), paper)
    }
    const id = host.theme()
    if (theme?.dataset.id === id) return
    theme?.remove()
    theme = h('link', { rel: 'stylesheet', data: { id }, href: `cinnabar://theme/${encodeURIComponent(id)}.css` })
    const link = theme
    const loaded = new Promise((done) => { link.onload = link.onerror = done })
    root.prepend(link)
    await loaded
  }

  let turn = 0
  let timer = 0
  let href: string | null = null
  const hide = () => { turn++; clearTimeout(timer); href = null; tip.hidden = true }
  const show = async (link: HTMLElement, address: string) => {
    const path = host.current()
    if (!path) return
    const id = ++turn
    const preview = await window.cinnabar.linkPreview(path, address)
    if (!preview || id !== turn) return
    const { there, part, partLost } = preview
    const html = preview.text && await host.render(preview)
    if (html) await dress()
    if (id !== turn || !link.isConnected) return
    const lost = there === false ? tr('找不到这个文件', 'This file is missing') : partLost ? tr(`那篇里没有“${part}”，这是它的开头`, `It has no “${part}”; this is its beginning`) : ''
    title.replaceChildren(h('b', null, basename(preview.path).replace(/\.[^.]+$/, '')), ...part && !partLost ? [' › ' + part] : [], ...lost ? [h('div', { className: 'link-lost' }, lost)] : [])
    const made = h('template')
    made.innerHTML = html
    // Nothing plays, and nothing else is asked for, because a mouse has come by.
    made.content.querySelectorAll('iframe, video, audio, embed, object').forEach((x) => x.remove())
    paper.replaceChildren(made.content)
    page.hidden = !html
    tip.hidden = false
    page.classList.toggle('more', paper.offsetHeight > page.offsetHeight)
    const [r] = link.getClientRects()
    const below = r.bottom + 8 + tip.offsetHeight < innerHeight
    tip.style.left = `${Math.max(8, Math.min(r.left, innerWidth - tip.offsetWidth - 12))}px`
    tip.style.top = `${below ? r.bottom + 8 : Math.max(8, r.top - tip.offsetHeight - 8)}px`
  }
  content.addEventListener('mouseover', (e) => {
    const link = (e.target as Element).closest<HTMLElement>('[data-href]')
    const address = link?.dataset.href
    // One with bold words in it consists of several elements.
    if (address && address === href) return
    hide()
    if (!address || e.buttons || !leadsToDoc(address)) return
    href = address
    timer = window.setTimeout(() => void show(link, address), 400)
  })
  content.addEventListener('mouseleave', hide)
  content.addEventListener('scroll', hide)
  window.addEventListener('mousedown', hide, true)
  window.addEventListener('blur', hide)
  // Ctrl is what one presses to open it.
  window.addEventListener('keydown', (e) => { if (href !== null && e.key !== 'Control') hide() }, true)
}
