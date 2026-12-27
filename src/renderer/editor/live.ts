/**
 * Live preview: hides Markdown markers and styles their content, revealing the source of whatever
 * span the caret touches. Only textblocks that changed, or that the selection entered or left, are
 * re-decorated, so typing cost does not grow with document size.
 */
import type { Node as PMNode } from 'prosemirror-model'
import { Mapping, StepMap } from 'prosemirror-transform'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { eachBlock } from './block-decorations'
import { columnStyles } from './columns'
import { fillMath, fillRef } from './equation-numbers'
import { leadsToDoc } from './doc-links'
import { mentionsRef, NO_EQUATIONS, withRefs } from './equations'
import { parseAttrs, parseInline, STYLE_TAGS, type InlineNode, type InlineOptions, type LinkRef } from './inline'
import { later } from './later'
import { liveKey, pickedKey, type LiveState } from './live-key'
import { groundOf, knownGround, printOn, saysHow } from './paper'
import { perBlock } from './per-block'
import { captionOf, figureWord, isAlone, placeImage, type Caption } from './picture'
import { hasInline, isSourceBlock, n } from './schema'
import { linkDefs } from './parse'
import { isReadOnly } from './read-only'
import { remarkOf, remarkRing } from './remarks'
import { renderMath, safeStyle } from './render'
import { styleAttrs } from './html'
import { tr as t } from '../../shared/i18n'

export interface LiveContext {
  inline(): Omit<InlineOptions, 'refs' | 'notes'>
  src(src: string): string
  /** The address by which the element of a picture is known, see `Editor.shownAs`. */
  shownAs?(url: string): string
  /** What is done with pictures beyond showing them. */
  pictures(): { onPaper: boolean; captions: boolean }
  /** Of a comment only a ring is left in the text, see margin.ts. */
  remarks(): boolean
  /** The document is only being read, see `Editor.reader`. */
  reader: boolean
}

const cache = new WeakMap<PMNode, { nodes: InlineNode[]; key: string }>()

/**
 * Following a change costs time for every block of the document, so with many of them, as after formatting all
 * of the text, decorating everything anew is much quicker. The parse trees of what stayed the same are kept.
 */
const MANY = 60

export function inlineOptions(state: EditorState, ctx: LiveContext): InlineOptions {
  const live = liveKey.getState(state)
  return { ...ctx.inline(), refs: live?.refs ?? new Map(), notes: live?.notes ?? new Set() }
}

/** Parse tree of one textblock, cached on the (immutable) node. `refsKey` stands for the references and notes in `opts`: a tree filed under another key would be shown long after its note is gone. */
function inlineTree(node: PMNode, opts: InlineOptions, refsKey: string): InlineNode[] {
  const hit = cache.get(node)
  const flags = `${+opts.math}${+opts.sub}${+opts.sup}${+opts.highlight}`
  // Without a bracket no reference can be meant, whatever is defined.
  const plain = flags + '-'
  if (hit && (hit.key === plain || hit.key === flags + refsKey)) return hit.nodes
  const text = node.textContent
  const key = text.includes('[') ? flags + refsKey : plain
  const nodes = parseInline(text, opts)
  cache.set(node, { nodes, key })
  return nodes
}

export function treeAt(state: EditorState, node: PMNode, ctx: LiveContext): InlineNode[] {
  return inlineTree(node, inlineOptions(state, ctx), liveKey.getState(state)?.refsKey ?? '')
}

interface Defs { refs: ReturnType<typeof linkDefs>; notes: string[]; key: string }
const NONE: Defs = { refs: [], notes: [], key: '' }
const defs = new WeakMap<PMNode, Defs>()
/** The definitions of links and notes in a top-level block, also in its quotes and lists. */
function defsIn(block: PMNode): Defs {
  if (block.isTextblock && block.type !== n.link_def) return NONE
  const known = defs.get(block)
  if (known) return known
  const all: Defs = { refs: [], notes: [], key: '' }
  const look = (c: PMNode) => {
    if (c.type === n.link_def) { all.refs.push(...linkDefs(c.textContent)); all.key += c.textContent + '\n' }
    if (c.type === n.footnote_def) { all.notes.push(c.attrs.label); all.key += `^${c.attrs.label}\n` }
    return !c.isTextblock
  }
  if (look(block)) block.descendants(look)
  const found = all.key ? all : NONE
  defs.set(block, found)
  return found
}

