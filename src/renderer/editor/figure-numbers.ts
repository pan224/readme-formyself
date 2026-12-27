/** The numbers of the figures as the state of a plugin, and on the page: beside pictures, whose number is counted, and as the looks of the lines below diagrams, which have theirs in the text, and of the titles above tables. */
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { styleOf } from './chapters'
import { figuresOf, NO_FIGURES, tablesOf, type Figures, type Held } from './figures'
import { inlineOptions, MANY, type LiveContext } from './live'
import { liveKey } from './live-key'
import { n } from './schema'

/** The figures, or the tables. */
interface Row {
  found: Figures
  held: Held | null
  /** They have just been counted in the other way, by chapter or through the whole text, and are not in order yet. */
  mixed: boolean
}
interface Numbering {
  figures: Row
  tables: Row
  /** Whether the numbers beside pictures are to be seen. */
  shown: boolean
  /** How they are counted, by `chapters.ts`. */
  style: string | null
  deco: DecorationSet
}
const key = new PluginKey<Numbering>('figure-numbers')
export const figuresIn = (state: EditorState): Figures => key.getState(state)?.figures.found ?? NO_FIGURES
/** The tables with a title that has a number. */
export const tablesIn = (state: EditorState): Figures => key.getState(state)?.tables.found ?? NO_FIGURES
/** Whether another number is being written into a caption, so that nothing should follow yet. */
export const isWaiting = (state: EditorState): boolean => figuresIn(state).waiting || tablesIn(state).waiting
export const numbersShown = (state: EditorState): boolean => !!key.getState(state)?.shown

/** The paragraph with the caret. */
const caretIn = ({ selection: { $head } }: EditorState): number | null => ($head.parent.type === n.paragraph ? $head.before() : null)

export function figureNumbers(ctx: LiveContext): Plugin<Numbering> {
  const draw = (state: EditorState, figures: Row, tables: Row, shown: boolean): DecorationSet => {
    const looks = (at: number, attrs: Record<string, string>) => Decoration.node(at, at + state.doc.nodeAt(at)!.nodeSize, attrs)
    return DecorationSet.create(state.doc, [
      ...figures.found.list.flatMap(({ pos, number, line }) => (line ? [looks(line.pos, { class: 'md-figcaption' })] : shown ? [looks(pos, { style: `--figure: "${number}"` })] : [])),
      ...tables.found.list.flatMap(({ pos, line }) => [looks(line!.pos, { class: 'md-tabcaption' }), looks(pos, { class: 'md-titled' })])
    ])
  }
  const fresh = (state: EditorState): Numbering => {
    const [figures, tables] = [figuresOf, tablesOf].map((of): Row => { const found = of(state.doc, inlineOptions(state, ctx)); return { found, held: arrive(state, found), mixed: false } })
    const { captions: shown } = ctx.pictures()
    return { figures, tables, shown, style: styleOf(state.doc), deco: draw(state, figures, tables, shown) }
  }
  const arrive = (state: EditorState, { list }: Figures): Held | null => {
    const pos = caretIn(state)
    return pos === null ? null : { pos, figure: list.find((x) => x.line?.pos === pos)?.pos ?? null }
  }
  const moved = (tr: Transaction, held: Held): Held => {
    const figure = held.figure === null ? null : tr.mapping.mapResult(held.figure, 1)
    return { pos: tr.mapping.map(held.pos, 1), figure: !figure || figure.deletedAfter ? null : figure.pos }
  }
  /** An input method is writing: nothing is counted. */
  const carried = (tr: Transaction, { found, held, mixed }: Row): Row => {
    const at = (x: number) => tr.mapping.map(x, 1)
    const list = found.list.map((x) => ({ ...x, pos: at(x.pos), ...(x.line && { line: { ...x.line, pos: at(x.line.pos), from: at(x.line.from), to: tr.mapping.map(x.line.to, -1) } }) }))
    return { found: { ...found, list }, held: held && moved(tr, held), mixed }
  }
  const next = (of: typeof figuresOf, tr: Transaction, prev: Row, state: EditorState, restyled: boolean): Row => {
    const stays = prev.held && !tr.getMeta('history$') && !restyled ? moved(tr, prev.held) : null
    const held = stays && stays.pos === caretIn(state) ? stays : null
    // The caret went from one text to another, and in neither is there anything about figures.
    if (!tr.docChanged && !tr.getMeta(liveKey) && !prev.found.waiting) return { ...prev, held: arrive(state, prev.found) }
    const [first] = prev.found.list
    const was = first?.line ? tr.mapping.mapResult(first.pos, 1) : null
    const mixed = restyled || prev.mixed
    // What an undo brings back begins as it did.
    const found = of(state.doc, inlineOptions(state, ctx), held, prev.found.list.length && !tr.getMeta('history$') ? { base: prev.found.base, first: was && !was.deletedAfter ? was.pos : null, mixed } : { mixed })
    return { found, held: held ?? arrive(state, found), mixed: mixed && !(found.plain && found.inOrder) }
  }
  return new Plugin({
    key,
    state: {
      init: (_c, state) => fresh(state),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(liveKey) as 'all' | 'block' | undefined
        if (!tr.docChanged && !meta && prev.figures.held?.pos === (caretIn(state) ?? undefined)) return prev
        // An input method is not disturbed.
        if (tr.getMeta('composition') !== undefined && !meta) return { ...prev, figures: carried(tr, prev.figures), tables: carried(tr, prev.tables), deco: prev.deco.map(tr.mapping, tr.doc) }
        const style = tr.docChanged ? styleOf(state.doc) : prev.style
        const [figures, tables] = [next(figuresOf, tr, prev.figures, state, style !== prev.style), next(tablesOf, tr, prev.tables, state, style !== prev.style)]
        // Drawn anew at any moment, when a setting has changed or a font has come; a line that is being written stays what it was.
        if (meta === 'all') { const { captions: shown } = ctx.pictures(); return { figures, tables, shown, style, deco: draw(state, figures, tables, shown) } }
        if (figures.found === prev.figures.found && tables.found === prev.tables.found) return { ...prev, figures, tables, style }
        // Where a block was put in the place of another one its looks are gone.
        const at = (x: number) => { const to = tr.mapping.mapResult(x, 1); return to.deletedAfter ? -1 : to.pos }
        // Mostly the same figures as before, a little further down.
        const same = ({ found: { list } }: Row, { found: { list: before } }: Row) => list.length === before.length && list.every((x, i) => x.pos === at(before[i].pos) && x.number === before[i].number && x.line?.pos === (before[i].line && at(before[i].line!.pos)))
        const stays = tr.steps.length <= MANY && same(figures, prev.figures) && same(tables, prev.tables)
        return { figures, tables, shown: prev.shown, style, deco: !stays ? draw(state, figures, tables, prev.shown) : figures.found.list.length || tables.found.list.length ? prev.deco.map(tr.mapping, tr.doc) : prev.deco }
      }
    },
    props: { decorations: (state) => key.getState(state)!.deco }
  })
}
