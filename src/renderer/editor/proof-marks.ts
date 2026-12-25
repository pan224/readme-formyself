/** Underlines in the text what the proofreading has found, while its list is open. */
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import type { Issue } from './proof'

const key = new PluginKey<DecorationSet>('proof')
export const proofMarks = (): Plugin<DecorationSet> => new Plugin<DecorationSet>({
  key,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, prev) {
      const set = tr.getMeta(key) as { issues: Issue[]; now: Issue | null } | undefined
      if (!set) return tr.docChanged && prev !== DecorationSet.empty ? prev.map(tr.mapping, tr.doc) : prev
      return set.issues.length ? DecorationSet.create(tr.doc, set.issues.map((x) => Decoration.inline(x.from, x.to, { class: x === set.now ? 'md-proof md-proof-now' : 'md-proof' }))) : DecorationSet.empty
    }
  },
  props: { decorations: (state) => key.getState(state) }
})
export const markIssues = (tr: Transaction, issues: Issue[], now: Issue | null): Transaction => tr.setMeta(key, { issues, now })
export const hasMarks = (state: EditorState): boolean => (key.getState(state) ?? DecorationSet.empty) !== DecorationSet.empty