export function collectRefs(doc: PMNode): { refs: Map<string, LinkRef>; notes: Set<string>; key: string } {
  const refs = new Map<string, LinkRef>()
  const notes = new Set<string>()
  let key = ''
  doc.forEach((block) => {
    const found = defsIn(block)
    if (found === NONE) return
    key += found.key
    for (const [label, ref] of found.refs) if (!refs.has(label)) refs.set(label, ref)
    for (const label of found.notes) notes.add(label)
  })
  return { refs, notes, key }
}

/** An SVG file that says nothing about its size is as wide as the text. Within a frame that waits for its width it would be nothing. */
function fillIfEmpty(wrap: HTMLElement): void {
  const line = wrap.parentElement
  if (!line) return
  // It is told when there is something to measure, which may be much later.
  const look = new ResizeObserver(() => {
    if (!line.offsetWidth) return
    look.disconnect()
    if (!wrap.offsetWidth) wrap.style.width = '100%'
  })
  look.observe(line)
}

/** Prints a picture on the paper if its ground is light. It is not seen before that is known, at night it would flash. */
function print(wrap: HTMLElement, img: HTMLImageElement, url: string): void {
  const known = knownGround(url)
  if (known !== undefined) { printOn(wrap, known); return }
  wrap.classList.add('md-image-wait')
  const show = () => wrap.classList.remove('md-image-wait')
  img.addEventListener('load', () => setTimeout(show, 500))
  img.addEventListener('error', show)
  later(wrap, () => void groundOf(url).then((g) => { printOn(wrap, g); show() }))
}

/** Pictures that have arrived. Only the event tells: one that failed is complete as well, and a drawing may have no size of its own. */
const arrived = new WeakSet<HTMLImageElement>()
export const hasArrived = (img: HTMLImageElement): boolean => arrived.has(img)

function imageWidget(href: string, alt: string, title: string, attrs: Record<string, string>, alone: boolean, caption: Caption | null, ctx: LiveContext) {
  return (view: EditorView, getPos: () => number | undefined): HTMLElement => {
    const wrap = document.createElement('span')
    wrap.className = alone ? 'md-image md-image-alone' : 'md-image'
    wrap.contentEditable = 'false'
    wrap.dataset.src = href
    const img = document.createElement('img')
    if (title) img.title = title
    img.alt = alt
    img.draggable = false
    if (attrs.style) img.style.cssText = safeStyle(attrs.style)
    placeImage(wrap, img, attrs)
    img.onerror = () => { arrived.delete(img); wrap.classList.add('md-img-error'); wrap.dataset.error = href ? t('图片无法加载：', 'Image not found: ') + href : t('点击输入图片地址', 'Click to enter an image address') }
    img.onload = () => {
      arrived.add(img)
      wrap.classList.remove('md-img-error')
      if (/\.svg\b|^data:image\/svg/i.test(href)) fillIfEmpty(wrap)
    }
    if (caption) {
      wrap.dataset.caption = caption.text
      if (caption.numbered) wrap.dataset.word = figureWord()
    }
    if (href) {
      const url = ctx.src(href)
      if (ctx.pictures().onPaper && !saysHow(attrs.style)) print(wrap, img, url)
      img.src = url
    } else img.onerror(new Event('error'))
    wrap.append(img)
    wrap.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      const pos = getPos()
      // While reading, a click shows it by itself, and the caret stays where the author was writing.
      if (pos === undefined || ctx.reader) return
      // One without an address asks for it: the caret goes to where it belongs.
      const asks = !href && view.state.doc.textBetween(pos - 1, pos) === ')'
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, asks ? pos - 1 : pos)).setMeta(pickedKey, !!href && view.editable))
      // Only now: with the caret in a code block, the page would give the focus back to that.
      view.focus()
      // The source appears above the image, which may be taller than the window.
      let source = wrap.previousElementSibling
      while (source && !source.matches('.md-image-src')) source = source.previousElementSibling
      source?.scrollIntoView({ block: 'nearest' })
    })
    return wrap
  }
}

