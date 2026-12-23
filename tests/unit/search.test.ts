import { SearchQuery, search as librarySearch, setSearchState, getMatchHighlights } from 'prosemirror-search'
import { EditorState, TextSelection } from 'prosemirror-state'
import { DecorationSet } from 'prosemirror-view'
import { expect, test } from 'vitest'
import { parseMarkdown } from '../../src/renderer/editor/parse'
import { allMatches, findMatch, replaceMatches, search, setQuery } from '../../src/renderer/editor/search'

const text = '# Foo bar\n\nfoo Foobar 编辑器 foo\n\n- aaa a\n- foo\n  - xfoo foo.\n\n| foo | b |\n| --- | --- |\n| 编辑 | foofoo |\n\n```\nfoo\nlast foo\n```\n\nfoo'
const base = { caseSensitive: false, wholeWord: false, regexp: false, literal: true }
const queries = [
  { ...base, search: 'foo' }, { ...base, search: 'Foo', caseSensitive: true }, { ...base, search: 'foo', wholeWord: true }, { ...base, search: 'aa' }, { ...base, search: '编辑' }, { ...base, search: 'nothing' }, { ...base, search: '' },
  { ...base, search: 'fo+', regexp: true, literal: false }, { ...base, search: 'a*', regexp: true, literal: false }, { ...base, search: '\\bfoo\\b', regexp: true, literal: false, wholeWord: true }, { ...base, search: '(', regexp: true, literal: false }
]
const shape = (set: DecorationSet) => set.find().map((d) => [d.from, d.to, (d as unknown as { type: { attrs: { class: string } } }).type.attrs.class])

test('finds and marks what the library does, also after moves of the caret and edits', () => {
  for (const q of queries) {
    let ours = EditorState.create({ doc: parseMarkdown(text).doc, plugins: [search()] })
    let theirs = EditorState.create({ doc: ours.doc, plugins: [librarySearch()] })
    ours = ours.apply(setQuery(ours.tr, new SearchQuery(q)))
    theirs = theirs.apply(setSearchState(theirs.tr, new SearchQuery(q)))
    const same = () => expect(shape(ours.plugins[0].props.decorations!.call(ours.plugins[0], ours) as DecorationSet), JSON.stringify(q)).toEqual(shape(getMatchHighlights(theirs)))
    same()
    for (const r of allMatches(ours).slice(0, 4)) {
      ours = ours.apply(ours.tr.setSelection(TextSelection.create(ours.doc, r.from, r.to)))
      theirs = theirs.apply(theirs.tr.setSelection(TextSelection.create(theirs.doc, r.from, r.to)))
      same()
    }
    ours = ours.apply(ours.tr.insertText('foo ', 13))
    theirs = theirs.apply(theirs.tr.insertText('foo ', 13))
    same()
  }
})

test('goes round, and replaces one or all', () => {
  let state = EditorState.create({ doc: parseMarkdown('x a x\n\nx').doc, plugins: [search()] })
  const run = (cmd: ReturnType<typeof findMatch>) => cmd(state, (tr) => { state = state.apply(tr) })
  const at = () => [state.selection.from, state.selection.to]
  state = state.apply(setQuery(state.tr, new SearchQuery({ ...base, search: 'x' })))
  run(findMatch(1)); expect(at()).toEqual([1, 2])
  run(findMatch(1)); expect(at()).toEqual([5, 6])
  run(findMatch(1)); run(findMatch(1)); expect(at()).toEqual([1, 2])
  run(findMatch(-1)); expect(at()).toEqual([8, 9])
  run(replaceMatches(false, '$&')); expect(state.doc.textContent).toBe('x a x$&')
  run(replaceMatches(true, 'y')); expect(state.doc.textContent).toBe('y a y$&')
  state = state.apply(setQuery(state.tr, new SearchQuery({ search: '(y) ', regexp: true, replace: '$1$1-' })))
  run(replaceMatches(true)); expect(state.doc.textContent).toBe('yy-a y$&')
  // One by one, each with what its own groups hold; the $ stands in the next paragraph.
  state = state.apply(setQuery(state.tr, new SearchQuery({ search: '(\\w)(-|\\$)', regexp: true, replace: '$2<$1>' })))
  run(findMatch(1)); run(replaceMatches(false)); expect(state.doc.textContent).toBe('y-<y>a y$&')
  run(findMatch(1)); run(replaceMatches(false)); expect(state.doc.textContent).toBe('-<y><y>a y$&')
})
