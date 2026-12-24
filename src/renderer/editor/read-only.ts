/** Makes a state that shows a document without letting anybody change it. */
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'

const key = new PluginKey('read-only')
export const readOnly = (): Plugin => new Plugin({ key, filterTransaction: (tr) => !tr.docChanged, props: { editable: () => false } })
export const isReadOnly = (state: EditorState): boolean => !!key.get(state)