/** Preview under a formula being edited, moved left where it would leave the window. */
function mathPopup(html: string) {
  const make = widget('md-math-popup', html, false)
  return (view: EditorView, getPos: () => number | undefined): HTMLElement => {
    const el = make(view, getPos)
    requestAnimationFrame(() => {
      const over = el.getBoundingClientRect().right - (view.dom.parentElement!.getBoundingClientRect().right - 12)
      if (over > 0) el.style.marginLeft = `calc(-2em - ${over}px)`
    })
    return el
  }
}

function inlineMath(tex: string, display: boolean) {
  const make = widget('md-inline-math', '', true)
  return (view: EditorView, getPos: () => number | undefined): HTMLElement => {
    const el = make(view, getPos)
    // For screen readers, which find nothing to read in the formula itself.
    el.role = 'math'
    el.ariaLabel = tex
    later(el, () => { if (mentionsRef(tex) || tex.includes('\\label')) fillMath(el, view, tex, display); else el.innerHTML = renderMath(tex, display, true) })
    return el
  }
}

/** The number of a formula, in the place of its label. */
function remarkWidget(note: string) {
  return (view: EditorView, getPos: () => number | undefined): HTMLElement => {
    const el = remarkRing(note)
    el.addEventListener('mousedown', (e) => {
      const pos = getPos()
      if (e.button !== 0 || pos === undefined) return
      e.preventDefault()
      view.focus()
      // Behind its last word.
      const { doc } = view.state
      const end = /\s*-->$/.exec(doc.textBetween(Math.max(doc.resolve(pos).start(), pos - 20), pos))?.[0].length ?? 3
      view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, pos - end)))
    })
    return el
  }
}

function refWidget(label: string, brackets: boolean, source: string) {
  return (view: EditorView, getPos: () => number | undefined): HTMLElement => {
    const el = document.createElement('span')
    el.contentEditable = 'false'
    fillRef(el, view, label, brackets, source)
    el.addEventListener('mousedown', (e) => {
      const pos = getPos()
      if (e.button !== 0 || e.ctrlKey || e.metaKey || pos === undefined) return
      e.preventDefault()
      view.focus()
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)))
    })
    return el
  }
}

function widget(cls: string, html: string, text: boolean) {
  return (view: EditorView, getPos: () => number | undefined): HTMLElement => {
    const el = document.createElement('span')
    el.className = cls
    el.contentEditable = 'false'
    if (text) el.textContent = html
    else el.innerHTML = html
    el.addEventListener('mousedown', (e) => {
      const pos = getPos()
      if (e.button !== 0 || pos === undefined) return
      e.preventDefault()
      view.focus()
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)))
    })
    return el
  }
}

type Sel = { from: number; to: number } | null

