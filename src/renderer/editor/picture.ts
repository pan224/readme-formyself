/** Pictures and what is around them on the page: the frame that places them, and their caption. */
import type { Node as PMNode } from 'prosemirror-model'
import { inlineText, parseAttrs, type InlineNode } from './inline'
import { n } from './schema'
import { tr } from '../../shared/i18n'

const SIDES = ['top', 'right', 'bottom', 'left']
/** Properties that place an image in its line. They have to be on the frame around it. */
const PLACE = ['zoom', 'display', 'clear', ...SIDES.map((k) => `margin-${k}`), 'vertical-align']
/** What is around the picture itself but counts for its place, so a share of the width does not include it. */
const EDGE = SIDES.flatMap((k) => [`padding-${k}`, `border-${k}-width`, `border-${k}-style`, `border-${k}-color`])

/** Makes an image in its frame `wrap` stand where it would without one. */
export function placeImage(wrap: HTMLElement, img: HTMLImageElement, attrs: Record<string, string>): void {
  const [outer, own] = [wrap.style, img.style]
  const move = (keys: string[]) => { for (const k of keys) { const v = own.getPropertyValue(k); if (v) { outer.setProperty(k, v); own.removeProperty(k) } } }
  for (const k of ['width', 'height', 'align', 'border', 'hspace', 'vspace']) if (attrs[k]) img.setAttribute(k, attrs[k])
  // The frame is in the line already.
  if (own.display === 'inline') own.display = ''
  move(PLACE)
  // The frame ends where the picture ends then, not at a line of its own below it.
  if (/^(?:baseline|sub|super|calc|[-.\d])/.test(outer.verticalAlign)) own.verticalAlign = 'baseline'
  const side = own.cssFloat || /^(?:left|right)$/i.exec(attrs.align ?? '')?.[0].toLowerCase()
  if (side) { outer.cssFloat = side; own.cssFloat = ''; img.removeAttribute('align') }
  move(['max-width', 'min-width'].filter((k) => own.getPropertyValue(k).includes('%')))
  if (outer.minWidth) own.minWidth = '100%'
  const share = /^\s*([\d.]+)%/.exec(attrs.width ?? '')?.[1]
  const width = own.width || (share ? `${share}%` : '')
  if (width.includes('%')) { move(EDGE); outer.width = width; own.width = '100%' } else if (outer.display === 'block') outer.width = 'fit-content'
}

export interface Caption {
  text: string
  /** Not if the author has written a number. */
  numbered: boolean
}
export const figureWord = (): string => tr('图', 'Figure')
export const captionText = ({ text, numbered }: Caption, number: number): string => (numbered ? `${figureWord()} ${number}　${text}` : text)

/** The name of a file, or what programs call their pictures: that says nothing to a reader. Whoever writes just “截图” means it: programs add a date. */
const NO_WORDS = /^(?!(?:截图|截屏|照片)$)(?:(?:image|img|picture|pic|photo|screenshot|screen shot|pasted image|clipboard|snipaste|untitled|dsc|mmexport|wx|qq|图片|图像|照片|截图|截屏|屏幕截图|屏幕快照|微信图片|微信截图|企业微信截图|无标题|未命名)?[\s\d_().:：年月日时分秒-]*)$|\.(?:png|jpe?g|gif|webp|svg|bmp|avif|tiff?)$/i
export function isName(alt: string, href: string): boolean {
  if (NO_WORDS.test(alt)) return true
  // Inserted pictures are called like their file. If that is a word or a sentence in Chinese, it was meant to be read.
  if (/[\u3400-\u9fff]/.test(alt)) return false
  let file = href.replace(/[?#].*$/, '').replace(/^.*[\\/]/, '').replace(/\.\w+$/, '')
  try { file = decodeURIComponent(file) } catch { /* a plain percent sign */ }
  return file.toLowerCase() === alt.toLowerCase() || file.toLowerCase().endsWith('-' + alt.toLowerCase())
}

const isPicture = (x: InlineNode): boolean => x.type === 'image' || x.type === 'htmltag' && x.value === 'img'

/** Whether a picture is all there is of a text. Comments do not count: they are notes about it, which no reader gets to see. */
export function isAlone(text: string, nodes: InlineNode[], picture: InlineNode): boolean {
  let at = 0
  for (const x of nodes) {
    if (x !== picture && x.type !== 'comment') continue
    if (text.slice(at, x.from).trim()) return false
    at = x.to
  }
  return !text.slice(at).trim()
}

/** The picture that a paragraph consists of. */
export function onlyPicture(node: PMNode, nodes: InlineNode[]): InlineNode | null {
  const x = node.type === n.paragraph ? nodes.find(isPicture) : undefined
  return x && isAlone(node.textContent, nodes, x) ? x : null
}

/** The caption of a paragraph that is a picture and nothing else: its description. */
export function captionOf(node: PMNode, nodes: InlineNode[]): Caption | null {
  const x = onlyPicture(node, nodes)
  if (!x) return null
  const text = node.textContent
  const a = x.type === 'image' ? null : parseAttrs(x.attrs)
  const alt = (a ? a.alt ?? '' : inlineText(text, x.children, x.openEnd, x.closeStart)).replace(/[ \t\r\n]+/g, ' ').trim()
  if (!alt || isName(alt, a ? a.src ?? '' : x.href!)) return null
  return { text: alt, numbered: !/^(?:附?图|图片|fig(?:ure)?\.?)\s*[\d一二三四五六七八九十A-Z]/i.test(alt) }
}
