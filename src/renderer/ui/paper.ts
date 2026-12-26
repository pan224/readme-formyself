/**
 * A piece of paper beside the document, on which something looks as it does there. In a shadow root, because the
 * stylesheets of the themes are written for `#write`, and there may be only one in the page.
 */
import katexCss from 'katex/dist/katex.min.css?raw'
import contentCss from '../styles/content.css?raw'
import { h } from './dom'

export class Paper {
  readonly write = h('div', { id: 'write' })
  /** Stands for the whole page: some rules ask whether its paper is dark. */
  private shell = h('div', null, this.write)
  private theme: HTMLLinkElement | null = null

  /** `css`: what is different from the document. */
  constructor(private host: HTMLElement, private css: string) {}

  /** To be awaited before it is shown. */
  async dress(id: string): Promise<void> {
    const root = this.host.shadowRoot ?? this.host.attachShadow({ mode: 'open' })
    if (!root.contains(this.write)) {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(contentCss + katexCss.replace(/@font-face\{[^}]*\}/g, ''))
      root.adoptedStyleSheets = [sheet]
      root.append(h('style', null, this.css), this.shell)
    }
    this.shell.className = `${document.documentElement.className} ${document.body.classList.contains('dark') ? 'dark' : ''}`
    if (this.theme?.dataset.id === id) return
    this.theme?.remove()
    const link = this.theme = h('link', { rel: 'stylesheet', data: { id }, href: `cinnabar://theme/${encodeURIComponent(id)}.css` })
    const loaded = new Promise((done) => { link.onload = link.onerror = done })
    root.prepend(link)
    await loaded
  }
}