/** Decorations for one textblock. `start` is the document position of its first character. */
function decorate(node: PMNode, start: number, sel: Sel, nodes: InlineNode[], ctx: LiveContext): Decoration[] {
  const out: Decoration[] = []
  const text = node.textContent
  const inline = (from: number, to: number, attrs: Record<string, string>) => {
    if (to > from) out.push(Decoration.inline(start + from, start + to, attrs))
  }
  const wid = (at: number, key: string, dom: (v: EditorView, p: () => number | undefined) => HTMLElement) =>
    out.push(Decoration.widget(start + at, dom, { side: -1, key, ignoreSelection: true, marks: [] }))

  /** An image that is alone has its source above it, so that it stays where it is when it is clicked. */
  const { onPaper, captions } = ctx.pictures()
  const caption = captions ? captionOf(node, nodes) : null
  /** What else a picture is drawn by. */
  const more = `${onPaper}:${caption ? `${caption.numbered}:${caption.text}` : ''}`
  const alone = (x: InlineNode) => isAlone(text, nodes, x)
  const source = (x: InlineNode) => (alone(x) ? 'md-meta md-image-src md-image-line' : 'md-meta md-image-src')
  /** A picture whose file was only moved or renamed keeps its key, and with it the element that shows it. */
  const shown = (href: string) => { const url = ctx.src(href); return ctx.shownAs?.(url) ?? url }
  /** Behind the caret at the end of its source. The caret would otherwise stand beside the picture, where nobody sees it. */
  const picture = (at: number, key: string, dom: (v: EditorView, p: () => number | undefined) => HTMLElement) =>
    out.push(Decoration.widget(start + at, dom, { side: 1, key, ignoreSelection: true, marks: [] }))
  const visit = (list: InlineNode[], insideLink: boolean) => {
    for (const x of list) {
      const open = !!sel && sel.from <= x.to && sel.to >= x.from
      const marker = open ? 'md-meta' : 'md-hide'
      const markers = () => { inline(x.from, x.openEnd, { class: marker }); inline(x.closeStart, x.to, { class: marker }) }
      const body = (nodeName: string, attrs: Record<string, string> = {}) => inline(x.openEnd, x.closeStart, { nodeName, ...attrs })
      switch (x.type) {
        case 'strong': case 'em': case 'del': case 'mark': case 'sub': case 'sup':
          markers(); body(x.type); visit(x.children, insideLink)
          break
        case 'code':
          markers(); body('code', { spellcheck: 'false' })
          break
        case 'math': {
          const tex = text.slice(x.openEnd, x.closeStart)
          if (open) {
            markers(); body('span', { class: 'md-math-src', spellcheck: 'false' })
            out.push(Decoration.widget(start + x.from, mathPopup(renderMath(withRefs(tex, NO_EQUATIONS.labels), !!x.display, true)), { side: 1, key: `mp:${tex}`, ignoreSelection: true, marks: [] }))
          } else {
            inline(x.from, x.to, { class: 'md-hide' })
            wid(x.to, `m:${x.display}:${tex}`, inlineMath(tex, !!x.display))
          }
          break
        }
        case 'link':
          if (x.closeStart === x.openEnd) { inline(x.from, x.to, { class: 'md-meta' }); break }
          markers()
          // For a document or a place in this one `link-peek.ts` shows more.
          body('a', { class: 'md-link', 'data-href': x.href!, title: x.href![0] === '#' || leadsToDoc(x.href!) ? x.title ?? '' : (x.title || x.href!) + '\n' + t('Ctrl + 单击打开链接', 'Ctrl+Click to open') })
          visit(x.children, true)
          break
        case 'image': {
          const alt = text.slice(x.openEnd, x.closeStart)
          inline(x.from, x.to, { class: open ? source(x) : 'md-hide', spellcheck: 'false' })
          picture(x.to, `i:${shown(x.href!)}:${alt}:${x.title}:${more}`, imageWidget(x.href!, alt, x.title!, {}, false, caption, ctx))
          break
        }
        case 'autolink': case 'url':
          markers()
          if (!insideLink) body('a', { class: 'md-link', 'data-href': x.href!, spellcheck: 'false', title: t('Ctrl + 单击打开链接', 'Ctrl+Click to open') })
          break
        case 'footnote':
          markers(); body('sup', { class: 'md-footnote', 'data-ref': x.value! })
          break
        case 'ref': {
          const written = text.slice(x.from, x.to)
          inline(x.from, x.to, { class: open ? 'md-meta' : 'md-hide', spellcheck: 'false' })
          if (!open) wid(x.to, `r:${written}`, refWidget(x.value!, !!x.display, written))
          break
        }
        case 'emoji': case 'entity':
          inline(x.from, x.to, { class: open ? 'md-meta' : 'md-hide' })
          if (!open) wid(x.to, `e:${x.value}`, widget('md-emoji', x.value!, true))
          break
        case 'escape':
          inline(x.from, x.openEnd, { class: marker })
          break
        case 'comment':
{
          const note = ctx.remarks() ? remarkOf(text.slice(x.from, x.to)) : null
          if (note === null) { inline(x.from, x.to, { class: 'md-comment', spellcheck: 'false' }); break }
          inline(x.from, x.to, open ? { class: 'md-remark-src', 'data-note': note, spellcheck: 'false' } : { class: 'md-hide' })
          if (!open) wid(x.to, `z:${note}`, remarkWidget(note))
          break
        }
        case 'break':
          inline(x.from, x.to, { class: 'md-meta md-softbreak' })
          break
        case 'html':
          if (STYLE_TAGS.has(x.value!)) {
            const attrs = styleAttrs(x.value!, x.attrs)
            const href = attrs.href
            delete attrs.href
            markers(); body(x.value!, { ...attrs, ...(href ? { class: 'md-link', 'data-href': href } : {}) })
          } else {
            inline(x.from, x.openEnd, { class: 'md-meta md-html-tag' }); inline(x.closeStart, x.to, { class: 'md-meta md-html-tag' })
          }
          visit(x.children, insideLink || x.value === 'a')
          break
        case 'htmltag': {
          const a = parseAttrs(x.attrs)
          if (x.value === 'br' && !open) {
            inline(x.from, x.to, { class: 'md-hide' })
            wid(x.to, 'br', () => { const s = document.createElement('span'); s.contentEditable = 'false'; s.append(document.createElement('br')); return s })
          } else if (x.value === 'img') {
            inline(x.from, x.to, { class: open ? source(x) : 'md-hide', spellcheck: 'false' })
            picture(x.to, `h:${shown(a.src ?? '')}:${alone(x)}:${JSON.stringify(Object.entries(a).filter(([k]) => k !== 'src'))}:${more}`, imageWidget(a.src ?? '', a.alt ?? '', a.title ?? '', a, alone(x), caption, ctx))
          } else inline(x.from, x.to, { class: 'md-meta md-html-tag' })
        }
      }
    }
  }
  visit(nodes, false)
  return out
}

