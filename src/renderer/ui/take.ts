/** Takes a diagram, a formula or a table along, as a picture on white: to the clipboard, or into a file. */
import type { Node as PMNode } from 'prosemirror-model'
import { tr } from '../../shared/i18n'
import type { FigureRequest, Settings } from '../../shared/types'
import type { Editor } from '../editor/editor'
import { flatSvg } from '../editor/flat-svg'
import { codeOfDrawing } from '../editor/nodeviews'
import { stem } from '../editor/paths'
import { n, schema } from '../editor/schema'
import { h } from './dom'
import { buildFigure } from './exporter'

export interface Takeable { kind: 'diagram' | 'formula' | 'table'; node: PMNode; pos: number; /** What it is called in the text. */ name: string; /** As wide as the text is. */ width: number }

/** What there is to be taken where somebody points, or null. */
export function takeable(editor: Editor, target: Element): Takeable | null {
  const at = editor.blockShowing(target)
  if (!at) return null
  const { node, pos } = at
  const [name, width] = [editor.nameAt(pos), Math.round(editor.view.dom.clientWidth)]
  if (node.type === n.table) return { kind: 'table', node, pos, name, width }
  const block = target.closest('.md-end-block')
  if (node.type === n.math_block) {
    // A number is for the page on which it stands.
    const tex = node.textContent.replace(/\\(?:label|tag\*?)\s*\{[^{}]*\}/g, '')
    return tex.trim() && !block?.querySelector('.md-math-error') ? { kind: 'formula', node: n.math_block.create(null, schema.text(tex)), pos, name, width } : null
  }
  const drawing = node.type === n.fence ? block?.querySelector('.md-preview svg') : null
  // What is seen, even if somebody has just written something that cannot be drawn.
  const code = drawing && codeOfDrawing(drawing)
  return code ? { kind: 'diagram', node: n.fence.create(node.attrs, schema.text(code)), pos, name, width } : null
}

const KINDS = () => ({ diagram: tr('图', 'diagram'), formula: tr('公式', 'formula'), table: tr('表', 'table') })

/** `theme`: a light one, since the ground is white. */
export async function takeFigure(editor: Editor, settings: Settings, what: Takeable, theme: string, doc: { name: string; path: string | null }, to: FigureRequest['to']): Promise<{ ok: boolean; path?: string; message?: string }> {
  const html = await buildFigure(editor, settings, what.node, theme, what.width)
  const name = what.name || `${stem(doc.name)} ${KINDS()[what.kind]}`
  return window.cinnabar.takeFigure({ html, to, name, sourcePath: doc.path, width: what.width + 64, ...(to === 'file' && what.kind === 'diagram' && { svg: await drawingIn(html) }) })
}

/** The drawing of such a page as a file of its own. */
async function drawingIn(html: string): Promise<string> {
  // Styles count only for what is on a page. Nothing in it can run.
  const frame = h('iframe', { ariaHidden: 'true', tabIndex: -1 })
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.style.cssText = 'position: fixed; left: 0; top: 0; width: 1200px; height: 900px; border: 0; opacity: 0; pointer-events: none; z-index: -1'
  const loaded = new Promise((done) => { frame.onload = done })
  frame.srcdoc = html
  document.body.append(frame)
  try {
    await loaded
    const { contentDocument: page } = frame
    await page!.fonts.ready
    return flatSvg(page!.querySelector<SVGSVGElement>('.md-diagram svg')!)
  } finally { frame.remove() }
}
