/** The numbers of the figures as the state of a plugin, and on the page: beside pictures, whose number is counted, and as the looks of the lines below diagrams, which have theirs in the text. */
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { figuresOf, NO_FIGURES, type Figures, type Held } from './figures'
import { inlineOptions, MANY, type LiveContext } from './live'
import { liveKey } from './live-key'
import { n } from './schema'

interface Numbering {
  figures: Figures
  /** Whether the numbers beside pictures are to be seen. */
  shown: boolean
  held: Held | null
  deco: DecorationSet
}
const key = new PluginKey<Numbering>('figure-numbers')
export const figuresIn = (state: EditorState): Figures => key.getState(state)?.figures ?? NO_FIGURES
/** Whether another number is being written into a caption, so that nothing should follow yet. */
export const isWaiting = (state: EditorState): boolean => figuresIn(state).waiting
export const numbersShown = (state: EditorState): boolean => !!key.getState(state)?.shown

/** The paragraph with the caret. */
const caretIn = ({ selection: { $head } }: EditorState): number | null => ($head.parent.type === n.paragraph ? $head.before() : null)

export function figureNumbers(ctx: LiveContext): Plugin<Numbering> {
  const draw = (state: EditorState, { list }: Figures, shown: boolean): DecorationSet => DecorationSet.create(state.doc, list.flatMap(({ pos, number, line }) => {
    const at = line?.pos ?? pos
    const looks = line ? { class: 'md-figcaption' } : shown ? { style: `--figure: ${number}` } : null
    return looks ? [Decoration.node(at, at + state.doc.nodeAt(at)!.nodeSize, looks)] : []
  }))
  const fresh = (state: EditorState): Numbering => {
    const figures = figuresOf(state.doc, inlineOptions(state, ctx))
    const { captions: shown } = ctx.pictures()
    return { figures, shown, held: arrive(state, figures), deco: draw(state, figures, shown) }
  }
  const arrive = (state: EditorState, { list }: Figures): Held | null => {
    const pos = caretIn(state)
    return pos === null ? null : { pos, figure: list.find((x) => x.line?.pos === pos)?.pos ?? null }
  }
  const moved = (tr: Transaction, held: Held): Held => {
    const figure = held.figure === null ? null : tr.mapping.mapResult(held.figure, 1)
    return { pos: tr.mapping.map(held.pos, 1), figure: !figure || figure.deletedAfter ? null : figure.pos }
  }
  return new Plugin({
    key,
    state: {
      init: (_c, state) => fresh(state),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(liveKey) as 'all' | 'block' | undefined
        const pos = caretIn(state)
        if (!tr.docChanged && !meta && prev.held?.pos === (pos ?? undefined)) return prev
        // An input method is not disturbed.
        if (tr.getMeta('composition') !== undefined && !meta) {
          const at = (x: number) => tr.mapping.map(x, 1)
          const list = prev.figures.list.map((x) => ({ ...x, pos: at(x.pos), ...(x.line && { line: { ...x.line, pos: at(x.line.pos), from: at(x.line.from), to: tr.mapping.map(x.line.to, -1) } }) }))
          return { ...prev, held: prev.held && moved(tr, prev.held), figures: { ...prev.figures, list }, deco: prev.deco.map(tr.mapping, tr.doc) }
        }
        const stays = prev.held && !tr.getMeta('history$') ? moved(tr, prev.held) : null
        const held = stays && stays.pos === pos ? stays : null
        // The caret went from one text to another, and in neither is there anything about figures.
        if (!tr.docChanged && !meta && !prev.figures.waiting) return { ...prev, held: arrive(state, prev.figures) }
        const [first] = prev.figures.list
        const was = first?.line ? tr.mapping.mapResult(first.pos, 1) : null
        const figures = figuresOf(state.doc, inlineOptions(state, ctx), held, prev.figures.list.length ? { base: prev.figures.base, first: was && !was.deletedAfter ? was.pos : null } : null)
        // Drawn anew at any moment, when a setting has changed or a font has come; a line that is being written stays what it was.
        if (meta === 'all') { const { captions: shown } = ctx.pictures(); return { figures, shown, held: held ?? arrive(state, figures), deco: draw(state, figures, shown) } }
        const { list } = figures
        const before = prev.figures.list
        const at = (x: number) => tr.mapping.map(x, 1)
        // Mostly the same figures as before, a little further down.
        const same = list.length === before.length && tr.steps.length <= MANY && list.every((x, i) => x.pos === at(before[i].pos) && x.number === before[i].number && x.line?.pos === (before[i].line && at(before[i].line!.pos)))
        return { figures, shown: prev.shown, held: held ?? arrive(state, figures), deco: same ? list.length ? prev.deco.map(tr.mapping, tr.doc) : prev.deco : draw(state, figures, prev.shown) }
      }
    },
    props: { decorations: (state) => key.getState(state)!.deco }
  })
}