/** The textblock holding the whole selection, if it has inline Markdown. */
function activeBlock(state: EditorState, ctx: LiveContext): number {
  const { $from, $to } = state.selection
  // Where nothing can be edited, the signs stay hidden.
  return !ctx.reader && !isReadOnly(state) && state.selection instanceof TextSelection && $from.sameParent($to) && hasInline($from.parent) ? $from.before() : -1
}

/** Takes the selection away as typing a letter does; the letter is taken back. */
function makeRoom(view: EditorView): void {
  const { tr } = view.state
  tr.insertText('x')
  const at = tr.selection.from
  if (tr.selection.empty && tr.doc.textBetween(at - 1, at) === 'x') view.dispatch(tr.delete(at - 1, at))
}

export function livePreview(ctx: LiveContext): Plugin<LiveState> {
  /** While composing or dragging a selection, decorations only move; reshaping the DOM would break either. */
  let frozen = false
  /** Text that was moved with the mouse was not decorated meanwhile. */
  let skipped = false

  const forBlock = (node: PMNode, pos: number, state: EditorState, active: number, { refs, notes, refsKey }: Pick<LiveState, 'refs' | 'notes' | 'refsKey'>) => {
    const sel = pos === active ? { from: state.selection.from - pos - 1, to: state.selection.to - pos - 1 } : null
    return decorate(node, pos + 1, sel, inlineTree(node, { ...ctx.inline(), refs, notes }, refsKey), ctx)
  }

  /** Decorations of the top-level blocks the caret is not in, as `full` made them. */
  let made = new WeakMap<PMNode, { set: DecorationSet; refsKey: string }>()

  /** `anew`: paths or settings have changed too, which the blocks do not show. */
  const full = (state: EditorState, prev?: LiveState, anew = false): LiveState => {
    if (anew) made = new WeakMap()
    const found = collectRefs(state.doc)
    const { key } = found
    // What was worked out with them is remembered together with them.
    const { refs, notes } = prev?.refsKey === key ? prev : found
    const active = activeBlock(state, ctx)
    const deco = eachBlock(state.doc, (block, offset) => {
      const inside = active >= offset && active < offset + block.nodeSize
      const hit = inside ? undefined : made.get(block)
      if (hit?.refsKey === key) return hit.set
      const all: Decoration[] = []
      const add = (node: PMNode, pos: number) => {
        // Counted from the inside of the top-level block.
        const start = pos - offset
        const sel = pos === active ? { from: state.selection.from - pos - 1, to: state.selection.to - pos - 1 } : null
        all.push(...decorate(node, start, sel, inlineTree(node, { ...ctx.inline(), refs, notes }, key), ctx))
      }
      if (hasInline(block)) add(block, offset)
      else block.descendants((node, pos) => { if (hasInline(node)) add(node, offset + 1 + pos); return !node.isTextblock })
      const set = DecorationSet.create(block, all)
      if (!inside) made.set(block, { set, refsKey: key })
      return set
    })
    return { deco, refs, notes, refsKey: key, active }
  }

  const apply = (tr: Transaction, prev: LiveState, _old: EditorState, state: EditorState): LiveState => {
    const meta = tr.getMeta(liveKey) as 'all' | 'block' | undefined
    if (meta === 'all') return full(state, prev, true)
    if (tr.steps.length > MANY && !frozen) return full(state, prev)
    if (!tr.docChanged && !tr.selectionSet && !meta) return prev

    let { deco } = prev
    const { refs, notes, refsKey } = prev
    if (tr.docChanged) {
      const next = collectRefs(state.doc)
      if (next.key !== refsKey) return full(state, prev)
      deco = deco.map(tr.mapping, tr.doc)
    }
    const oldActive = prev.active < 0 ? -1 : tr.mapping.map(prev.active)
    if (frozen && !meta) {
      skipped ||= tr.docChanged
      return { deco, refs, notes, refsKey, active: oldActive }
    }

    const dirty = new Set<number>()
    tr.mapping.maps.forEach((map, i) => {
      const rest = tr.mapping.slice(i + 1)
      map.forEach((_a, _b, from, to) => {
        const a = Math.max(0, rest.map(from, -1) - 1)
        const b = Math.min(state.doc.content.size, rest.map(to, 1) + 1)
        state.doc.nodesBetween(a, b, (node, pos) => { if (hasInline(node)) dirty.add(pos); return !node.isTextblock })
      })
    })
    if (dirty.size > MANY) return full(state, prev)
    const active = activeBlock(state, ctx)
    if (oldActive >= 0) dirty.add(oldActive)
    if (active >= 0) dirty.add(active)

    const add: Decoration[] = []
    for (const pos of dirty) {
      const node = pos < state.doc.content.size ? state.doc.nodeAt(pos) : null
      if (!node || !hasInline(node)) continue
      // Mapping through taking the text out and putting it back drops its decorations in linear time; `remove` is
      // quadratic. In one step, a decoration of the whole text, such as that of an image alone in a paragraph, would stay.
      const { size } = node.content
      if (size) deco = deco.map(new Mapping([new StepMap([pos + 1, size, 0]), new StepMap([pos + 1, 0, size])]), state.doc)
      // What stands behind the caret at the very end goes through that, and into the next paragraph when Enter is pressed.
      const left = deco.find(pos + 1, pos + 1 + size)
      if (left.length) deco = deco.remove(left)
      add.push(...forBlock(node, pos, state, active, prev))
    }
    return { deco: deco.add(state.doc, add), refs, notes, refsKey, active }
  }

  return new Plugin<LiveState>({
    key: liveKey,
    state: { init: (_c, state) => full(state), apply },
    props: {
      decorations: (state) => liveKey.getState(state)!.deco,
      handleDOMEvents: {
        // The best moment for a selection to go is before the browser begins: by then it has noted, as a number of letters
        // from the top, where the word belongs, and that changes with cells, whole blocks and signs that appear. This is
        // the key by which an input method announces itself.
        keydown: (view, e) => {
          if (e.keyCode === 229 && /^Key[A-Z]$/.test(e.code) && !e.ctrlKey && !e.altKey && !e.metaKey && !view.state.selection.empty && !view.composing) makeRoom(view)
          return false
        },
        compositionstart: (view) => {
          frozen = true
          // Without such a key, as from a window for handwriting. The browser cannot replace more than plain text, and beside
          // hidden signs not even that.
          if (!view.state.selection.empty) makeRoom(view)
          return false
        },
        compositionend: (view) => {
          setTimeout(() => { frozen = false; if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(liveKey, 'block')) }, 30)
          return false
        },
        mousedown: (view, e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest('[contenteditable=false]')) return false
          frozen = true
          skipped = false
          const release = () => {
            window.removeEventListener('mouseup', release, true)
            window.removeEventListener('dragend', release, true)
            window.removeEventListener('drop', release, true)
            window.removeEventListener('blur', release)
            // Let ProseMirror read the final selection first.
            setTimeout(() => { frozen = false; if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(liveKey, skipped ? 'all' : 'block')); skipped = false }, 0)
          }
          window.addEventListener('mouseup', release, true)
          window.addEventListener('dragend', release, true)
          window.addEventListener('drop', release, true)
          window.addEventListener('blur', release)
          return false
        }
      }
    }
  })
}

/** Marks the focused textblock and its top-level ancestor, for heading hints, focus mode and node views. */
export const focusMarks = (ctx: LiveContext): Plugin => new Plugin({
  props: {
    decorations(state) {
      if (ctx.reader) return null
      const { $anchor, $head, from, to } = state.selection
      const out: Decoration[] = []
      // Blocks shown by an editor of their own do not take part in the browser's selection reliably.
      if (!$anchor.sameParent($head)) state.doc.nodesBetween(from, to, (x, pos) => { if (isSourceBlock(x)) out.push(Decoration.node(pos, pos + x.nodeSize, { class: 'md-selected' })); return !x.isTextblock })
      const node = state.selection as unknown as { node?: PMNode }
      if (node.node) out.push(Decoration.node(state.selection.from, state.selection.to, { class: 'md-focus' }, { focus: true }))
      else if ($head.depth > 0 && !(isSourceBlock($head.parent) && !$anchor.sameParent($head))) {
        out.push(Decoration.node($head.before(), $head.after(), { class: pickedKey.getState(state) ? 'md-focus md-picked' : 'md-focus' }, { focus: true }))
        if ($head.depth > 1) out.push(Decoration.node($head.before(1), $head.after(1), { class: 'md-focus-container' }))
      }
      const doc = state.doc
      if (doc.childCount === 1 && doc.child(0).type === n.paragraph && !doc.child(0).content.size) {
        out.push(Decoration.node(0, doc.child(0).nodeSize, { class: 'md-empty-doc' }))
      }
      return DecorationSet.create(doc, out)
    }
  }
})

/** Where in a block the paragraphs are whose picture has a number, counted from its start. */
const numberedIn = perBlock((block, opts) => {
  const out: number[] = []
  const look = (node: PMNode, at: number) => {
    if (node.type === n.paragraph && /!\[|<img/i.test(node.textContent) && captionOf(node, parseInline(node.textContent, opts))?.numbered) out.push(at)
  }
  look(block, 0)
  if (!block.isTextblock) block.descendants((node, pos) => { look(node, pos + 1); return !node.isTextblock && node.type !== n.table })
  return out
})
const figuresKey = new PluginKey<{ deco: DecorationSet; at: number[] }>('figure-numbers')
/** Where the pictures with a number are, in the order in which they are counted. */
export const figuresAt = (state: EditorState): readonly number[] => figuresKey.getState(state)?.at ?? NO_FIGURES
const NO_FIGURES: readonly number[] = []
/** Numbers the pictures. A number stands on the paragraph, so that the picture itself need not be made anew when it changes. */
export function figureNumbers(ctx: LiveContext): Plugin<{ deco: DecorationSet; at: number[] }> {
  const find = (state: EditorState): number[] => {
    const at: number[] = []
    if (!ctx.pictures().captions) return at
    const opts = inlineOptions(state, ctx)
    state.doc.forEach((block, offset) => { for (const x of numberedIn(block, opts)) at.push(offset + x) })
    return at
  }
  const full = (state: EditorState, at = find(state)) => ({
    at, deco: DecorationSet.create(state.doc, at.map((pos, i) => Decoration.node(pos, pos + state.doc.nodeAt(pos)!.nodeSize, { style: `--figure: ${i + 1}` })))
  })
  return new Plugin({
    key: figuresKey,
    state: {
      init: (_c, state) => full(state),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(liveKey) as 'all' | 'block' | undefined
        if (!tr.docChanged && !meta) return prev
        const at = find(state)
        const moved = prev.at.map((x) => tr.mapping.map(x))
        // Mostly the same pictures as before, a little further down. And an input method is not disturbed.
        const same = at.length === moved.length && at.every((x, i) => x === moved[i]) || tr.getMeta('composition') !== undefined && !meta
        if (meta === 'all' || tr.steps.length > MANY || !same) return full(state, at)
        return !tr.docChanged || !moved.length ? prev : { deco: prev.deco.map(tr.mapping, tr.doc), at: moved }
      }
    },
    props: { decorations: (state) => figuresKey.getState(state)!.deco }
  })
}

const columnsKey = new PluginKey<DecorationSet>('table-columns')

/** Keeps the column widths of tables in step with their text. Belongs after the live preview, whose parse trees it uses. */
/** In longer tables, which are data rather than something to read, the numbers are not aligned at the point: it takes a decoration for each. */
const ROWS = 400

export function tableColumns(ctx: LiveContext, more?: (cell: PMNode) => string): Plugin<DecorationSet> {
  const forTable = (table: PMNode, pos: number, state: EditorState): Decoration[] => {
    const { row, columns, tails } = columnStyles(table, (cell) => treeAt(state, cell, ctx), more)
    const add = (from: number, node: PMNode, name: string, value: string) => out.push(Decoration.node(from, from + node.nodeSize, { [name]: value }, { is: value }))
    const out: Decoration[] = []
    add(pos + 1, table.child(0), 'style', row)
    table.child(0).forEach((cell, at, i) => add(pos + 2 + at, cell, 'style', columns[i]))
    if (table.childCount <= ROWS && tails.some((x) => x.length)) {
      table.forEach((r, at, i) => { if (i) r.forEach((cell, x, k) => { const tail = tails[k]?.[i - 1]; if (tail !== undefined) add(pos + 3 + at + x, cell.child(0), 'data-tail', tail) }) })
    }
    return out
  }
  const full = (state: EditorState) => {
    const all: Decoration[] = []
    state.doc.descendants((node, pos) => {
      if (node.type === n.table) { all.push(...forTable(node, pos, state)); return false }
      return !node.isTextblock
    })
    return DecorationSet.create(state.doc, all)
  }
  return new Plugin<DecorationSet>({
    key: columnsKey,
    state: {
      init: (_c, state) => full(state),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(liveKey) as 'all' | 'block' | undefined
        if (meta === 'all' || tr.steps.length > MANY && tr.getMeta('composition') === undefined) return full(state)
        if (!tr.docChanged && !meta) return prev
        let deco = tr.docChanged ? prev.map(tr.mapping, tr.doc) : prev
        // While an input method is composing the page is left alone; the live preview says when it is done.
        if (tr.getMeta('composition') !== undefined && !meta) return deco
        const tables = new Map<number, PMNode>()
        const look = (from: number, to: number) => state.doc.nodesBetween(Math.max(0, from), Math.min(state.doc.content.size, to), (node, pos) => {
          if (node.type === n.table) { tables.set(pos, node); return false }
          return !node.isTextblock
        })
        tr.mapping.maps.forEach((map, i) => {
          const rest = tr.mapping.slice(i + 1)
          map.forEach((_a, _b, from, to) => look(rest.map(from, -1) - 1, rest.map(to, 1) + 1))
        })
        if (meta) look(state.selection.from, state.selection.to)
        for (const [pos, table] of tables) {
          // Only what differs: a table can have thousands of cells.
          const name = (d: Decoration) => `${d.from} ${d.to} ${d.spec.is}`
          const want = new Map(forTable(table, pos, state).map((d) => [name(d), d]))
          const gone = deco.find(pos, pos + table.nodeSize).filter((d) => d.from >= pos && d.to <= pos + table.nodeSize && !want.delete(name(d)))
          if (gone.length) deco = deco.remove(gone)
          if (want.size) deco = deco.add(state.doc, [...want.values()])
        }
        return deco
      }
    },
    props: { decorations: (state) => columnsKey.getState(state) }
  })
}
